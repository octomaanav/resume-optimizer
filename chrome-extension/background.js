import "./config.js";
import "./sidebar/resume-profile.js";
import { getBridgeStatus, startMcpBridge } from "./mcp-bridge.js";

const DEFAULT_APP_URL = globalThis.TAILR_CONFIG?.defaultAppUrl || "http://localhost:3000";
const { primaryResume, applyProfileOverrides, effectiveProfileForResume } = globalThis.TailrResumeProfile;

/**
 * background.js — MV3 Service Worker
 *
 * Responsibilities:
 *  1. On extension icon click: inject content.js into the active tab, then
 *     send TOGGLE_OVERLAY so a floating panel appears/disappears in the page.
 *  2. Relay messages from the sidebar iframe to the page's content script.
 *  3. Make all AI + profile API calls (CORS bypassed by host_permissions).
 */

// ─── Icon click → toggle overlay ─────────────────────────────────────────────

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;

  // Programmatically inject content script so the overlay works even on tabs
  // that were open before the extension was installed / reloaded.
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"],
    });
  } catch {
    // Already injected, or restricted page (chrome://, etc.) — continue.
  }

  chrome.tabs.sendMessage(tab.id, { type: "TOGGLE_OVERLAY" }).catch(() => {});
});

// ─── Message router ───────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  switch (message.type) {
    case "PING":
      sendResponse({ ok: true });
      break;

    case "RELAY_TO_CONTENT":
      relayToOriginTab(message.payload, _sender.tab?.id).then(sendResponse).catch((e) =>
        sendResponse({ error: e.message })
      );
      return true;

    case "CLOSE_OVERLAY":
      relayToOriginTab({ type: "HIDE_OVERLAY" }, _sender.tab?.id).catch(() => {});
      sendResponse({ ok: true });
      break;

    case "SYNC_PROFILE":
      if (!_sender.url?.startsWith(chrome.runtime.getURL("sidebar/"))) { sendResponse({ error: "Connect from the extension sidebar." }); return; }
      syncProfileFromApp(message.appUrl)
        .then(sendResponse)
        .catch((e) => sendResponse({ error: e.message }));
      return true;

    case "APP_SESSION":
      if (!_sender.url?.startsWith(chrome.runtime.getURL("sidebar/"))) { sendResponse({ error: "Only the sidebar can ask." }); return; }
      appSession(message.appUrl).then(sendResponse).catch((e) => sendResponse({ status: "offline", error: e.message }));
      return true;

    case "MCP_BRIDGE_STATUS":
      if (!_sender.url?.startsWith(chrome.runtime.getURL("sidebar/"))) { sendResponse({ error: "Only the sidebar can ask." }); return; }
      sendResponse(getBridgeStatus());
      break;

    case "OPTIMIZE":
      handleOptimize(message.payload)
        .then(sendResponse)
        .catch((e) => sendResponse({ error: e.message }));
      return true;

    case "OPTIMIZE_RESUME":
      handleOptimizeResume(message.payload)
        .then(sendResponse)
        .catch((e) => sendResponse({ error: e.message }));
      return true;

    case "GENERATE_ANSWERS":
      handleGenerateAnswers(message.payload)
        .then(sendResponse)
        .catch((e) => sendResponse({ error: e.message }));
      return true;

    case "EDIT_SAVED_ANSWERS":
      if (!_sender.url?.startsWith(chrome.runtime.getURL("sidebar/"))) { sendResponse({ error: "Edit answers from the extension sidebar." }); return; }
      editSavedAnswers(message.payload)
        .then(sendResponse)
        .catch((e) => sendResponse({ error: e.message }));
      return true;

    case "SAVE_QA_TEMPLATES":
      saveQaTemplates(message.payload)
        .then(sendResponse)
        .catch((e) => sendResponse({ error: e.message }));
      return true;

    case "LOG_APPLICATION_AUTOFILL":
      logAutofillOnce(message.payload)
        .then(sendResponse)
        .catch((e) => sendResponse({ error: e.message }));
      return true;

    case "LOG_APPLICATION_SUBMITTED":
      logApplicationEvent({ ...message.payload, kind: "submitted" })
        .then(sendResponse)
        .catch((e) => sendResponse({ error: e.message }));
      return true;

    case "WARM_AI_MODEL":
      warmAiModel().then(sendResponse).catch(() => sendResponse({ ok: false }));
      return true;

    case "GENERATE_COVER_LETTER":
      handleGenerateCoverLetter(message.payload)
        .then(sendResponse)
        .catch((e) => sendResponse({ error: e.message }));
      return true;

    case "BUILD_COVER_LETTER_PDF":
      handleBuildCoverLetterPdf(message.payload)
        .then(sendResponse)
        .catch((e) => sendResponse({ error: e.message }));
      return true;

    case "BUILD_RESUME_PDF":
      handleBuildResumePdf(message.payload)
        .then(sendResponse)
        .catch((e) => sendResponse({ error: e.message }));
      return true;

    case "GENERATE_FIELD_ANSWER":
      handleGenerateFieldAnswer(message.payload)
        .then(sendResponse)
        .catch((e) => sendResponse({ error: e.message }));
      return true;

    case "AUTO_DETECTED":
      // Fire-and-forget broadcast from content scripts. The sidebar listens
      // directly; background just acks so the sender's promise resolves.
      sendResponse({ ok: true });
      break;

    case "AUTO_SYNC_LOCAL_WORKSPACE":
      // Database-backed sync only. Web pages must never supply an identity or
      // overwrite trusted extension storage via their own localStorage.
      sendResponse({ error: "Legacy page storage sync is disabled. Connect to the signed-in app." });
      break;

    default:
      sendResponse({ error: `Unknown message type: ${message.type}` });
  }
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Pass a message to the page the sidebar sits on. Career sites often embed the
 * application form in a frame, so reading and filling cover every frame; a
 * field's selector carries its frame id ("12::#email") on the way back.
 */
async function relayToOriginTab(payload, tabId) {
  if (!Number.isInteger(tabId)) throw new Error("Cannot identify the originating application tab. Reopen the sidebar on that tab.");

  let frameIds = [0];
  if (FRAME_MESSAGES.has(payload?.type)) {
    const injected = await chrome.scripting
      .executeScript({ target: { tabId, allFrames: true }, files: ["content.js"] })
      .catch(() => []);
    frameIds = [...new Set([0, ...injected.map((r) => r.frameId)])];
  }
  const send = (frameId, message) => withTimeout(chrome.tabs.sendMessage(tabId, message, { frameId }), RELAY_TIMEOUT_MS)
    .catch((error) => {
      // Given up on: tell the page to stop filling, so it doesn't keep typing unseen.
      if (FILL_TYPES.has(message?.type) && error?.timedOut) {
        chrome.tabs.sendMessage(tabId, { type: "CANCEL_FILL" }, { frameId }).catch(() => {});
      }
      throw error;
    });

  switch (payload?.type) {
    case "SCRAPE":
    case "GET_LAST_SCRAPE": {
      const [page, ...frames] = await Promise.all(
        // Frames that can't run the script or hold nothing useful don't matter; the page does.
        frameIds.map((id) => send(id, payload).then((r) => tagFrame(r, id)).catch((e) => { if (!id) throw friendlyRelayError(e); return null; })),
      );
      for (const frame of frames.filter(Boolean)) {
        page.fields = [...(page.fields || []), ...(frame.fields || [])];
        page.resumeFileInputs = [...(page.resumeFileInputs || []), ...(frame.resumeFileInputs || [])];
        page.coverLetterFileInputs = [...(page.coverLetterFileInputs || []), ...(frame.coverLetterFileInputs || [])];
        if ((frame.jd || "").length > (page.jd || "").length && frame.fields?.length) page.jd = frame.jd;
        if (frame.fields?.length && page.site === "other") page.site = frame.site;
      }
      return page;
    }

    case "AUTOFILL": {
      const total = { ok: true, filled: 0, skipped: 0, filledSelectors: [], reasons: {} };
      const byFrame = new Map();
      for (const answer of payload.answers || []) {
        const { frameId, selector } = splitFrame(answer.selector);
        byFrame.set(frameId, [...(byFrame.get(frameId) || []), { ...answer, selector }]);
      }
      for (const [frameId, answers] of byFrame) {
        const result = await send(frameId, { ...payload, answers }).catch((e) => { throw friendlyRelayError(e); });
        if (result?.error) return result;
        total.filled += result.filled;
        total.skipped += result.skipped;
        total.filledSelectors.push(...result.filledSelectors.map((s) => joinFrame(frameId, s)));
        for (const [s, reason] of Object.entries(result.reasons || {})) total.reasons[joinFrame(frameId, s)] = reason;
        if (result.tracker?.applicationId) total.tracker = result.tracker;
      }
      return total;
    }

    case "PAGE_ACTIONS": {
      const lists = await Promise.all(frameIds.map((id) => send(id, payload).then((r) => (r?.actions || []).map((a) => ({ ...a, selector: joinFrame(id, a.selector) }))).catch(() => [])));
      return { ok: true, actions: lists.flat() };
    }

    case "PAGE_STATUS": {
      const all = (await Promise.all(frameIds.map((id) => send(id, payload).catch(() => null)))).filter(Boolean);
      const top = all[0] || { url: "", title: "", errors: [], excerpt: "" };
      return {
        ...top,
        confirmed: all.some((r) => r.confirmed),
        captcha: all.some((r) => r.captcha),
        invalidFields: all.reduce((n, r) => n + (r.invalidFields || 0), 0),
        errors: [...new Set(all.flatMap((r) => r.errors || []))].slice(0, 10),
      };
    }

    case "GET_OPTIONS":
    case "CLICK_ACTION":
    case "ATTACH_RESUME_PDF": {
      const { frameId, selector } = splitFrame(payload.selector);
      return send(frameId, { ...payload, selector });
    }

    case "FILL_WORK_EXPERIENCE": {
      let last;
      for (const id of frameIds) {
        last = await send(id, payload).catch((e) => ({ error: friendlyRelayError(e).message }));
        if (last?.filled) return last;
      }
      return last;
    }

    case "FILL_PROFILE_SECTIONS": {
      // The form may live in an iframe (iCIMS, Greenhouse embeds); stop at the frame that filled something.
      let last;
      for (const id of frameIds) {
        last = await send(id, payload).catch((e) => ({ error: friendlyRelayError(e).message }));
        if (last?.education || last?.websites || last?.skills) return last;
      }
      return last;
    }

    default:
      return send(0, payload);
  }
}

const FRAME_MESSAGES = new Set(["SCRAPE", "GET_LAST_SCRAPE", "AUTOFILL", "FILL_WORK_EXPERIENCE", "FILL_PROFILE_SECTIONS", "PAGE_ACTIONS", "PAGE_STATUS"]);
const RELAY_TIMEOUT_MS = 60_000; // a form that never answers must not hang the sidebar

const joinFrame = (frameId, selector) => (frameId ? `${frameId}::${selector}` : selector);

function splitFrame(selector) {
  const [, frameId, rest] = /^(\d+)::([\s\S]*)$/.exec(selector || "") || [];
  return frameId ? { frameId: Number(frameId), selector: rest } : { frameId: 0, selector };
}

function tagFrame(scrape, frameId) {
  if (!frameId || !scrape) return scrape;
  const tag = (item) => ({ ...item, selector: joinFrame(frameId, item.selector) });
  return { ...scrape, fields: (scrape.fields || []).map(tag), resumeFileInputs: (scrape.resumeFileInputs || []).map(tag), coverLetterFileInputs: (scrape.coverLetterFileInputs || []).map(tag) };
}

const FILL_TYPES = new Set(["AUTOFILL", "FILL_WORK_EXPERIENCE", "FILL_PROFILE_SECTIONS"]);

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("The page stopped responding. Refresh it and try again."), { timedOut: true })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Chrome's wording for a tab that was open when the extension was reloaded. */
function friendlyRelayError(e) {
  return /receiving end does not exist|message (?:port|channel) closed/i.test(e?.message || "")
    ? new Error("Tailr lost its connection to this page. Refresh the page and try again.")
    : e;
}

function appOrigin(appUrl) {
  const url = new URL(appUrl);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) throw new Error("Use the app's HTTPS address or localhost.");
  return url.origin;
}

const APP_TAB_LOAD_MS = 60_000; // a sleeping free-tier server can take most of a minute

/**
 * Run `fn(tabId)` against a tab of the app. With no app tab open, open one in
 * the background (not focused), and close it afterwards.
 */
async function withAppTab(appUrl, fn) {
  const origin = appOrigin(appUrl);
  const [open] = await chrome.tabs.query({ url: `${origin}/*` });
  if (open) return fn(open.id);
  const tab = await chrome.tabs.create({ url: `${origin}/application-questions`, active: false });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { done(); reject(new Error(`Tailr at ${origin} didn't load. Check that it's running.`)); }, APP_TAB_LOAD_MS);
      const listener = (id, info) => { if (id === tab.id && info.status === "complete") { done(); resolve(); } };
      const done = () => { clearTimeout(timer); chrome.tabs.onUpdated.removeListener(listener); };
      chrome.tabs.onUpdated.addListener(listener);
    });
    return await fn(tab.id);
  } finally {
    chrome.tabs.remove(tab.id).catch(() => {});
  }
}

/** Only an explicitly configured app tab may expose its origin-scoped IndexedDB. */
async function deviceWorkspaceFromApp(appUrl, applicationAnswerDocs, tabId) {
  const origin = appOrigin(appUrl);
  if (tabId === undefined) {
    const tabs = await chrome.tabs.query({ url: `${origin}/*` });
    if (!tabs.length) return null;
    tabId = tabs[0].id;
  }
  const stored = await chrome.storage.local.get(["workspaceOwner"]);
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    args: [applicationAnswerDocs ?? null, stored.workspaceOwner ?? null],
    func: async (answers, expectedOwner) => {
      const session = await fetch("/api/auth/session", { credentials: "include", cache: "no-store" }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
      const owner = session.user?.id;
      if (!owner) return { error: "Sign in to the app before connecting the extension." };
      if (answers && expectedOwner !== owner) return { error: "The app account changed. Connect & Sync again before saving answers." };
      const mode = localStorage.getItem(`resume-storage-mode:${owner}`);
      if (answers && mode === "cloud") return { error: "Switch to the synced device workspace before saving answers." };
      const request = indexedDB.open("resume-optimizer-private", 1);
      const db = await new Promise((resolve, reject) => {
        request.onupgradeneeded = () => request.result.createObjectStore("workspaces");
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(new Error("Could not read device workspace."));
      });
      try {
        const tx = db.transaction("workspaces", answers ? "readwrite" : "readonly");
        const store = tx.objectStore("workspaces");
        let snapshot;
        await new Promise((resolve, reject) => {
          const read = store.get(owner);
          read.onsuccess = () => {
            snapshot = read.result;
            if (answers && snapshot) { snapshot.workspace.applicationAnswerDocs = answers; store.put(snapshot, owner); }
          };
          tx.oncomplete = resolve; tx.onerror = tx.onabort = () => reject(new Error("Device save failed."));
        });
        return { snapshot, mode, owner };
      } finally { db.close(); }
    },
  });
  if (result?.result?.error) throw new Error(result.result.error);
  return result?.result ?? null;
}

/**
 * Who is signed in to the app in this browser, from its cookies.
 * status: "signed-in" (with user), "signed-out", or "offline" (app unreachable or erroring).
 */
async function appSession(appUrl) {
  const base = (appUrl || DEFAULT_APP_URL).replace(/\/$/, "");
  let res;
  try {
    res = await fetch(`${base}/api/auth/session`, { credentials: "include", cache: "no-store" });
  } catch {
    return { status: "offline" };
  }
  if (!res.ok) return { status: "offline" };
  const session = await res.json().catch(() => null);
  const user = session?.user;
  if (!user?.id) return { status: "signed-out" };
  return { status: "signed-in", user: { id: String(user.id), name: String(user.name || ""), email: String(user.email || "") } };
}

/** The API-key settings the app keeps only on this device. */
const DEVICE_KEY_FIELDS = ["geminiApiKey", "groqApiKey", "anthropicApiKey", "aiProviderKeys"];

async function syncProfileFromApp(appUrl) {
  const base = (appUrl || DEFAULT_APP_URL).replace(/\/$/, "");

  // An app tab that is still loading or shows an error page can't be read;
  // the cloud endpoints below still work without it.
  const device = await deviceWorkspaceFromApp(base).catch(() => null);
  // Only when the app is set to keep data in this browser. An old browser copy
  // left from before switching to the cloud workspace has none of the résumés.
  if (device?.snapshot && device.mode === "local") {
    await chrome.storage.local.set({ workspaceStorageMode: "local", workspaceOwner: device.owner });
    const ws = device.snapshot.workspace;
    return { profile: device.snapshot.profile, settings: ws.settings, applicationAnswerDocs: ws.applicationAnswerDocs, resumes: ws.resumes ?? [], coverLetterTemplate: latestTemplate(ws.coverLetters) };
  }
  const [profileRes, workspaceRes] = await Promise.all([
    fetch(`${base}/api/database/profiles/me`, { credentials: "include" }),
    fetch(`${base}/api/database/workspace/me`, { credentials: "include" }),
  ]);

  if (!profileRes.ok) {
    const text = await profileRes.text();
    throw new Error(
      profileRes.status === 403
        ? "Open the app in a tab, sign in, save your device profile, then Connect & Sync again. Cloud storage is disabled."
        : profileRes.status === 401
        ? "Not logged in. Open the app, sign in, then try again."
        : `Profile fetch failed (${profileRes.status}): ${text.slice(0, 200)}`
    );
  }

  const { profile } = await profileRes.json();

  let settings = null;
  let applicationAnswerDocs = [];
  let resumes = [];
  let coverLetterTemplate = "";
  if (workspaceRes.ok) {
    const { workspace } = await workspaceRes.json();
    settings = workspace?.settings ?? null;
    applicationAnswerDocs = workspace?.applicationAnswerDocs ?? [];
    resumes = workspace?.resumes ?? [];
    coverLetterTemplate = latestTemplate(workspace?.coverLetters);
  }

  // API keys never leave the device, so the cloud copy has none. Take them
  // from an open app tab; with no tab, keep the ones from the last sync, as
  // long as the same account is still signed in.
  const previous = await chrome.storage.local.get(["workspaceOwner", ...DEVICE_KEY_FIELDS]);
  const owner = device?.owner ?? (await appSession(base)).user?.id ?? null;
  const keys = device?.snapshot
    ? device.snapshot.workspace.settings
    : owner && owner === previous.workspaceOwner ? previous : null;
  if (keys) {
    settings = { ...settings, geminiApiKey: keys.geminiApiKey, groqApiKey: keys.groqApiKey, anthropicApiKey: keys.anthropicApiKey, aiProviderKeys: keys.aiProviderKeys || {} };
  }
  await chrome.storage.local.set({ workspaceStorageMode: "cloud", workspaceOwner: owner });
  return { profile, settings, applicationAnswerDocs, resumes, coverLetterTemplate };
}

/** The most recently edited base cover letter, which sidebar letters are written from. */
function latestTemplate(coverLetters) {
  const latest = [...(coverLetters || [])].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
  return latest?.templateMarkdown || "";
}

/** Use the provider selected in the synced app settings. */
function buildAiHeaders(settings) {
  const provider = settings?.aiProvider || "gemini";
  if (provider === "groq") return { "Content-Type": "application/json", "x-ai-provider": "groq",
    ...(settings?.groqApiKey ? { "x-groq-api-key": settings.groqApiKey.trim() } : {}),
    "x-groq-model": settings?.groqModel || "openai/gpt-oss-120b" };
  if (provider === "anthropic") return { "Content-Type": "application/json", "x-ai-provider": "anthropic",
    ...(settings?.anthropicApiKey ? { "x-anthropic-api-key": settings.anthropicApiKey.trim() } : {}),
    "x-anthropic-model": settings?.anthropicModel || "claude-opus-5-5" };
  if (provider === "gemini") return { "Content-Type": "application/json", "x-ai-provider": "gemini",
    ...(settings?.geminiApiKey ? { "x-gemini-api-key": settings.geminiApiKey.trim() } : {}) };
  // Every other hosted or self-hosted provider goes through the app's OpenAI-compatible client.
  if (provider !== "ollama") {
    const key = settings?.aiProviderKeys?.[provider]?.trim();
    const model = settings?.aiProviderModels?.[provider]?.trim();
    return { "Content-Type": "application/json", "x-ai-provider": provider,
      ...(key ? { "x-ai-api-key": key } : {}),
      ...(model ? { "x-ai-model": model } : {}),
      ...(provider === "openai-compatible" ? { "x-ai-base-url": (settings?.openAiCompatibleBaseUrl || "http://127.0.0.1:1234/v1").trim() } : {}) };
  }

  let baseUrl = (settings?.ollamaBaseUrl || "http://127.0.0.1:11434").trim();
  baseUrl = baseUrl.replace(/\/$/, "");
  baseUrl = baseUrl.replace(/^http:\/\/localhost/i, "http://127.0.0.1");
  return {
    "Content-Type": "application/json",
    "x-ai-provider": "ollama",
    "x-ollama-base-url": baseUrl,
    "x-ollama-model": (settings?.ollamaModel || "llama3.2").trim(),
  };
}

async function assertOllamaReachable(appUrl, settings) {
  if ((settings?.aiProvider || "gemini") !== "ollama") return;
  const base = (appUrl || DEFAULT_APP_URL).replace(/\/$/, "");
  const headers = buildAiHeaders(settings);
  let res;
  try {
    res = await fetch(`${base}/api/ai/ollama-health`, { headers, credentials: "include" });
  } catch (e) {
    throw new Error(
      `Cannot reach the web app at ${base}. Is "npm run dev" running? (${e instanceof Error ? e.message : e})`,
    );
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(
      data.error ||
        "Ollama is not running. In a terminal run: ollama serve",
    );
  }
  if (data.modelInstalled === false && data.hint) {
    throw new Error(data.hint);
  }
}

async function handleOptimize({ jd, questions, profile, settings }) {
  const appUrl = (settings.appUrl || DEFAULT_APP_URL).replace(/\/$/, "");
  const skillsMd = settings.skillsMd || "";

  await assertOllamaReachable(appUrl, settings);
  const headers = buildAiHeaders(settings);

  const endpoint = `${appUrl}/api/ai/generate`;
  const allExperienceIds = (profile.experience ?? []).map((e) => e.id);
  const allProjectIds = (profile.projects ?? []).map((p) => p.id);

  const resumePromise = callGenerate(endpoint, headers, {
    kind: "resume",
    mode: "bullets",
    jd,
    profile,
    skillsMd,
    selectedExperienceIds: allExperienceIds,
    selectedProjectIds: allProjectIds,
  });

  const coverLetterPromise = callGenerate(endpoint, headers, {
    kind: "coverLetter",
    jd,
    profile,
    skillsMd,
  });

  const answerPromises = questions.map((q) =>
    callGenerate(endpoint, headers, {
      kind: "applicationAnswer",
      jd,
      profile,
      skillsMd,
      applicationQuestion: q.label,
      draftAnswer: q.templateAnswer || "",
    }).then((result) => ({ ...result, selector: q.selector, label: q.label }))
  );

  const [resume, coverLetter, ...answers] = await Promise.all([
    resumePromise,
    coverLetterPromise,
    ...answerPromises,
  ]);

  return { resume, coverLetter, answers };
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

const LIVE_TOKEN_RE = /\{\{(?:NAME|CONTACT|SUMMARY|EDUCATION|EXPERIENCE|EXPERIENCE_ITEMS|PROJECTS|PROJECTS_ITEMS|SKILLS|ACHIEVEMENTS)\}\}/;

/**
 * JD-tailored resume for the extension:
 *  1. Resolve the latest primary résumé (Word upload or built LaTeX) and its effective profile.
 *  2. Select the best up to 4 experiences + 2 projects from THAT résumé and rewrite bullets.
 *  3. Compile 1-page PDF from those tailored entries.
 */
async function handleOptimizeResume({ jd, profile, settings, base }) {
  const appUrl = (settings.appUrl || DEFAULT_APP_URL).replace(/\/$/, "");
  const skillsMd = settings.skillsMd || "";

  await assertOllamaReachable(appUrl, settings);
  const headers = buildAiHeaders(settings);
  const endpoint = `${appUrl}/api/ai/generate`;

  // Fetch latest profile AND latest primary résumé so newly uploaded Word PDFs
  // or edited resumes apply immediately without needing a manual sidebar resync.
  let freshDoc = null;
  try {
    const fresh = await syncProfileFromApp(appUrl);
    if (fresh.profile && Array.isArray(fresh.profile.experience)) {
      profile = fresh.profile;
    }
    if (Array.isArray(fresh.resumes)) {
      freshDoc = primaryResume(fresh.resumes, fresh.settings?.primaryResumeId || settings.primaryResumeId || "");
    }
  } catch {
    // Fall back to the cached profile/base if the server is unreachable
  }

  let effectiveBase = base;
  if (freshDoc) {
    profile = effectiveProfileForResume(profile, freshDoc);
    effectiveBase = {
      template: freshDoc.template || "jake",
      ...(freshDoc.latexMode === "custom" && LIVE_TOKEN_RE.test(freshDoc.customLatex || "")
        ? { latexMode: "custom", customLatex: freshDoc.customLatex }
        : {}),
    };
  } else if (base?.overrides) {
    profile = applyProfileOverrides(profile, base.overrides);
    effectiveBase = { ...base, overrides: undefined };
  }

  const allExperienceIds = (profile.experience ?? []).map((e) => e.id);
  const allProjectIds = (profile.projects ?? []).map((p) => p.id);

  // Single call: AI picks the best up to 4 exp + 2 proj AND rewrites their bullets
  const resume = await callGenerate(endpoint, headers, {
    kind: "resume",
    mode: "bullets",
    selectBest: true,
    jd: jd || "",
    profile,
    skillsMd,
  });

  // Validate IDs returned by the AI; pad up to 4/2 ONLY using entries present on this résumé.
  let selectedExperienceIds = Array.isArray(resume.selectedExperienceIds)
    ? resume.selectedExperienceIds.filter((id) => allExperienceIds.includes(id)).slice(0, 4)
    : [];
  if (selectedExperienceIds.length < 4) {
    const rest = allExperienceIds.filter((id) => !selectedExperienceIds.includes(id));
    selectedExperienceIds = [...selectedExperienceIds, ...rest].slice(0, 4);
  }

  let selectedProjectIds = Array.isArray(resume.selectedProjectIds)
    ? resume.selectedProjectIds.filter((id) => allProjectIds.includes(id)).slice(0, 2)
    : [];
  if (selectedProjectIds.length < 2) {
    const rest = allProjectIds.filter((id) => !selectedProjectIds.includes(id));
    selectedProjectIds = [...selectedProjectIds, ...rest].slice(0, 2);
  }

  const pdfRes = await fetch(`${appUrl}/api/extension/resume-pdf`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      profile,
      experienceBulletsById: resume.experienceBulletsById ?? {},
      projectBulletsById: resume.projectBulletsById ?? {},
      selectedExperienceIds,
      selectedProjectIds,
      subsetEnabled: true,
      jd: jd || "",
      ...(effectiveBase ? { base: effectiveBase } : {}),
    }),
  });

  if (!pdfRes.ok) {
    const text = await pdfRes.text();
    throw new Error(`PDF build failed (${pdfRes.status}): ${text.slice(0, 400)}`);
  }

  const buf = await pdfRes.arrayBuffer();
  const pdfBase64 = arrayBufferToBase64(buf);

  return {
    resume,
    pdfBase64,
    // Named after the candidate, never "tailored": recruiters see this name.
    filename: pdfRes.headers.get("X-Resume-Filename") || resumeFilenameFor(profile),
    pages: Number(pdfRes.headers.get("X-Resume-Pages") || 1),
    bulletsDropped: Number(pdfRes.headers.get("X-Resume-Bullets-Trimmed") || 0),
    keptBullets: decodeKeptBullets(pdfRes.headers.get("X-Resume-Kept-Bullets")),
    // The (freshly synced) profile the PDF was built from, for scoring it.
    profile,
    selectedExperienceIds,
    selectedProjectIds,
  };
}

/** "Alex Morgan" → "Alex_Morgan_Resume.pdf", for an app too old to name the file itself. */
function resumeFilenameFor(profile) {
  const base = String(profile?.name || "").normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "_");
  return base ? `${base}_Resume.pdf` : "Resume.pdf";
}

/** A cover letter for this job, written by the app from the profile (and base letter, if any). */
async function handleGenerateCoverLetter({ jd, profile, settings, coverLetterTemplate }) {
  const appUrl = (settings.appUrl || DEFAULT_APP_URL).replace(/\/$/, "");
  await assertOllamaReachable(appUrl, settings);
  return callGenerate(`${appUrl}/api/ai/generate`, buildAiHeaders(settings), {
    kind: "coverLetter",
    jd: jd || "",
    profile,
    skillsMd: settings.skillsMd || "",
    personalContext: settings.personalContext || "",
    coverLetterTemplate: coverLetterTemplate || "",
  });
}

/** The letter as a one-page PDF named after the candidate. */
async function handleBuildCoverLetterPdf({ appUrl, profile, letter }) {
  const base = (appUrl || DEFAULT_APP_URL).replace(/\/$/, "");
  const res = await fetch(`${base}/api/extension/cover-letter-pdf`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ profile, letter }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(`Couldn't make the cover letter PDF (${res.status}). ${data.error || ""}`.trim());
  }
  return {
    pdfBase64: arrayBufferToBase64(await res.arrayBuffer()),
    filename: res.headers.get("X-Resume-Filename") || "Cover_Letter.pdf",
  };
}

/** One of the user's saved résumés as a PDF, built by the app exactly like its Download PDF. */
async function handleBuildResumePdf({ appUrl, profile, resumeDoc }) {
  const base = (appUrl || DEFAULT_APP_URL).replace(/\/$/, "");
  const res = await fetch(`${base}/api/extension/resume-pdf`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ profile, resumeDoc }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(`Couldn't build "${resumeDoc?.title || "your résumé"}" (${res.status}). ${data.error || ""}`.trim());
  }
  return {
    pdfBase64: arrayBufferToBase64(await res.arrayBuffer()),
    filename: res.headers.get("X-Resume-Filename") || resumeFilenameFor(profile),
  };
}

/** The bullets that made it onto the one-page PDF, or null from an older app. */
function decodeKeptBullets(header) {
  if (!header) return null;
  try {
    const bytes = Uint8Array.from(atob(header), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

async function callGenerate(endpoint, headers, body) {
  // The user's own prompts and skills (Settings → Prompts & skills), synced from the app.
  const { aiPrompts } = await chrome.storage.local.get("aiPrompts");
  const res = await fetch(endpoint, {
    method: "POST",
    credentials: "include",
    headers,
    body: JSON.stringify({ aiPrompts: aiPrompts && typeof aiPrompts === "object" ? aiPrompts : {}, ...body }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      text.trim().slice(0, 1200) || `AI call failed (${res.status})`,
    );
  }
  return res.json();
}

/** PUT the full applicationAnswerDocs list to the workspace, saving new Q&A templates. */
async function saveQaTemplates({ appUrl, applicationAnswerDocs }) {
  const base = (appUrl || DEFAULT_APP_URL).replace(/\/$/, "");
  const { workspaceStorageMode } = await chrome.storage.local.get("workspaceStorageMode");
  if (workspaceStorageMode === "local") {
    const saved = await deviceWorkspaceFromApp(base, applicationAnswerDocs);
    if (!saved?.snapshot || saved.mode === "cloud") throw new Error("Open your device workspace in the app and reconnect before saving answers.");
    return { workspace: saved.snapshot.workspace };
  }
  const res = await fetch(`${base}/api/database/workspace/me`, {
    method: "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ applicationAnswerDocs }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Save failed (${res.status}): ${text.slice(0, 300)}`);
  }
  return res.json();
}

/** host+path from a URL, with the usual application/apply/thanks suffixes stripped — same shape as content.js's getJobKey(), used as a fallback when the caller didn't scrape one. */
/** Must match getJobKey() in content.js and canonicalJobKey() in app/lib/job-discovery.ts. */
function normalizeJobKey(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    const cleanPath = u.pathname.replace(/\/(?:application|apply|submission|thanks)(?:\/.*)?$/i, "");
    const names = ["gh_jid", "jk", "vjk", "currentJobId", "jobId", "job_id", "jobid", "reqId", ...(/greenhouse\.io$/.test(host) ? ["token"] : [])];
    const ids = names.filter((n) => u.searchParams.get(n)).map((n) => `${n}=${u.searchParams.get(n)}`);
    return `${host}${cleanPath.replace(/\/+$/, "")}${ids.length ? `?${ids.join("&")}` : ""}`;
  } catch {
    return url || "";
  }
}

/**
 * Find-or-create an `applications` entry by jobKey and push a timeline event.
 * Pure function over the array — used for the cloud (GET/merge/PUT) path.
 * The local-storage path can't close over this (chrome.scripting.executeScript's
 * `func` is serialized on its own), so an identical copy is inlined inside
 * applyApplicationEventToDeviceWorkspace() below. Keep both in sync.
 */
function mergeApplicationEvent(applications, p) {
  const now = Date.now();
  const list = Array.isArray(applications) ? [...applications] : [];
  const key = p.jobKey || normalizeJobKey(p.url);
  let entry = list.find((a) => (a.jobKey || normalizeJobKey(a.jobUrl || "")) === key);
  if (!entry) {
    entry = {
      id: `app_${crypto.randomUUID()}`,
      createdAt: now,
      updatedAt: now,
      company: p.company || "",
      role: p.role || (p.title || "").slice(0, 160),
      jobUrl: p.url || "",
      jd: p.jd || "",
      status: "saved",
      source: "extension",
      jobKey: key,
      events: [],
    };
    list.unshift(entry);
  }
  entry.updatedAt = now;
  if (p.kind === "autofill") {
    entry.events = [
      ...entry.events,
      { id: `evt_${crypto.randomUUID()}`, date: now, type: "autofill", note: "Autofill ran on this application." },
    ];
  } else if (p.kind === "submitted") {

    entry.events = [
      ...entry.events,
      {
        id: `evt_${crypto.randomUUID()}`,
        date: now,
        type: "note",
        note: "Submit detected on the job site form. Confirm the employer accepted your application in the tracker before marking Applied.",
      },
    ];
  }
  const idx = list.findIndex((a) => a.id === entry.id);
  list[idx] = entry;
  return { applications: list, entry };
}

/**
 * Autofill fills one field per message, and every frame reports its own fills,
 * so a single run would log once per field. One log per job covers the run:
 * later calls for the same job within a few minutes share the first result.
 */
const recentAutofillLogs = new Map();
const AUTOFILL_LOG_WINDOW_MS = 10 * 60_000;
function logAutofillOnce(payload) {
  const key = payload?.jobKey || normalizeJobKey(payload?.url || "");
  const now = Date.now();
  for (const [k, v] of recentAutofillLogs) if (now - v.at > AUTOFILL_LOG_WINDOW_MS) recentAutofillLogs.delete(k);
  const recent = recentAutofillLogs.get(key);
  if (recent) return recent.promise;
  const promise = logApplicationEvent({ ...payload, kind: "autofill" });
  recentAutofillLogs.set(key, { at: now, promise });
  promise.catch(() => recentAutofillLogs.delete(key));
  return promise;
}

/**
 * Log an autofill run or a detected submit into the Applications tracker.
 * Respects the user's off-switch and goes through whichever storage mode the
 * signed-in app is actually using — same local/cloud branch saveQaTemplates()
 * already uses, since this writes into the same workspace.
 */
async function logApplicationEvent(p) {
  const { appUrl, workspaceStorageMode, workspaceOwner, autoLogApplications } = await chrome.storage.local.get([
    "appUrl",
    "workspaceStorageMode",
    "workspaceOwner",
    "autoLogApplications",
  ]);
  if (autoLogApplications === false) return { skipped: true, reason: "disabled" };
  const base = (appUrl || DEFAULT_APP_URL).replace(/\/$/, "");

  if (workspaceStorageMode === "local") {
    return applyApplicationEventToDeviceWorkspace(base, p);
  }

  if (!workspaceOwner) throw new Error("Connect & Sync before logging applications.");
  // Bind both requests to the synced account, including switches between GET and PUT.
  const ownerHeader = { "x-tailr-workspace-owner": workspaceOwner };
  const getRes = await fetch(`${base}/api/database/workspace/me`, { credentials: "include", headers: ownerHeader });
  if (getRes.status === 409) throw new Error("The app account changed. Connect & Sync again.");
  if (!getRes.ok) throw new Error(`Could not read workspace (${getRes.status}).`);
  const { workspace } = await getRes.json();
  const merged = mergeApplicationEvent(workspace.applications || [], p);
  const putRes = await fetch(`${base}/api/database/workspace/me`, {
    method: "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json", ...ownerHeader },
    // Only this job's entry, so applications saved elsewhere meanwhile stay.
    body: JSON.stringify({ changes: { applications: { upsert: [merged.entry], remove: [], order: merged.applications.map((a) => a.id) } } }),
  });
  if (putRes.status === 409) throw new Error("The app account changed. Connect & Sync again.");
  if (!putRes.ok) throw new Error(`Save failed (${putRes.status}).`);
  return { applicationId: merged.entry.id, status: merged.entry.status };
}

/**
 * Local-first mode: inject into the signed-in app tab, same identity checks
 * as deviceWorkspaceFromApp() (session-derived owner, workspaceOwner match,
 * refuse if the device switched to cloud mode), then find-or-create the
 * applications entry directly inside the injected function — it can't close
 * over mergeApplicationEvent() above, since chrome.scripting.executeScript's
 * `func` is serialized on its own. Keep the two copies in sync.
 */
async function applyApplicationEventToDeviceWorkspace(appUrl, p) {
  const url = new URL(appUrl);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) {
    throw new Error("Use the app's HTTPS address or localhost.");
  }
  const tabs = await chrome.tabs.query({ url: `${url.origin}/*` });
  if (!tabs.length) return { error: "Open the signed-in app tab before logging applications." };
  const stored = await chrome.storage.local.get(["workspaceOwner"]);
  const [result] = await chrome.scripting.executeScript({
    target: { tabId: tabs[0].id },
    args: [p, stored.workspaceOwner ?? null, url.origin],
    func: async (payload, expectedOwner, expectedOrigin) => {
      if (location.origin !== expectedOrigin) {
        return { error: "The app tab navigated away before logging applications." };
      }
      const session = await (await fetch("/api/auth/session", { credentials: "include", cache: "no-store" })).json();
      const owner = session.user?.id;
      if (!owner) return { error: "Sign in to the app before logging applications." };
      if (expectedOwner !== owner) return { error: "The app account changed. Connect & Sync again." };
      if (localStorage.getItem(`resume-storage-mode:${owner}`) === "cloud") {
        return { error: "Switch to the synced device workspace before logging applications." };
      }
      const request = indexedDB.open("resume-optimizer-private", 1);
      const db = await new Promise((resolve, reject) => {
        request.onupgradeneeded = () => request.result.createObjectStore("workspaces");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(new Error("Could not read device workspace."));
      });
      try {
        let outcome;
        const tx = db.transaction("workspaces", "readwrite");
        const store = tx.objectStore("workspaces");
        await new Promise((resolve, reject) => {
          const read = store.get(owner);
          read.onsuccess = () => {
            const snapshot = read.result;
            if (!snapshot) {
              outcome = { error: "No device workspace yet. Open the app and sign in first." };
              return;
            }
            // Keep in sync with mergeApplicationEvent() in background.js.
            const now = Date.now();
            const list = Array.isArray(snapshot.workspace.applications) ? [...snapshot.workspace.applications] : [];
            const normalizeJobKey = (value) => { try { const u = new URL(value); const host = u.hostname.toLowerCase(); const names = ["gh_jid", "jk", "vjk", "currentJobId", "jobId", "job_id", "jobid", "reqId", ...(/greenhouse\.io$/.test(host) ? ["token"] : [])]; const ids = names.filter((n) => u.searchParams.get(n)).map((n) => `${n}=${u.searchParams.get(n)}`); return host + u.pathname.replace(/\/(?:application|apply|thanks)\b/i, "").replace(/\/+$/, "") + (ids.length ? `?${ids.join("&")}` : ""); } catch { return ""; } };
            const key = payload.jobKey || normalizeJobKey(payload.url);
            let entry = list.find((a) => (a.jobKey || normalizeJobKey(a.jobUrl || "")) === key);
            if (!entry) {
              entry = {
                id: `app_${crypto.randomUUID()}`,
                createdAt: now,
                updatedAt: now,
                company: payload.company || "",
                role: payload.role || (payload.title || "").slice(0, 160),
                jobUrl: payload.url || "",
                jd: payload.jd || "",
                status: "saved",
                source: "extension",
                jobKey: key,
                events: [],
              };
              list.unshift(entry);
            }
            entry.updatedAt = now;
            if (payload.kind === "autofill") {
              entry.events = [
                ...entry.events,
                { id: `evt_${crypto.randomUUID()}`, date: now, type: "autofill", note: "Autofill ran on this application." },
              ];
            } else if (payload.kind === "submitted") {

              entry.events = [
                ...entry.events,
                {
                  id: `evt_${crypto.randomUUID()}`,
                  date: now,
                  type: "note",
                  note: "Submit detected on the job site form. Confirm the employer accepted your application in the tracker before marking Applied.",
                },
              ];
            }
            const idx = list.findIndex((a) => a.id === entry.id);
            list[idx] = entry;
            snapshot.workspace.applications = list;
            store.put(snapshot, owner);
            outcome = { applicationId: entry.id, status: entry.status };
          };
          tx.oncomplete = resolve;
          tx.onerror = tx.onabort = () => reject(new Error("Device save failed."));
        });
        return outcome;
      } finally {
        db.close();
      }
    },
  });
  if (result?.result?.error) return { error: result.result.error };
  return result?.result ?? { error: "No response from app tab." };
}

/**
 * Change saved answers in the app itself: read its current list, apply the
 * edits, write it back. Starting from the app's copy keeps answers added there
 * since the last sync, and the reply is the list the app now holds.
 * @param {{appUrl: string, ops: Array<{type: "upsert", id?: string, question: string, templateAnswer: string, source?: string} | {type: "delete", id: string}>}} payload
 */
async function editSavedAnswers({ appUrl, ops }) {
  const base = (appUrl || DEFAULT_APP_URL).replace(/\/$/, "");
  const { workspaceStorageMode } = await chrome.storage.local.get("workspaceStorageMode");
  // A cloud workspace is saved over HTTP; only browser storage needs an app tab.
  if (workspaceStorageMode === "cloud") return editCloudAnswers(base, ops);
  return withAppTab(base, async (tabId) => {
    const device = await deviceWorkspaceFromApp(base, null, tabId);
    if (device?.snapshot && device.mode === "local") {
      await chrome.storage.local.set({ workspaceStorageMode: "local", workspaceOwner: device.owner });
      const next = applyAnswerOps(device.snapshot.workspace.applicationAnswerDocs || [], ops);
      const saved = await deviceWorkspaceFromApp(base, next, tabId);
      if (!saved?.snapshot) throw new Error("Open Tailr, save your profile once, then try again.");
      return { applicationAnswerDocs: next };
    }
    return editCloudAnswers(base, ops);
  });
}

async function editCloudAnswers(base, ops) {
  const res = await fetch(`${base}/api/database/workspace/me`, { credentials: "include", cache: "no-store" });
  if (!res.ok) {
    throw new Error(res.status === 401 ? "Not signed in. Open Tailr, sign in, then try again." : res.status === 403
      ? "Open Tailr, sign in and save your profile once, then try again."
      : `Couldn't read your saved answers (${res.status}).`);
  }
  const { workspace } = await res.json();
  const next = applyAnswerOps(workspace?.applicationAnswerDocs || [], ops);
  const put = await fetch(`${base}/api/database/workspace/me`, {
    method: "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    // Only the answers this edit touched, so answers saved elsewhere meanwhile stay.
    body: JSON.stringify({ changes: { applicationAnswerDocs: listChanges(workspace?.applicationAnswerDocs || [], next) } }),
  });
  if (!put.ok) throw new Error(`Save failed (${put.status}): ${(await put.text()).slice(0, 300)}`);
  const saved = await put.json().catch(() => null);
  return { applicationAnswerDocs: saved?.workspace?.applicationAnswerDocs || next };
}

/** Item-level changes from `before` to `after` (see WorkspacePatchSchema.changes in the app). */
function listChanges(before, after) {
  const old = new Map(before.map((item) => [item.id, JSON.stringify(item)]));
  const ids = new Set(after.map((item) => item.id));
  return {
    upsert: after.filter((item) => old.get(item.id) !== JSON.stringify(item)),
    remove: [...old.keys()].filter((id) => !ids.has(id)),
    order: after.map((item) => item.id),
  };
}

const sameQuestion = (a, b) => String(a || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() === String(b || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function applyAnswerOps(docs, ops) {
  let next = [...docs];
  const now = Date.now();
  for (const op of ops || []) {
    if (op.type === "delete") {
      next = next.filter((d) => d.id !== op.id);
      continue;
    }
    if (op.type !== "upsert" || !String(op.templateAnswer || "").trim()) continue;
    const templateAnswer = String(op.templateAnswer).trim();
    const source = op.source || "";
    // Edit the answer that was matched, else this board's copy of the same question.
    const at = op.id ? next.findIndex((d) => d.id === op.id) : next.findIndex((d) => sameQuestion(d.question, op.question) && (d.source || "") === source);
    if (at >= 0) next[at] = { ...next[at], templateAnswer, updatedAt: now };
    else {
      const question = String(op.question || "").trim();
      next.push({ id: `aa_${crypto.randomUUID()}`, title: question.slice(0, 80), createdAt: now, updatedAt: now, question, templateAnswer, source });
    }
  }
  return next;
}

let lastWarmAt = 0;
/** Asks the app to load the local model before the user clicks, at most every 5 minutes. */
async function warmAiModel() {
  if (Date.now() - lastWarmAt < 5 * 60_000) return { ok: true, skipped: true };
  const stored = await chrome.storage.local.get(["appUrl", "aiProvider", "ollamaBaseUrl", "ollamaModel"]);
  if ((stored.aiProvider || "gemini") !== "ollama") return { ok: true, skipped: true };
  lastWarmAt = Date.now();
  const appUrl = (stored.appUrl || DEFAULT_APP_URL).replace(/\/$/, "");
  const headers = buildAiHeaders({
    aiProvider: "ollama",
    ollamaBaseUrl: stored.ollamaBaseUrl || "http://127.0.0.1:11434",
    ollamaModel: stored.ollamaModel || "llama3.2",
  });
  const res = await fetch(`${appUrl}/api/ai/ollama-health`, { method: "POST", headers, credentials: "include" });
  return { ok: res.ok };
}

/**
 * Generate a single AI answer for an inline button click on the job page.
 * Loads profile + settings from storage so the content script doesn't need them.
 */
async function handleGenerateFieldAnswer({ question, jd, customInstructions, maxChars, maxWords, draftAnswer, otherAnswers }) {
  const stored = await chrome.storage.local.get([
    "appUrl", "profile", "aiProvider", "geminiApiKey", "groqApiKey", "groqModel", "anthropicApiKey", "anthropicModel",
    "aiProviderKeys", "aiProviderModels", "openAiCompatibleBaseUrl",
    "ollamaBaseUrl", "ollamaModel", "skillsMd", "personalContext",
  ]);

  if (!stored.profile?.name?.trim()) {
    throw new Error("Profile not synced. Open the extension sidebar and click Connect & Sync.");
  }

  const settings = {
    appUrl: (stored.appUrl || DEFAULT_APP_URL).replace(/\/$/, ""),
    aiProvider: stored.aiProvider || "gemini",
    geminiApiKey: stored.geminiApiKey || "",
    groqApiKey: stored.groqApiKey || "",
    groqModel: stored.groqModel || "openai/gpt-oss-120b",
    anthropicApiKey: stored.anthropicApiKey || "",
    anthropicModel: stored.anthropicModel || "claude-opus-5-5",
    aiProviderKeys: stored.aiProviderKeys || {},
    aiProviderModels: stored.aiProviderModels || {},
    openAiCompatibleBaseUrl: stored.openAiCompatibleBaseUrl || "",
    ollamaBaseUrl: stored.ollamaBaseUrl || "http://127.0.0.1:11434",
    ollamaModel: stored.ollamaModel || "llama3.2",
  };

  await assertOllamaReachable(settings.appUrl, settings);

  const result = await callGenerate(`${settings.appUrl}/api/ai/generate`, buildAiHeaders(settings), {
    kind: "applicationAnswer",
    jd: jd || "",
    profile: stored.profile,
    skillsMd: stored.skillsMd || "",
    personalContext: stored.personalContext || "",
    applicationQuestion: question,
    draftAnswer: draftAnswer || "",
    otherAnswers: Array.isArray(otherAnswers) ? otherAnswers.slice(0, 4) : [],
    customInstructions: customInstructions || "",
    maxChars: maxChars || 0,
    maxWords: maxWords || 0,
  });

  return { optimizedAnswer: result.optimizedAnswer || "" };
}

/** Generate AI answers for a list of questions only — no resume/cover-letter generation. */
async function handleGenerateAnswers({ jd, questions, profile, settings }) {
  const appUrl = (settings.appUrl || DEFAULT_APP_URL).replace(/\/$/, "");
  const skillsMd = settings.skillsMd || "";
  const personalContext = settings.personalContext || "";
  const headers = buildAiHeaders(settings);
  const endpoint = `${appUrl}/api/ai/generate`;

  if (!questions?.length) return { answers: [] };

  await assertOllamaReachable(appUrl, settings);

  const answers = await Promise.all(
    questions.map((q) =>
      callGenerate(endpoint, headers, {
        kind: "applicationAnswer",
        jd: jd || "",
        profile,
        skillsMd,
        personalContext,
        applicationQuestion: q.label,
        draftAnswer: q.templateAnswer || "",
      }).then((result) => ({ ...result, selector: q.selector, label: q.label }))
    )
  );

  return { answers };
}

// ─── Local MCP bridge (mcp-bridge.js) ─────────────────────────────────────────
// Connects only when the user installed the bridge's native host.
startMcpBridge({ DEFAULT_APP_URL, buildAiHeaders, deviceWorkspaceFromApp, relayToOriginTab, primaryResume, effectiveProfileForResume });
