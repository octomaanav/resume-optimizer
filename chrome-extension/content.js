/**
 * content.js — Content Script
 *
 * Injected into every page. Handles three jobs:
 *  1. TOGGLE_OVERLAY / HIDE_OVERLAY — show/hide the floating panel iframe.
 *  2. SCRAPE  — extract JD text + application form fields.
 *  3. AUTOFILL — write stored answers into the fields they belong to.
 */

(() => {
  // Guard against double-injection. Must run before any const/func decls.
  if (window.__resumeOptimizerInjected) return;
  window.__resumeOptimizerInjected = true;

  // Remember selects the applicant changed by hand, so their first option counts as an answer.
  document.addEventListener("change", (e) => {
    if (e.isTrusted && e.target instanceof HTMLSelectElement) e.target.dataset.roUserPicked = "1";
  }, true);

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === "TOGGLE_OVERLAY") {
      toggleOverlay();
      sendResponse({ ok: true });
      return;
    }
    if (message.type === "HIDE_OVERLAY") {
      setOverlayVisible(false);
      sendResponse({ ok: true });
      return;
    }
    if (message.type === "SCRAPE") {
      const result = scrapePage();
      cachedScrape = result;
      sendResponse(result);
      return;
    }
    if (message.type === "GET_LAST_SCRAPE") {
      if (cachedScrape) {
        sendResponse(cachedScrape);
      } else {
        const result = scrapePage();
        cachedScrape = result;
        sendResponse(result);
      }
      return;
    }
    if (message.type === "GET_OPTIONS") {
      oneAtATime(() => readOptions(message))
        .then((result) => sendResponse({ ok: true, ...result }))
        .catch((e) => sendResponse({ error: String(e?.message || e) }));
      return true;
    }
    if (message.type === "AUTOFILL") {
      oneAtATime(() => autofill(message.answers))
        .then(async (result) => {
          let tracker = null;
          if (result.filled > 0) {
            const forms = new Set();
            for (const selector of result.filledSelectors || []) {
              let el = null;
              try { el = document.querySelector(selector); } catch {}
              const form = el?.closest?.("form");
              if (form) forms.add(form);
            }
            if (forms.size) observeFormSubmit(forms);

            try {
              const meta = extractJobMeta();
              // Never let a slow or sleeping app hold up the fill result.
              tracker = await Promise.race([chrome.runtime.sendMessage({
                type: "LOG_APPLICATION_AUTOFILL",
                payload: {
                  url: location.href,
                  jobKey: getJobKey(),
                  title: document.title,
                  site: detectSite(),
                  company: meta.company,
                  role: meta.role,
                  jd: (cachedScrape?.jd || "").slice(0, 8000),
                },
              }), new Promise((resolve) => setTimeout(() => resolve(null), 8000))]);
            } catch {
              // Best-effort — autofill result is reported either way.
            }
          }
          sendResponse({ ok: true, ...result, tracker });
        })
        .catch(() => sendResponse({ ok: true, filled: 0, skipped: (message.answers || []).length }));
      return true; // keep port open for async response
    }
    if (message.type === "CANCEL_FILL") {
      fillRun++;
      sendResponse({ ok: true });
      return;
    }
    if (message.type === "ATTACH_RESUME_PDF") {
      const result = attachResumePdf(message.selector, message.base64Pdf, message.filename);
      sendResponse(result);
      return;
    }
    if (message.type === "FILL_PROFILE_SECTIONS") {
      fillProfileSections(message.profile || {})
        .then((res) => sendResponse({ ok: true, ...res }))
        .catch((e) => sendResponse({ error: String(e?.message || e) }));
      return true; // async
    }
    if (message.type === "PAGE_ACTIONS") {
      sendResponse({ ok: true, actions: collectActions() });
      return;
    }
    if (message.type === "PAGE_STATUS") {
      sendResponse({ ok: true, ...pageStatus() });
      return;
    }
    if (message.type === "CLICK_ACTION") {
      sendResponse(clickAction(message.selector, Boolean(message.allowSubmit)));
      return;
    }
    if (message.type === "FILL_WORK_EXPERIENCE") {
      fillWorkExperience(message.experiences || [], { auto: Boolean(message.auto) })
        .then((res) => sendResponse({ ok: true, ...res }))
        .catch((e) => sendResponse({ error: String(e?.message || e) }));
      return true; // async
    }
  });

  // Listen for postMessage from the sidebar iframe (e.g. close button)
  // Only our own sidebar frame may close it, not the page or another frame.
  window.addEventListener("message", (event) => {
    if (event.data?.type !== "RO_CLOSE") return;
    const frame = document.querySelector(`#${OVERLAY_ID} iframe`);
    if (frame && event.source === frame.contentWindow) setOverlayVisible(false);
  });

  // Automatically scrape page on load & notify extension sidebar
  setTimeout(() => {
    try {
      const scraped = scrapePage();
      cachedScrape = scraped;
      if (!isTopFrame && !scraped.fields.length) return;
      chrome.runtime.sendMessage({
        type: "AUTO_DETECTED",
        payload: scraped,
      }).catch(() => {});
    } catch {
      // ignore
    }
  }, 500);

// ─── Overlay ──────────────────────────────────────────────────────────────────

const OVERLAY_ID = "resume-optimizer-overlay";
const PILL_ID = "resume-optimizer-pill";

function toggleOverlay() {
  const overlay = document.getElementById(OVERLAY_ID);
  const isOpen = overlay && overlay.style.display !== "none";
  setCollapsed(isOpen ? true : false);
}

function setOverlayVisible(visible) {
  setCollapsed(!visible);
}

function setCollapsed(collapsed) {
  if (collapsed) {
    const overlay = document.getElementById(OVERLAY_ID);
    if (overlay) overlay.style.display = "none";
    createPill();
  } else {
    const pill = document.getElementById(PILL_ID);
    if (pill) pill.style.display = "none";
    const overlay = document.getElementById(OVERLAY_ID);
    if (overlay) {
      overlay.style.display = "block";
    } else {
      createOverlay();
    }
  }
}

const PILL_POSITION_KEY = "ro_pill_position_v1";
const PILL_SIZE = 48;
const DRAG_THRESHOLD_PX = 4;

function loadPillPosition() {
  try {
    const raw = localStorage.getItem(PILL_POSITION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.left === "number" && typeof parsed?.top === "number") {
      return parsed;
    }
  } catch {
    // ignore
  }
  return null;
}

function savePillPosition(left, top) {
  try {
    localStorage.setItem(PILL_POSITION_KEY, JSON.stringify({ left, top }));
  } catch {
    // ignore quota / security errors
  }
}

function clampPillPosition(left, top) {
  const maxLeft = Math.max(0, window.innerWidth - PILL_SIZE - 8);
  const maxTop = Math.max(0, window.innerHeight - PILL_SIZE - 8);
  return {
    left: Math.min(Math.max(8, left), maxLeft),
    top: Math.min(Math.max(8, top), maxTop),
  };
}

function applyPillPosition(pill, pos) {
  pill.style.left = `${pos.left}px`;
  pill.style.top = `${pos.top}px`;
  pill.style.right = "auto";
  pill.style.bottom = "auto";
}

function createPill() {
  const existing = document.getElementById(PILL_ID);
  if (existing) {
    existing.style.display = "flex";
    return existing;
  }

  const pill = document.createElement("button");
  pill.id = PILL_ID;
  pill.type = "button";
  pill.title = "Open Tailr (drag to move)";
  pill.setAttribute("aria-label", "Open Tailr");
  pill.style.cssText = `
    position: fixed !important;
    left: auto !important;
    top: auto !important;
    bottom: 20px !important;
    right: 20px !important;
    width: ${PILL_SIZE}px !important;
    height: ${PILL_SIZE}px !important;
    border-radius: 12px !important;
    background: linear-gradient(180deg, #3f3f46, #09090b) !important;
    color: #fafafa !important;
    z-index: 2147483647 !important;
    box-shadow: 0 0 0 1px rgba(255,255,255,0.08), 0 8px 24px rgba(9,9,11,0.35), inset 0 1px 0 rgba(255,255,255,0.18) !important;
    cursor: grab !important;
    display: flex !important;
    align-items: center !important;
    justify-content: center !important;
    font-family: system-ui, -apple-system, "Segoe UI", sans-serif !important;
    font-size: 20px !important;
    font-weight: 700 !important;
    letter-spacing: -0.02em !important;
    border: none !important;
    padding: 0 !important;
    transform: scale(1) !important;
    transition: transform 0.15s ease, box-shadow 0.15s ease !important;
    user-select: none !important;
    touch-action: none !important;
  `;
  pill.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M5 7h14M5 12h10M5 17h7"/></svg>`;

  // Restore persisted position, if any.
  const saved = loadPillPosition();
  if (saved) applyPillPosition(pill, clampPillPosition(saved.left, saved.top));

  pill.addEventListener("mouseenter", () => {
    if (!pill.dataset.dragging) {
      pill.style.transform = "scale(1.08)";
      pill.style.boxShadow = "0 0 0 1px rgba(255,255,255,0.12), 0 10px 28px rgba(9,9,11,0.45), inset 0 1px 0 rgba(255,255,255,0.18)";
    }
  });
  pill.addEventListener("mouseleave", () => {
    pill.style.transform = "scale(1)";
    pill.style.boxShadow = "0 0 0 1px rgba(255,255,255,0.08), 0 8px 24px rgba(9,9,11,0.35), inset 0 1px 0 rgba(255,255,255,0.18)";
  });

  // ─── Drag handling ────────────────────────────────────────────────
  let dragState = null; // { startX, startY, originLeft, originTop, moved }

  const onPointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return; // left click only
    const rect = pill.getBoundingClientRect();
    dragState = {
      startX: e.clientX,
      startY: e.clientY,
      originLeft: rect.left,
      originTop: rect.top,
      moved: false,
    };
    pill.setPointerCapture?.(e.pointerId);
    pill.style.transition = "none";
    pill.style.cursor = "grabbing";
    e.preventDefault();
  };

  const onPointerMove = (e) => {
    if (!dragState) return;
    const dx = e.clientX - dragState.startX;
    const dy = e.clientY - dragState.startY;
    if (!dragState.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
    dragState.moved = true;
    pill.dataset.dragging = "1";

    const next = clampPillPosition(
      dragState.originLeft + dx,
      dragState.originTop + dy
    );
    applyPillPosition(pill, next);
  };

  const onPointerUp = (e) => {
    if (!dragState) return;
    const wasDrag = dragState.moved;
    try {
      pill.releasePointerCapture?.(e.pointerId);
    } catch {}
    pill.style.transition = "transform 0.15s ease, box-shadow 0.15s ease";
    pill.style.cursor = "grab";

    if (wasDrag) {
      const rect = pill.getBoundingClientRect();
      const snapped = clampPillPosition(rect.left, rect.top);
      applyPillPosition(pill, snapped);
      savePillPosition(snapped.left, snapped.top);
      // Prevent the synthetic click that may follow.
      setTimeout(() => {
        delete pill.dataset.dragging;
      }, 0);
    } else {
      delete pill.dataset.dragging;
    }
    dragState = null;
  };

  pill.addEventListener("pointerdown", onPointerDown);
  pill.addEventListener("pointermove", onPointerMove);
  pill.addEventListener("pointerup", onPointerUp);
  pill.addEventListener("pointercancel", onPointerUp);

  pill.addEventListener("click", (e) => {
    // If the mouseup ended a drag, swallow the click.
    if (pill.dataset.dragging) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    setCollapsed(false);
  });

  // Keep it inside the viewport if the window resizes.
  window.addEventListener("resize", () => {
    const rect = pill.getBoundingClientRect();
    if (rect.left === 0 && rect.top === 0) return; // not positioned yet
    const next = clampPillPosition(rect.left, rect.top);
    applyPillPosition(pill, next);
  });

  document.documentElement.appendChild(pill);
  return pill;
}

function createOverlay() {
  document.getElementById(OVERLAY_ID)?.remove();

  const overlay = document.createElement("div");
  overlay.id = OVERLAY_ID;
  overlay.style.cssText = `
    position: fixed !important;
    top: 12px !important;
    right: 12px !important;
    bottom: auto !important;
    width: 392px !important;
    max-width: calc(100vw - 24px) !important;
    height: min(calc(100vh - 24px), 820px) !important;
    z-index: 2147483647 !important;
    box-shadow: 0 0 0 1px rgba(113,113,122,0.35), 0 24px 64px -12px rgba(9,9,11,0.45) !important;
    background: transparent !important;
    border: none !important;
    border-radius: 16px !important;
    overflow: hidden !important;
    display: block !important;
    pointer-events: auto !important;
  `;

  const iframe = document.createElement("iframe");
  iframe.src = chrome.runtime.getURL("sidebar/sidebar.html");
  iframe.style.cssText = `
    width: 100% !important;
    height: 100% !important;
    border: none !important;
    display: block !important;
    background: transparent !important;
  `;
  iframe.allow = "clipboard-write";
  iframe.title = "Tailr";

  overlay.appendChild(iframe);
  document.documentElement.appendChild(overlay);
}

// ─── Auto-detection ──────────────────────────────────────────────────────────

let cachedScrape = null;

// Hostnames that are known ATS / job board / careers domains. Match suffix.
const KNOWN_ATS_HOST_PATTERNS = [
  /(^|\.)greenhouse\.io$/i,
  /(^|\.)lever\.co$/i,
  /(^|\.)myworkdayjobs\.com$/i,
  /(^|\.)workday\.com$/i,
  /(^|\.)ashbyhq\.com$/i,
  /(^|\.)workable\.com$/i,
  /(^|\.)smartrecruiters\.com$/i,
  /(^|\.)icims\.com$/i,
  /(^|\.)recruitee\.com$/i,
  /(^|\.)jobvite\.com$/i,
  /(^|\.)bamboohr\.com$/i,
  /(^|\.)taleo\.net$/i,
  /(^|\.)oraclecloud\.com$/i,
  /(^|\.)successfactors\.(com|eu)$/i,
  /(^|\.)breezy\.hr$/i,
  /(^|\.)teamtailor\.com$/i,
  /(^|\.)pinpointhq\.com$/i,
  /(^|\.)rippling\.com$/i,
];

const APPLICATION_PATH_PATTERNS = [
  /\/apply(\/|$|\?)/i,
  /\/application(\/|$|\?)/i,
  /\/jobs?\//i,
  /\/careers?\//i,
  /\/positions?\//i,
];

// CSS markers for ATS-specific markup, even when embedded on a custom domain.
const ATS_DOM_MARKERS = [
  // Greenhouse
  "#application_form",
  "#application_questions",
  "#custom_questions",
  "[class*='application--questions']",
  "iframe[src*='greenhouse.io']",
  // Lever
  ".posting-form",
  ".application-form",
  // Workday
  "[data-automation-id='jobApplicationForm']",
  "[data-automation-id*='question']",
  "[data-automation-id^='formField']",
  // Ashby
  "[class*='_ashby']",
  "[class*='ashby-application']",
  // Workable
  "form[action*='workable']",
  // SmartRecruiters
  "[data-test='job-application-form']",
  // iCIMS
  "form[id*='icims']",
];

function isKnownAts() {
  const host = location.hostname || "";
  if (KNOWN_ATS_HOST_PATTERNS.some((re) => re.test(host))) return true;
  for (const sel of ATS_DOM_MARKERS) {
    try {
      if (document.querySelector(sel)) return true;
    } catch {
      // bad selector — skip
    }
  }
  return false;
}

function looksLikeApplicationPage() {
  return APPLICATION_PATH_PATTERNS.some((re) => re.test(location.pathname));
}

let autoScrapeTimer = null;
let autoScrapeDueBy = 0;
/** Waits for the page to settle, but no longer than 3 s: a page with a ticking clock never settles. */
function scheduleAutoScrape(delayMs = 600) {
  clearTimeout(autoScrapeTimer);
  const now = Date.now();
  if (!autoScrapeDueBy) autoScrapeDueBy = now + 3000;
  autoScrapeTimer = setTimeout(() => {
    autoScrapeDueBy = 0;
    try {
      runAutoScrape();
    } catch (e) {
      console.warn("[Tailr] Auto-scrape failed:", e);
    }
  }, Math.max(0, Math.min(delayMs, autoScrapeDueBy - now)));
}

function runAutoScrape() {
  if (!isKnownAts() && !looksLikeApplicationPage()) return;

  // Make the floating pill visible the moment we recognize an ATS page so the
  // extension is "active" without the user clicking the toolbar icon. Idempotent.
  ensurePillForAtsPage();

  const result = scrapePage();

  // Skip noisy updates: must have at least one field OR non-trivial JD.
  const fieldCount = result.fields?.length || 0;
  const jdLen = (result.jd || "").length;
  const resumeFileCount = (result.resumeFileInputs?.length || 0) + (result.coverLetterFileInputs?.length || 0);
  if (fieldCount === 0 && jdLen < 200 && resumeFileCount === 0) return;

  // Skip if nothing changed since last broadcast.
  // Steps of one application can have equally many fields, so compare labels too.
  const frames = document.querySelectorAll("iframe[src]").length;
  const sig = [result.fields.map((f) => `${f.selector}|${f.label}`).join(), jdLen, resumeFileCount, frames, result.url].join("::");
  if (cachedScrape && cachedScrape.__sig === sig) return;

  result.__sig = sig;
  cachedScrape = result;

  // Inject AI generate buttons on essay fields whenever the page state changes.
  injectEssayButtons(result.fields || []);

  // Notify any open sidebar(s). Wrapped because the extension may be reloading.
  try {
    if (chrome?.runtime?.id) {
      chrome.runtime
        .sendMessage({ type: "AUTO_DETECTED", payload: result })
        .catch?.(() => {});
    }
  } catch {
    // context invalidated during dev reload — ignore
  }
}

// Auto-show the collapsed pill on detected ATS pages. We never auto-open the
// full overlay (too intrusive) — the pill is a 48px draggable affordance the
// user can click to expand. createPill() / setCollapsed(true) are idempotent
// so this is safe to call repeatedly from the mutation observer.
function ensurePillForAtsPage() {
  // Only auto-show in the top frame; iframes get their own content-script
  // injection but should never render the floating UI.
  if (window.top !== window) return;
  if (!document.body) return;

  // Respect "user dismissed" flag — if they explicitly closed the pill on this
  // host this session, leave it alone. (We don't have a close on the pill yet,
  // so this is a forward-looking guard.)
  try {
    if (sessionStorage.getItem("ro_pill_dismissed_v1") === location.hostname) {
      return;
    }
  } catch {
    // sessionStorage may be blocked on some pages — ignore.
  }

  // If the overlay is currently expanded, leave it alone. Otherwise ensure the
  // pill exists.
  const overlay = document.getElementById(OVERLAY_ID);
  const overlayOpen = overlay && overlay.style.display !== "none";
  if (!overlayOpen) setCollapsed(true);
}

function startAutoDetection() {
  // Show the pill ASAP if this is clearly an ATS page, so the user sees the
  // extension is active even before the first scrape completes.
  if (isKnownAts() || looksLikeApplicationPage()) {
    if (document.body) {
      ensurePillForAtsPage();
    } else {
      document.addEventListener("DOMContentLoaded", ensurePillForAtsPage, { once: true });
    }
  }

  // Initial pass shortly after script injection.
  scheduleAutoScrape(800);

  // Re-scan when the DOM changes substantially (Workday is a SPA, Greenhouse
  // injects the EEOC section after the rest of the form, etc.).
  // Only on pages that look like a job board or application: runAutoScrape()
  // ignores every other page, so watching them would only cost CPU.
  let observer;
  const observeIfRelevant = () => {
    if (observer || (!isKnownAts() && !looksLikeApplicationPage())) return;
    try {
      observer = new MutationObserver(() => scheduleAutoScrape(700));
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
      });
    } catch {
      // ignore
    }
  };
  observeIfRelevant();

  // Re-scan on SPA navigation (Workday, Ashby, etc.)
  let lastUrl = location.href;
  const tick = setInterval(() => {
    // The extension was updated or reloaded: this copy can no longer reach it.
    // Step aside so the copy Chrome injects next owns the page alone.
    if (!chrome.runtime?.id) {
      clearInterval(tick);
      observer?.disconnect();
      removeEssayButtons();
      return;
    }
    // An embedded application form can show up after the page loads.
    if (!observer && isKnownAts()) {
      observeIfRelevant();
      scheduleAutoScrape(300);
    }
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      cachedScrape = null;
      observeIfRelevant();
      scheduleAutoScrape(900);
    }
  }, 1500);

  // Also re-scan after window load for safety.
  if (document.readyState === "complete") {
    scheduleAutoScrape(1200);
  } else {
    window.addEventListener("load", () => scheduleAutoScrape(1200), { once: true });
  }
}

// A panel, pill or Generate buttons left by an earlier copy of the extension
// (before an update or reload) talk to an extension that no longer exists.
// Replace them; this copy recreates what the page needs.
for (const el of document.querySelectorAll(`#${OVERLAY_ID}, #${PILL_ID}, .ro-ai-gen-btn, .ro-ai-menu-host`)) el.remove();

// Kick off auto-detection. Safe even on non-ATS pages — gated inside.
startAutoDetection();

// ─── Scraping ───

// Company career pages often embed the real form in a frame. Ads and widgets
// are frames too, so a frame only counts when it looks like an application.
const isTopFrame = window.top === window;

function scrapePage() {
  const meta = extractJobMeta();
  const fields = extractFormFields();
  const relevant = isTopFrame || isKnownAts() || looksLikeApplicationPage() || fields.length >= 3;
  const result = {
    jd: relevant ? extractJobDescription() : "",
    fields: relevant ? fields : [],
    resumeFileInputs: extractResumeFileInputs(),
    coverLetterFileInputs: extractCoverLetterFileInputs(),
    url: location.href,
    title: document.title,
    site: detectSite(),
    jobKey: getJobKey(),
    company: meta.company,
    role: meta.role,
  };
  return result;
}

/**
 * Best-effort company/role guess for the application tracker. Wrong or blank
 * is fine — the user edits both in-app. Reuses the same JSON-LD JobPosting
 * parsing extractJdFromScriptTags() already does for the JD text, since most
 * ATS pages that embed a description also embed a title/hiringOrganization.
 */
function jobLdFitsPage(obj, role) {
  try {
    if (obj.url) {
      const posted = new URL(obj.url, location.href);
      if (posted.hostname === location.hostname && posted.pathname.replace(/\/$/, "") !== location.pathname.replace(/\/$/, "")) return false;
    }
  } catch { /* a malformed url says nothing either way */ }
  if (!role) return true;
  const needle = role.toLowerCase();
  const heading = [...document.querySelectorAll("h1, h2")].slice(0, 6).map((h) => h.textContent || "").join(" ");
  return `${document.title} ${heading}`.toLowerCase().includes(needle);
}

function extractJobMeta() {
  try {
    const jsonLdScripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (const script of jsonLdScripts) {
      try {
        const data = JSON.parse(script.textContent);
        const obj = Array.isArray(data)
          ? data.find((x) => x && x["@type"] === "JobPosting")
          : (data && data["@type"] === "JobPosting" ? data : null);
        if (obj) {
          const company = (obj.hiringOrganization?.name || "").trim();
          const role = (obj.title || "").trim();
          // A single-page board can keep the previous job's JSON-LD after
          // moving to another posting; trust it only while it fits this page.
          if (!jobLdFitsPage(obj, role)) continue;
          if (company || role) return { company, role };
        }
      } catch {}
    }
  } catch {}

  // Fallback: heuristic split of document.title ("Role - Company", "Role at
  // Company | ATS", "Company - Role", …). Picking the wrong side of the split
  // is harmless — both fields are freely editable on the detail page.
  const title = (document.title || "").trim();
  const parts = title.split(/\s+(?:-|–|—|\|)\s+/).map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 2) return { company: parts[1], role: parts[0] };
  return { company: "", role: title.slice(0, 160) };
}

const JD_MAX_CHARS = 12000;
const fetchedJobKeys = new Set(); // one attempt per posting, not one per DOM mutation
const jdCache = new Map(); // cache key → JD, for pages that block sessionStorage

// Boards that identify the job by query string rather than by path.
const JOB_ID_PARAMS = ["gh_jid", "jk", "vjk", "currentJobId", "jobId", "job_id", "jobid", "job", "reqId", "pid"];

/** The posting's path, with any application-step suffix removed. */
function getJobPath() {
  return location.pathname.replace(/\/(application|apply|submission|thanks)(\/.*)?$/i, "").replace(/\/+$/, "");
}

/** Must match background.js normalizeJobKey() and canonicalJobKey() in app/lib/job-discovery.ts. */
function getJobKey() {
  const host = location.hostname.toLowerCase();
  const cleanPath = location.pathname.replace(/\/(?:application|apply|submission|thanks)(?:\/.*)?$/i, "");
  const params = new URLSearchParams(location.search);
  const names = ["gh_jid", "jk", "vjk", "currentJobId", "jobId", "job_id", "jobid", "reqId", ...(/greenhouse\.io$/.test(host) ? ["token"] : [])];
  const ids = names.filter((n) => params.get(n)).map((n) => `${n}=${params.get(n)}`);
  return `${host}${cleanPath.replace(/\/+$/, "")}${ids.length ? `?${ids.join("&")}` : ""}`;
}

/**
 * In-page JD cache key, richer than getJobKey(): also folds in query-string
 * job ids for SPA boards that identify a posting that way. Local caching
 * only — never sent to the server, so it doesn't need to match
 * normalizeJobKey()/canonicalJobKey().
 */
function getCacheKey() {
  const params = new URLSearchParams(location.search);
  const ids = JOB_ID_PARAMS.filter((p) => params.get(p)).map((p) => `${p}=${params.get(p)}`);
  return `${location.hostname}${getJobPath()}${ids.length ? `?${ids.join("&")}` : ""}`;
}

const initialJobKey = getCacheKey();

function getRootJobUrl() {
  return `${location.origin}${getJobPath()}${location.search}`;
}

function saveJdToStorage(jdText) {
  if (!jdText || jdText.length < 250) return;
  const key = getCacheKey();
  const existing = jdCache.get(key) || "";
  if (existing && jdText.length < existing.length * 0.7) return;
  jdCache.set(key, jdText);
  try {
    const prev = sessionStorage.getItem(`ro_jd_v2_${key}`) || "";
    if (prev && jdText.length < prev.length * 0.7) return;
    sessionStorage.setItem(`ro_jd_v2_${key}`, jdText);
  } catch {}
}

/** Only ever returns the JD saved for THIS posting, never the last one viewed. */
function loadJdFromStorage() {
  const key = getCacheKey();
  try {
    const cached = sessionStorage.getItem(`ro_jd_v2_${key}`);
    if (cached) return cached;
  } catch {}
  return jdCache.get(key) || "";
}

const JD_SKIP_TAGS = new Set([
  "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "FORM", "INPUT", "TEXTAREA", "SELECT", "BUTTON", "NAV", "FOOTER", "IFRAME",
]);
const JD_BLOCK_TAGS = new Set([
  "P", "DIV", "LI", "UL", "OL", "H1", "H2", "H3", "H4", "H5", "H6", "SECTION", "ARTICLE", "HEADER", "TR", "TABLE", "DT", "DD", "BLOCKQUOTE", "PRE", "MAIN",
]);

/**
 * Text of a node with its line structure kept. `innerText` on a detached node
 * is just `textContent`: it glues blocks together ("PythonReact") and loses the
 * headings that separate requirements from the company blurb.
 */
function blockText(root) {
  let out = "";
  const walk = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += node.nodeValue;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
    const tag = (node.tagName || "").toUpperCase();
    if (JD_SKIP_TAGS.has(tag)) return;
    if (tag === "BR") {
      out += "\n";
      return;
    }
    const block = JD_BLOCK_TAGS.has(tag);
    if (/^H[1-6]$/.test(tag)) out += "\n\n";
    else if (block && !/\n\s*$/.test(out)) out += "\n";
    node.childNodes.forEach(walk);
    if (block && !/\n\s*$/.test(out)) out += "\n";
  };
  walk(root);
  return out
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Plain text from an HTML string, including entity-escaped HTML (Greenhouse). */
function htmlToText(html) {
  let source = String(html || "");
  for (let i = 0; i < 2; i++) {
    const doc = new DOMParser().parseFromString(source, "text/html");
    const isMarkup = /<[a-z][^>]*>/i.test(source);
    const text = isMarkup ? blockText(doc.body) : doc.body.textContent || "";
    // Decoding may reveal another layer of markup; go round once more if so.
    if (!/<\/?(p|div|ul|li|br|h\d|strong|span)\b[^>]*>/i.test(text)) {
      return (isMarkup ? text : text.trim());
    }
    source = text;
  }
  return source.replace(/<[^>]+>/g, " ").trim();
}

/** Longest description-like string anywhere in a JSON blob. */
function longestDescription(data) {
  let best = "";
  const visit = (node, depth) => {
    if (!node || typeof node !== "object" || depth > 14) return;
    for (const [key, value] of Object.entries(node)) {
      if (typeof value === "string") {
        if (/^(job)?(description|content)(html|plain|body)?$/i.test(key) && value.length > best.length) best = value;
      } else {
        visit(value, depth + 1);
      }
    }
  };
  visit(data, 0);
  return best;
}

/** Extract JD directly from embedded JSON script tags (Next.js __NEXT_DATA__, JSON-LD, etc.) */
function extractJdFromScriptTags(doc = document) {
  // 1. Schema.org JobPosting: explicitly the job, so prefer it.
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const data = JSON.parse(script.textContent);
      const nodes = [data, data?.["@graph"]].flat().filter(Boolean);
      const posting = nodes.find((n) => [n["@type"]].flat().includes("JobPosting"));
      const text = htmlToText(posting?.description);
      if (text.length > 150) return truncate(text, JD_MAX_CHARS);
    } catch {
      // malformed JSON-LD is common; try the next one
    }
  }
  // 2. Next.js page data.
  try {
    const raw = doc.getElementById("__NEXT_DATA__")?.textContent;
    const text = raw ? htmlToText(longestDescription(JSON.parse(raw))) : "";
    if (text.length > 150) return truncate(text, JD_MAX_CHARS);
  } catch {}
  return "";
}

/** Background fetch root job posting HTML if viewing /application directly */
function fetchRootJdBackground() {
  const rootUrl = getRootJobUrl();
  const requestedFor = getCacheKey();
  if (fetchedJobKeys.has(requestedFor) || rootUrl === location.href.split("#")[0]) return;
  fetchedJobKeys.add(requestedFor);

  fetch(rootUrl, { credentials: "same-origin" })
    .then((res) => (res.ok ? res.text() : ""))
    .then((html) => {
      if (!html || getCacheKey() !== requestedFor) return; // navigated away meanwhile
      const doc = new DOMParser().parseFromString(html, "text/html");
      const text = extractJdFromScriptTags(doc) || extractJdFromDom(doc);
      if (text.length < 250) return;
      saveJdToStorage(text);
      scheduleAutoScrape(100);
    })
    .catch(() => {});
}

// Specific containers first; the generic class match is a last resort.
const JD_SELECTORS = [
  '[data-automation-id="jobPostingDescription"]',
  '[data-automation-id="jobPostingDescriptionText"]',
  '[data-automation-id="job-posting-details"]',
  ".jobs-description__content",
  ".jobs-box__html-content",
  "#jobDescriptionText",
  ".jobsearch-jobDescriptionText",
  ".job__description",
  ".job-post-container",
  ".posting-description",
  ".posting-body",
  ".posting-page .content",
  "#content .posting-headline ~ div",
  ".job-description",
  "[data-job-description]",
  '[id*="job-description"]',
  '[id*="jobDescription"]',
  '[class*="jobDescription"]',
  '[class*="_description_"]',
  '[class*="JobPosting"]',
  'article[class*="job"]',
  '[class*="job-detail"]',
  '[class*="jobDetail"]',
  '[class*="description"]',
  '[class*="ashby"]',
];

function extractJdFromDom(doc = document) {
  for (const sel of JD_SELECTORS) {
    // Lever splits a posting across sibling blocks, so take every outermost match.
    const matches = Array.from(doc.querySelectorAll(sel));
    const outer = matches.filter((el) => !matches.some((o) => o !== el && o.contains(el)));
    const text = outer.map(blockText).filter(Boolean).join("\n\n");
    if (text.length >= 250) return truncate(text, JD_MAX_CHARS);
  }
  return "";
}

/**
 * Extract the job description text from the page: embedded data, then the DOM,
 * then whatever was saved for this posting, then a fetch of the posting itself.
 */
function extractJobDescription() {
  const isAppPath = /\/(application|apply|submission)\b/i.test(location.pathname);
  const stored = loadJdFromStorage();

  // A single-page app keeps the first job's script tags after navigating, so
  // they only describe the posting the page was loaded on.
  const scriptJd = getCacheKey() === initialJobKey ? extractJdFromScriptTags() : "";
  // On an application step, "description" blocks are usually field help text or
  // header/form boilerplate (e.g. Stripe's /apply page), so prefer stored or fetched JD.
  const found = scriptJd || (isAppPath && stored ? "" : extractJdFromDom());

  // On an application path without a stored JD, fetch the parent posting in the
  // background even if the form page matched a short boilerplate block.
  if (isAppPath && !stored && !scriptJd) {
    fetchRootJdBackground();
    return found;
  }

  if (found.length >= 250 && found.length >= stored.length * 0.6) {
    saveJdToStorage(found);
    return found;
  }
  if (stored) return stored;
  if (isAppPath) fetchRootJdBackground();
  return found;
}

/**
 * Scan within known "application questions" containers and return every
 * visible input/textarea that has a descriptive label. Much more permissive
 * than the generic scan because we trust the container.
 */
// Labels that are basic PII / navigation, skipped during the wide ATS fallback
// scan (but kept when scanning an explicit, trusted question container).
// ─── Finding the questions ───────────────────────────────────────────────────

const CHOICE_SEL =
  'input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"]';
const CONTROL_SEL =
  'textarea, select, input, [contenteditable="true"], [contenteditable=""], [role="textbox"], [role="combobox"], [role="spinbutton"], ' +
  'button[aria-haspopup="listbox"], [data-uxi-widget-type="selectinput"], [role="radio"], [role="checkbox"]';

// Never answered from stored text: uploads, buttons, secrets, site search.
const SKIP_INPUT_TYPES = new Set(["hidden", "file", "submit", "button", "image", "reset", "password", "search", "range", "color"]);
const SKIP_REGION_SEL = [
  "nav", "footer", '[role="search"]', '[role="listbox"]', '[aria-hidden="true"]',
  '[id*="cookie" i]', '[class*="cookie" i]', '[id*="onetrust" i]', ".iti__dropdown-content", ".grecaptcha-badge",
].join(", ");

// Wrappers that hold exactly one question on the boards that mark them.
const ENTRY_SEL = "[data-field-path], [data-field-entry-id], [class*='_fieldEntry_'], [data-automation-id^='formField']";
const CHOICE_WRAPPER_SEL = `fieldset, [role='radiogroup'], [role='group'], ${ENTRY_SEL}`;
const LABEL_SEL = "label, legend, h1, h2, h3, h4, h5, h6, [class*='label'], [class*='question'], [class*='title'], [class*='heading']";

// Values a widget uses as its own default rather than as a real answer.
const NOISE_VALUES = new Set(["on", "off", "true", "false", "value"]);

const isEditable = (el) => ["true", ""].includes(el?.getAttribute?.("contenteditable"));
const selectControl = (el) => el?.closest?.('[class*="select__control"]') || null;

/** A control the applicant can see and answer. */
function isAskable(el) {
  if (el.disabled || el.closest(SKIP_REGION_SEL)) return false;
  if (el.tagName === "INPUT" && SKIP_INPUT_TYPES.has(el.type)) return false;
  if (el.readOnly && !isDropdown(el)) return false;
  if (isChoiceInput(el)) return isChoiceVisible(el);
  // Read-only rich text is marked up as a text box too.
  if (!el.matches("input, textarea, select, button") && !isDropdown(el) && !el.isContentEditable && !el.querySelector("input")) return false;
  return isVisible(selectControl(el) || el);
}

/** Custom dropdowns and typeaheads: react-select, Workday buttons, ARIA comboboxes. */
function isDropdown(el) {
  if (el.tagName === "SELECT" || el.tagName === "TEXTAREA") return false;
  if (selectControl(el)) return true;
  const role = (el.getAttribute("role") || "").toLowerCase();
  const popup = el.getAttribute("aria-haspopup");
  const autocomplete = el.getAttribute("aria-autocomplete");
  return (
    role === "combobox" || role === "listbox" || (popup && popup !== "false") ||
    (autocomplete && autocomplete !== "none") || el.getAttribute("data-uxi-widget-type") === "selectinput"
  );
}

/**
 * Every question on the page, once each, in page order:
 * { el, kind, label, options: [{ el, text }] }
 * kind: text | select | dropdown | choice (pick one) | multi (pick several) | checkbox
 */
function collectQuestions() {
  const questions = [];
  const claimed = new Set();
  for (const el of document.querySelectorAll(CONTROL_SEL)) {
    if (claimed.has(el) || !isAskable(el)) continue;
    // An ARIA wrapper and the input inside it are one control.
    if (el.parentElement?.closest('[role="combobox"], button[aria-haspopup="listbox"]')) continue;

    let question;
    if (isChoiceInput(el)) {
      question = choiceQuestion(el);
      for (const c of question.claims) claimed.add(c);
    } else {
      const kind = el.tagName === "SELECT" ? "select" : isDropdown(el) ? "dropdown" : "text";
      const options = kind === "select"
        ? Array.from(el.options).filter((o) => !o.disabled && !isPlaceholderText(o.text)).map((o) => ({ el: o, text: o.text.trim() }))
        : [];
      question = { el, kind, options, label: getFieldLabel(el) };
    }
    if (question.label) questions.push(question);
  }
  return questions;
}

/** The radio, checkbox or yes/no-button question that `el` belongs to. */
function choiceQuestion(el) {
  const wrapper = el.closest(CHOICE_WRAPPER_SEL);

  // Ashby's yes/no: two buttons, plus a checkbox that only mirrors them.
  const buttons = Array.from(el.parentElement?.querySelectorAll(":scope > button, :scope > [role='button']") || []).filter(isVisible);
  if (buttons.length >= 2) {
    const options = buttons.map((b) => ({ el: b, text: b.innerText.trim() }));
    return { el, kind: "choice", options, claims: [el], label: getGroupLabel([el, ...buttons], []) };
  }

  const isRadio = el.type === "radio" || el.getAttribute("role") === "radio";
  const name = el.getAttribute("name");
  const scope = el.form || document;
  let inputs = name ? Array.from(scope.querySelectorAll(`input${safeAttrSelector("name", name)}`)).filter((i) => i.type === el.type) : [];
  if (inputs.length < 2) {
    // Some boards name each checkbox after its own option; the wrapper groups them.
    const near = wrapper ? Array.from(wrapper.querySelectorAll(CHOICE_SEL)).filter((i) => (i.type === "radio" || i.getAttribute("role") === "radio") === isRadio) : [];
    const otherControls = wrapper ? Array.from(wrapper.querySelectorAll("textarea, select, input")).filter((i) => !isChoiceInput(i) && isAskable(i)) : [];
    inputs = near.length > 1 && otherControls.length <= 1 ? near : [el];
  }

  const options = inputs.filter(isChoiceVisible).map((i) => ({ el: i, text: cleanLabel(getChoiceOptionLabel(i)) }));
  const texts = options.map((o) => o.text);
  if (inputs.length === 1 && !isRadio) {
    // A lone tick box: "I agree to the privacy policy" is itself the question.
    const own = texts[0] || "";
    const heading = own.length > 20 ? "" : getGroupLabel(inputs, texts);
    return { el, kind: "checkbox", options, claims: inputs, label: heading || own };
  }
  return { el: inputs[0], kind: isRadio ? "choice" : "multi", options, claims: inputs, label: getGroupLabel(inputs, texts) };
}

/** What the applicant has already answered, or "" for an untouched question. */
function currentAnswer({ el, kind, options }) {
  if (kind === "select") {
    const opt = el.selectedOptions[0];
    // The browser preselects the first option; that isn't an answer, unless the applicant picked it.
    return !opt || isPlaceholderText(opt.text) || (el.selectedIndex === 0 && !opt.defaultSelected && !el.dataset.roUserPicked) ? "" : opt.text.trim();
  }
  if (kind === "choice" || kind === "multi" || kind === "checkbox") return options.filter((o) => isChosen(o.el)).map((o) => o.text || "Yes").join(", ");
  const control = selectControl(el);
  if (control) {
    return Array.from(control.querySelectorAll('[class*="single-value"], [class*="singleValue"], [class*="multi-value__label"]')).map((v) => v.innerText.trim()).join(", ");
  }
  const value = (el.tagName === "INPUT" || el.tagName === "TEXTAREA" ? el.value : el.innerText || "").trim();
  if (kind === "dropdown" && el.tagName !== "INPUT" && isPlaceholderText(value)) return "";
  return /^\+\d{0,3}$/.test(value) ? "" : value; // a phone box showing only its country code
}

const isChosen = (el) => Boolean(el.checked) || el.getAttribute("aria-checked") === "true" || el.getAttribute("aria-pressed") === "true";

const MAX_OPTIONS = 400; // every country, and then some

function extractFormFields() {
  return collectQuestions().map((q) => ({
    label: q.label.slice(0, 400),
    selector: questionSelector(q),
    kind: q.kind,
    tagName: q.el.tagName.toLowerCase(),
    ...(q.kind === "text" ? getFieldLimit(q.el, q.label) : { maxChars: 0, maxWords: 0 }),
    currentValue: currentAnswer(q),
    options: q.options.map((o) => o.text).filter(Boolean).slice(0, MAX_OPTIONS),
    required: isRequiredQuestion(q),
  }));
}

function isRequiredQuestion(q) {
  const el = q.el;
  if (el.required || el.getAttribute?.("aria-required") === "true") return true;
  if ((q.options || []).some((o) => o.el?.required || o.el?.getAttribute?.("aria-required") === "true")) return true;
  // Labels are read without the asterisk, so look at the label element itself.
  const raw = [q.label, ...Array.from(el.labels || []).map((l) => l.textContent), el.closest?.("fieldset")?.querySelector("legend")?.textContent]
    .map((t) => String(t || "").replace(/\s+/g, " ").trim());
  return raw.some((t) => /[*✱﹡]$/.test(t) || /\(required\)$/i.test(t));
}

/** A selector that resolves to this question's control and nothing else. */
function questionSelector({ el }) {
  const selector = getUniqueSelector(el);
  if (selectorResolvesTo(selector, el)) return selector;
  if (!el.dataset.tailrField) el.dataset.tailrField = Math.random().toString(36).slice(2, 10);
  return safeAttrSelector("data-tailr-field", el.dataset.tailrField);
}

// ─── Labels ──────────────────────────────────────────────────────────────────

const cleanLabel = (s) =>
  String(s || "").replace(/ /g, " ").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").replace(/[\s*✱﹡]+$/g, "").replace(/^[\s*✱﹡]+/g, "").trim();
const usableLabel = (t) => t.length > 1 && t.length <= 600 && !isPlaceholderText(t);

/** Visible text of `node`, stopping at `before` when given. */
function textOf(node, before = null) {
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(n) {
      if (n.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      if (n.matches('script, style, svg, button, select, textarea, [aria-hidden="true"]')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let text = "";
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (before && !(n.compareDocumentPosition(before) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
    if (n.nodeType === Node.TEXT_NODE) text += n.data;
    else if (JD_BLOCK_TAGS.has(n.tagName) || n.tagName === "BR") text += "\n";
  }
  return cleanLabel(text);
}

/** The question a control answers, or "" when the page doesn't say. */
function getFieldLabel(el) {
  // Workday's dropdown buttons carry their current value as their accessible
  // name, so the wrapper's label has to come first.
  const entry = el.closest("[data-automation-id^='formField'], [data-field-path]");
  const entryLabel = entry?.querySelector("[data-automation-id='formLabel'], [class*='question-title'], legend, label");
  if (entryLabel && !entryLabel.contains(el) && !isSomeoneElses(entryLabel, [el])) {
    const text = textOf(entryLabel);
    if (usableLabel(text)) return text;
  }

  const byIds = (attr) => cleanLabel((el.getAttribute(attr) || "").split(/\s+/).map((id) => id && document.getElementById(id)).filter(Boolean).map((n) => textOf(n)).join(" "));
  const labelled = byIds("aria-labelledby");
  if (usableLabel(labelled)) return labelled;

  const control = selectControl(el);
  for (const label of [...(el.labels || []), ...(control?.parentElement?.id ? document.querySelectorAll(`label[for="${escapeCssAttr(control.parentElement.id)}"]`) : [])]) {
    const text = label.contains(el) ? textOf(label, el) || textOf(label) : textOf(label);
    if (usableLabel(text)) return text;
  }

  const aria = cleanLabel(el.getAttribute("aria-label"));
  if (usableLabel(aria)) return aria;

  const nearby = precedingLabel(el, [el]);
  if (nearby) return nearby;

  const placeholder = cleanLabel(el.getAttribute("placeholder"));
  if (usableLabel(placeholder) && !/@|\d{3}|^https?:|^e\.?g\b|^(?:type|start|enter) /i.test(placeholder)) return placeholder;
  return AUTOCOMPLETE_LABELS[(el.getAttribute("autocomplete") || "").split(" ").pop()] || "";
}

const AUTOCOMPLETE_LABELS = {
  name: "Full name", "given-name": "First name", "family-name": "Last name", email: "Email", tel: "Phone",
  "address-level2": "City", "address-level1": "State", "country-name": "Country", country: "Country", organization: "Current company",
};

function getGroupLabel(members, optionTexts) {
  const first = members[0];
  const wrapper = first.closest(CHOICE_WRAPPER_SEL);
  if (wrapper && members.every((m) => wrapper.contains(m))) {
    const ids = wrapper.getAttribute("aria-labelledby")?.split(/\s+/) || [];
    const heading = [...ids.map((id) => document.getElementById(id)), wrapper.querySelector(":scope > legend, [data-automation-id='formLabel'], [class*='question-title']")].find(Boolean);
    const text = !heading ? cleanLabel(wrapper.getAttribute("aria-label")) : isSomeoneElses(heading, members) ? "" : textOf(heading);
    if (usableLabel(text) && !optionTexts.includes(text)) return text;
  }
  return precedingLabel(first, members);
}

/**
 * The nearest label above a control, climbing outwards. Stops at the first
 * level where another control sits in between: that label is someone else's.
 */
function precedingLabel(el, members) {
  const follows = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  let node = el.parentElement;
  for (let depth = 0; depth < 8 && node && node !== document.body && node.tagName !== "FORM"; depth++, node = node.parentElement) {
    const controls = Array.from(node.querySelectorAll(CONTROL_SEL)).filter((c) => !members.includes(c) && !members.some((m) => m.contains(c) || c.contains(m)) && follows(c, el) && isAskable(c));
    const last = controls.at(-1);
    const labels = Array.from(node.querySelectorAll(LABEL_SEL)).filter(
      (c) => follows(c, el) && !c.contains(el) && (!last || (follows(last, c) && !c.contains(last))) &&
        !members.some((m) => c.htmlFor && m.id === c.htmlFor && isChoiceInput(m)) && usableLabel(textOf(c)) && !isSomeoneElses(c, members),
    );
    const pick = labels.find((c) => !/^H\d$/.test(c.tagName)) || labels.at(-1);
    if (pick) return textOf(pick);

    const sibling = siblingText(el, node);
    if (sibling) return sibling;
    if (last) return "";
  }
  return "";
}

const isSomeoneElses = (label, members) => {
  const target = label.tagName === "LABEL" ? label.control : null;
  return Boolean(target && !members.includes(target) && isAskable(target));
};

/** Plain text directly before the control, for forms with no label markup. */
function siblingText(el, within) {
  let node = el;
  while (node.parentElement && node.parentElement !== within) node = node.parentElement;
  const before = node.previousElementSibling;
  if (!before || before.querySelector(CONTROL_SEL) || before.matches(CONTROL_SEL)) return "";
  const text = textOf(before);
  return usableLabel(text) && text.length <= 300 ? text : "";
}

/** The text beside one radio button or checkbox. */
function getChoiceOptionLabel(input) {
  for (const label of input.labels || []) {
    const text = textOf(label);
    if (text) return text;
  }
  const aria = input.getAttribute("aria-label")?.trim();
  if (aria) return aria;
  const labelledBy = document.getElementById(input.getAttribute("aria-labelledby") || "");
  if (labelledBy) return textOf(labelledBy);
  if (input.tagName !== "INPUT" && input.innerText?.trim()) return input.innerText.trim();
  for (let sib = input.nextElementSibling; sib && !sib.matches(CHOICE_SEL); sib = sib.nextElementSibling) {
    const text = sib.innerText?.trim();
    if (text && text.length < 200) return text;
  }
  const parent = input.parentElement;
  if (parent && parent.querySelectorAll(CHOICE_SEL).length <= 1) {
    const text = textOf(parent);
    if (text && text.length < 200) return text;
  }
  return NOISE_VALUES.has((input.value || "").toLowerCase()) ? "" : input.value || "";
}

// Dropdown and typeahead prompts ("Select...", "Start typing"), never questions.
const PLACEHOLDER_RE =
  /^(?:-+|—|start typing|begin typing|type to search|type here|type a|search|please select|please choose|select|choose|loading|enter your|pick one)(?:\b|$)/;

function isPlaceholderText(text) {
  const t = (text || "").trim().toLowerCase().replace(/[.…*\s]+$/g, "").trim();
  if (!t) return true;
  return t.length < 25 && PLACEHOLDER_RE.test(t) && !/^select all|\?$/.test(t);
}

function detectSite() {
  const host = location.hostname || "";
  if (
    /(^|\.)ashbyhq\.com$/i.test(host) ||
    document.querySelector('[class*="ashby"], [class*="_ashby"]')
  ) {
    return "ashby";
  }
  if (
    /(^|\.)greenhouse\.io$/i.test(host) ||
    document.querySelector('#application_questions, #application_form, [class*="application--questions"], .select__control')
  ) {
    return "greenhouse";
  }
  if (
    /(^|\.)lever\.co$/i.test(host) ||
    document.querySelector('.posting-form, .application-form')
  ) {
    return "lever";
  }
  if (
    /(^|\.)myworkdayjobs\.com$/i.test(host) ||
    /(^|\.)workday\.com$/i.test(host) ||
    document.querySelector('[data-automation-id="jobApplicationForm"], [data-automation-id^="formField"]')
  ) {
    return "workday";
  }
  if (
    /(^|\.)workable\.com$/i.test(host) ||
    document.querySelector('form[action*="workable"]')
  ) {
    return "workable";
  }
  if (
    /(^|\.)smartrecruiters\.com$/i.test(host) ||
    document.querySelector('[data-test="job-application-form"]')
  ) {
    return "smartrecruiters";
  }
  if (
    /(^|\.)icims\.com$/i.test(host) ||
    document.querySelector('form[id*="icims"]')
  ) {
    return "icims";
  }
  if (/(^|\.)bamboohr\.com$/i.test(host)) return "bamboohr";
  if (/(^|\.)rippling\.com$/i.test(host)) return "rippling";

  return "other";
}

// ─── Selector generation ─────────────────────────────────────────────────────

function escapeCssAttr(str) {
  if (str == null) return "";
  return String(str).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function safeAttrSelector(attr, val) {
  if (!val) return "";
  return `[${attr}="${escapeCssAttr(val)}"]`;
}

/** Does this selector resolve to exactly the element it was built for? */
function selectorResolvesTo(sel, el) {
  if (!sel) return false;
  try {
    return document.querySelector(sel) === el;
  } catch {
    return false;
  }
}

/**
 * Build a selector that reaches `el` from a unique wrapper selector, using the
 * element's own distinguishing attributes. Returns "" when `el` can't be
 * singled out — a selector that stops at the wrapper is worse than none, since
 * filling a wrapper writes into whichever control happens to come first inside.
 */
function scopedSelector(baseSel, el) {
  const tag = el.tagName.toLowerCase();
  const attrs = ["name", "type", "placeholder", "aria-label", "data-testid"];
  for (const attr of attrs) {
    const val = el.getAttribute?.(attr);
    if (!val) continue;
    const sel = `${baseSel} ${tag}${safeAttrSelector(attr, val)}`;
    if (selectorResolvesTo(sel, el)) return sel;
  }
  const plain = `${baseSel} ${tag}`;
  return selectorResolvesTo(plain, el) ? plain : "";
}

function getUniqueSelector(el) {
  if (!el) return "";
  // ID is most reliable
  if (el.id) {
    const sel = safeAttrSelector("id", el.id);
    if (document.querySelectorAll(sel).length === 1) return sel;
  }

  // Ashby data-field-path / data-field-entry-id. These live on the *wrapper*
  // div, not on the control, so only use them bare when the element itself
  // carries one — otherwise descend from the wrapper to this control.
  for (const attr of ["data-field-path", "data-field-entry-id"]) {
    const own = el.getAttribute?.(attr);
    if (own) {
      const sel = safeAttrSelector(attr, own);
      if (selectorResolvesTo(sel, el)) return sel;
    }
    const holder = el.closest?.(`[${attr}]`);
    const val = holder && holder !== el ? holder.getAttribute(attr) : null;
    if (val) {
      const base = safeAttrSelector(attr, val);
      if (document.querySelectorAll(base).length === 1) {
        const scoped = scopedSelector(base, el);
        if (scoped) return scoped;
      }
    }
  }

  // name attribute
  const name = el.getAttribute("name");
  if (name) {
    const sel = `${el.tagName.toLowerCase()}${safeAttrSelector("name", name)}`;
    if (document.querySelectorAll(sel).length === 1) return sel;
  }

  // data-automation-id (Workday) / data-testid / data-qa
  const automation = el.getAttribute("data-automation-id");
  if (automation) {
    const sel = safeAttrSelector("data-automation-id", automation);
    if (selectorResolvesTo(sel, el)) return sel;
  }

  const testId = el.getAttribute("data-testid") || el.getAttribute("data-qa");
  if (testId) {
    const sel = safeAttrSelector(el.hasAttribute("data-testid") ? "data-testid" : "data-qa", testId);
    if (selectorResolvesTo(sel, el)) return sel;
  }

  // Build hierarchical parent-child CSS selector path
  const path = [];
  let curr = el;

  while (curr && curr !== document.body && curr !== document.documentElement) {
    const tag = curr.tagName.toLowerCase();

    if (curr.id) {
      path.unshift(safeAttrSelector("id", curr.id));
      break;
    }

    const nameAttr = curr.getAttribute("name");
    if (nameAttr && (tag === "input" || tag === "select" || tag === "textarea")) {
      path.unshift(`${tag}${safeAttrSelector("name", nameAttr)}`);
      break;
    }

    let selector = tag;
    const meaningfulClasses = Array.from(curr.classList || [])
      .filter((c) => c.length > 2 && !/^\d/.test(c) && !/^css-/.test(c) && !/^_[a-zA-Z0-9]+_[a-zA-Z0-9]+_\d+$/.test(c))
      .slice(0, 2);

    if (meaningfulClasses.length) {
      selector += meaningfulClasses.map((c) => `.${CSS.escape(c)}`).join("");
    }

    // Compute 1-based nth-of-type index relative to parent element
    if (curr.parentElement) {
      const siblings = Array.from(curr.parentElement.children).filter(
        (child) => child.tagName === curr.tagName
      );
      if (siblings.length > 1) {
        const index = siblings.indexOf(curr) + 1;
        selector += `:nth-of-type(${index})`;
      }
    }

    path.unshift(selector);
    curr = curr.parentElement;
  }

  const fullSel = path.join(" > ");
  if (fullSel && document.querySelectorAll(fullSel).length === 1) {
    return fullSel;
  }
  return fullSel || el.tagName.toLowerCase();
}

/**
 * Visible file inputs that likely accept a résumé/CV (for auto-attach).
 */
function extractResumeFileInputs() {
  const inputs = document.querySelectorAll('input[type="file"]');
  const out = [];

  for (const input of inputs) {
    if (!isUploadVisible(input)) continue;

    const label = (getFieldLabel(input) || "").trim();
    const name = (input.getAttribute("name") || "").toLowerCase();
    const id = (input.id || "").toLowerCase();
    const accept = (input.accept || "").toLowerCase();
    const aria = (input.getAttribute("aria-label") || "").toLowerCase();
    const hay = `${label} ${name} ${id} ${aria}`.toLowerCase();

    // Workday-style inputs carry no name or label; the section around them
    // ("Resume/CV · Upload a file") says what they're for.
    const around = uploadContext(input);
    const resumeWord = /resume|résumé|resumé|curriculum|vitae|\bcv\b/.test(hay) ||
      (/resume|résumé|resumé|curriculum vitae|\bcv\b/.test(around) && !/cover letter|transcript|portfolio|writing sample/.test(around));
    const attachCue = /upload|attach|file|document/.test(hay);
    const acceptDoc = !accept || /\.pdf|pdf|doc|docx|word|rtf/.test(accept);

    if (!acceptDoc) continue;
    if (!resumeWord && /cover|transcript|portfolio|writing sample|letter/.test(hay)) continue;
    if (!resumeWord && !(attachCue && /pdf|doc/.test(accept))) continue;

    const selector = getUniqueSelector(input);
    out.push({
      selector,
      label: label.slice(0, 200) || "(resume upload)",
      accept: input.accept || "",
      certain: resumeWord,
      // Already holds a file, or Tailr attached one: autofill won't attach twice.
      attached: Boolean(input.files?.length) || input.dataset.tailrAttached === "1",
    });
  }

  return out.sort((a, b) => b.certain - a.certain);
}

/** Visible file inputs for a cover letter (Greenhouse, Ashby and Lever all have one). */
function extractCoverLetterFileInputs() {
  const out = [];
  for (const input of document.querySelectorAll('input[type="file"]')) {
    if (!isUploadVisible(input)) continue;
    const label = (getFieldLabel(input) || "").trim();
    const hay = `${label} ${input.name || ""} ${input.id || ""} ${input.getAttribute("aria-label") || ""}`.toLowerCase();
    const named = /cover[\s_-]*letter|coverletter/.test(hay);
    const around = uploadContext(input);
    if (!named && !(/cover letter/.test(around) && !/resume|résumé|\bcv\b/.test(hay + " " + around))) continue;
    out.push({
      selector: getUniqueSelector(input),
      label: label.slice(0, 200) || "Cover letter",
      attached: Boolean(input.files?.length) || input.dataset.tailrAttached === "1",
    });
  }
  return out;
}

/**
 * Text of the widest section around an upload that is still only about it
 * (under 400 characters), lower-cased: reaches the "Resume/CV" heading above a
 * bare "Upload a file" drop zone without taking in the whole form.
 */
function uploadContext(input) {
  let context = "";
  for (let node = input.parentElement, i = 0; node && i < 6; node = node.parentElement, i++) {
    const text = (node.textContent || "").replace(/\s+/g, " ").trim();
    if (text.length > 400) break;
    context = text;
  }
  return context.toLowerCase();
}

/** Boards hide the real file input and show a button or drop zone instead. */
function isUploadVisible(input) {
  for (let node = input, i = 0; node && i < 4; node = node.parentElement, i++) if (isVisible(node)) return true;
  return false;
}

/**
 * Programmatically set a PDF file on a file input (ATS upload fields).
 */
function attachResumePdf(selector, base64Pdf, filename) {
  if (!selector || !base64Pdf) {
    return { ok: false, error: "Missing selector or file data." };
  }

  let input = null;
  try {
    input = document.querySelector(selector);
  } catch {
    return { ok: false, error: "Invalid selector." };
  }

  if (!input || input.tagName !== "INPUT" || input.type !== "file") {
    return { ok: false, error: "No file input found for that selector." };
  }
  if (!isUploadVisible(input)) {
    return { ok: false, error: "That file input is not visible." };
  }

  let bytes;
  try {
    const bin = atob(base64Pdf);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } catch {
    return { ok: false, error: "Invalid PDF data." };
  }

  const name = (filename && String(filename).trim()) || "Resume.pdf";
  const file = new File([bytes], name, { type: "application/pdf" });
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dataset.tailrAttached = "1";

  input.focus();
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));

  return { ok: true }; // the board may clear the input once it has taken the file
}

// ─── Matching an answer to an option ─────────────────────────────────────────

const US_STATES = Object.fromEntries(
  ("AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,DC District of Columbia,FL Florida,GA Georgia,HI Hawaii,ID Idaho,IL Illinois,IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming")
    .split(",").map((s) => [s.slice(0, 2), s.slice(3)]),
);
const SAME_ANSWER = [
  [/\b(?:united states of america|u s a|usa|u s|us)\b/g, "united states"],
  [/\bb s(?: c)?\b|\bbsc?\b/g, "bachelor of science"], [/\bb a\b|\bba\b/g, "bachelor of arts"],
  [/\bm s(?: c)?\b|\bmsc?\b/g, "master of science"], [/\bph d\b|\bphd\b/g, "doctor of philosophy"],
  [/\b(bachelor|master|doctor)s\b/g, "$1"],
  [/^(?:man|male)$/, "male"], [/^(?:woman|female)$/, "female"],
];
const GENERIC_OPTION_WORDS = new Set(["of", "in", "the", "and", "or", "to", "for", "at", "university", "college", "school", "institute", "degree", "state", "city", "other"]);
const DECLINE_RE = /prefer not|declin|(?:don t|do not) (?:wish|want)|not (?:to )?disclose|rather not|choose not|opt out|not (?:to )?(?:say|answer|identify|specified)|wish not/;
const NEGATIVE_RE = /\b(?:no|not|never|without|don t|none|non)\b/;

function normalizeOption(text) {
  let s = String(text || "").trim()
    .replace(/^([A-Z]{2})$/, (m, code) => US_STATES[code] || m)
    .replace(/,\s*([A-Z]{2})\b/g, (m, code) => (US_STATES[code] ? `, ${US_STATES[code]}` : m))
    .toLowerCase().replace(/[^a-z0-9+#]+/g, " ").trim();
  for (const [re, same] of SAME_ANSWER) s = s.replace(re, same);
  return s;
}

/**
 * How well an option expresses the stored answer: 0 (no) to 100 (identical).
 * Works on whole words, so "Female" never matches "male" and "Eastern
 * University" never matches "Northeastern University".
 */
function optionScore(optionText, answer) {
  const o = normalizeOption(optionText), a = normalizeOption(answer);
  if (!o || !a) return 0;
  if (o === a) return 100;

  const optionDeclines = DECLINE_RE.test(o), answerDeclines = DECLINE_RE.test(a);
  if (optionDeclines || answerDeclines) return optionDeclines && answerDeclines ? 85 : 0;
  if (a === "yes") return /^yes\b/.test(o) ? 90 : 0;
  if (a === "no") return /^no\b/.test(o) ? 90 : /^(?:i (?:am|have|do) not|i don t|not) (?!applicable|sure)/.test(o) ? 60 : 0;
  if (NEGATIVE_RE.test(o) !== NEGATIVE_RE.test(a)) return 0;

  const starts = (long, short) => long.startsWith(`${short} `);
  const within = (long, short) => ` ${long} `.includes(` ${short} `);
  if (starts(o, a)) return 80;
  if (starts(a, o)) return GENERIC_OPTION_WORDS.has(o) ? 0 : 70;
  if (within(o, a) || (within(a, o) && !GENERIC_OPTION_WORDS.has(o))) return 60;

  const words = (s) => new Set(s.split(" ").filter((w) => w.length > 1 && !GENERIC_OPTION_WORDS.has(w)));
  const O = words(o), A = words(a);
  const shared = [...A].filter((w) => O.has(w)).length;
  if (shared < 2 || shared / Math.min(O.size, A.size) < 0.66) return 0;
  return 50 + Math.round((shared / Math.max(O.size, A.size)) * 9);
}

/** The one option that expresses `answer`; null when none does or it's a toss-up. */
function pickOption(options, answer) {
  const ranked = options
    .map((option) => ({ option, score: optionScore(option.text, answer), length: option.text.length }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.length - b.length);
  if (!ranked.length) return null;
  const [best, next] = ranked;
  if (next && next.score === best.score && best.score < 70 && normalizeOption(next.option.text) !== normalizeOption(best.option.text)) return null;
  return { ...best.option, score: best.score };
}

/**
 * "East Asian, South Asian" for a pick-several question. Answers picked in the
 * sidebar come one per line, because an option can contain commas itself.
 */
function splitMultiAnswer(text) {
  const s = String(text || "");
  return s.split(s.includes("\n") ? /\n/ : /\s*[;|,]\s*/).map((s) => s.trim()).filter(Boolean);
}

// ─── Autofill ────────────────────────────────────────────────────────────────

const FIELD_TIMEOUT_MS = 12_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const skip = (reason) => ({ ok: false, reason });
const quote = (t) => `"${t.length > 40 ? `${t.slice(0, 40)}…` : t}"`;

async function waitFor(fn, timeoutMs, stepMs = 60) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = fn();
    if (value) return value;
    if (Date.now() >= deadline) return null;
    await sleep(stepMs);
  }
}

/**
 * answers: Array<{ selector, label, text }>
 * @returns {{ filled: number, skipped: number, filledSelectors: string[], reasons: Record<string, string> }}
 */
/**
 * Bumped when the sidebar gives up waiting (CANCEL_FILL): a fill that started
 * before stops at its next field instead of typing into the page unseen.
 */
let fillRun = 0;

async function autofill(answers) {
  const run = fillRun;
  const filledSelectors = [];
  const reasons = {};
  for (const answer of answers) {
    if (run !== fillRun) break;
    if (!answer.text?.trim()) continue;
    const result = await Promise.race([
      fillAnswer(answer).catch((e) => {
        console.warn("[Tailr] Autofill failed for", answer.label, e);
        return skip("This field didn't accept the answer");
      }),
      sleep(FIELD_TIMEOUT_MS).then(() => skip("This field took too long to respond")),
    ]);
    if (result.ok) filledSelectors.push(answer.selector);
    else reasons[answer.selector] = result.reason;
  }
  return { filled: filledSelectors.length, skipped: answers.length - filledSelectors.length, filledSelectors, reasons };
}

async function fillAnswer({ selector, label, text }) {
  const question = findQuestion(selector, label);
  if (!question) return skip("This question is no longer on the page");
  const answer = text.trim();
  if (question.kind === "text") return fillText(question, answer);
  if (question.kind === "select") return fillSelect(question, answer);
  if (question.kind === "dropdown") return fillDropdown(question, answer);
  return fillChoice(question, answer);
}

/**
 * Look the question up again at fill time, because earlier answers can re-render
 * the form. Both the control and its label have to agree; a control that now
 * sits under a different question is never filled.
 */
function findQuestion(selector, label) {
  const questions = collectQuestions();
  const wanted = normalizeLabelText(label);
  const sameLabel = (q) => !wanted || normalizeLabelText(q.label.slice(0, 400)) === wanted;
  let el = null;
  try { el = document.querySelector(selector); } catch { /* stale selector */ }
  const exact = el && questions.find((q) => q.el === el || q.options.some((o) => o.el === el));
  if (exact) return sameLabel(exact) ? exact : null;
  const matches = wanted ? questions.filter(sameLabel) : [];
  return matches.length === 1 ? matches[0] : null;
}

// ── Text ──

async function fillText({ el, label }, answer) {
  if (isEditable(el)) {
    el.focus();
    document.execCommand("selectAll", false, null);
    document.execCommand("insertText", false, answer);
    return el.innerText.trim() ? { ok: true } : skip("This field didn't accept the answer");
  }

  const value = valueForInput(el, answer, label);
  if (value == null) return skip(`${quote(answer)} isn't valid for this field`);
  const { maxChars: limit, maxWords } = getFieldLimit(el, label);
  // Cutting an answer mid-thought is worse than leaving it to the user.
  if (limit && value.length > limit) return skip(`Your saved answer is ${value.length} characters; this field allows ${limit}`);
  const wordCount = String(value).split(/\s+/).filter(Boolean).length;
  if (maxWords && wordCount > maxWords) return skip(`Your saved answer is ${wordCount} words; this question allows ${maxWords}`);

  setNativeValue(el, value);
  const suggestion = await pickSuggestion(el, value, label);
  if (suggestion === false) return skip(`No suggestion matches ${quote(value)}`);
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.dispatchEvent(new FocusEvent("blur"));
  el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  await sleep(30); // a framework that rejects the value resets it on the next tick
  return el.value.trim() ? { ok: true } : skip("This field didn't accept the answer");
}

/** The answer in the form this input accepts, or null when it can't be. */
function valueForInput(el, answer, label = "") {
  const type = (el.type || "").toLowerCase();
  if (isPhoneInput(el, label) && hasSeparateCountryCode(el)) return phoneForNumberBox(el, answer);
  if (type === "email") return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(answer) ? answer : null;
  if (type === "url") {
    if (/^https?:\/\//i.test(answer)) return answer;
    return /^[\w-]+(?:\.[\w-]+)+(?:\/\S*)?$/.test(answer) ? `https://${answer}` : null;
  }
  if (type === "number") {
    const n = answer.replace(/[$,\s]/g, "").match(/^\d+(?:\.\d+)?/)?.[0];
    return n ?? null;
  }
  if (type === "date" || type === "month") {
    const iso = answer.match(/\b(\d{4})-(\d{2})(?:-(\d{2}))?\b/);
    const parts = iso ? { year: iso[1], month: Number(iso[2]), day: iso[3] } : parseDateParts(answer);
    if (!parts?.year || !parts.month) return null;
    const month = `${parts.year}-${String(parts.month).padStart(2, "0")}`;
    if (type === "month") return month;
    return parts.day ? `${month}-${parts.day}` : null; // never invent a day
  }
  return answer;
}

// ─── Phone numbers ───────────────────────────────────────────────────────────

const PHONE_LABEL = /\b(?:phone|mobile|telephone|cell)\b/i;
const COUNTRY_CODE_CONTROL = /country[\s_-]*(?:phone[\s_-]*)?code|dial(?:ing)?[\s_-]*code|phone[\s_-]*code/i;

function isPhoneInput(el, label) {
  if ((el.type || "").toLowerCase() === "tel" || /^tel(?:-national)?$/i.test(el.autocomplete || "")) return true;
  if (/phone/i.test(el.getAttribute("data-automation-id") || "")) return true;
  return PHONE_LABEL.test(label || "") && !COUNTRY_CODE_CONTROL.test(label || "");
}

/**
 * The number box has its own country-code picker beside it (Workday's
 * "Country Phone Code", intl-tel-input's flag menu), so a "+1" typed into the
 * box makes it invalid.
 */
function hasSeparateCountryCode(el) {
  if (el.closest(".iti, .intl-tel-input, .react-tel-input")) return true;
  let node = el.parentElement;
  for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
    // Stay inside this number's own group: stop at the form, or where other
    // phone boxes or many other fields share the container.
    if (node.matches("form, body")) break;
    const controls = node.querySelectorAll("input:not([type=hidden]), select, textarea, [role=combobox]");
    const otherPhone = Array.from(controls).some((c) => c !== el && ((c.type || "").toLowerCase() === "tel" || /phone-number/i.test(c.getAttribute("data-automation-id") || "")));
    if (otherPhone || controls.length > 6) break;
    for (const c of node.querySelectorAll("[data-automation-id], [aria-label], [name], [id], label")) {
      if (c === el || c.contains(el)) continue;
      const text = [c.getAttribute("data-automation-id"), c.getAttribute("aria-label"), c.getAttribute("name"), c.id, c.tagName === "LABEL" ? c.textContent : ""].join(" ");
      if (COUNTRY_CODE_CONTROL.test(text)) return true;
    }
  }
  return false;
}

/**
 * "(+1) 555-010-1234" → "555-010-1234" for a box whose country code is picked
 * separately. Workday accepts digits only there.
 */
function phoneForNumberBox(el, phone) {
  const raw = phone.trim();
  const nanp = raw.match(/^\+1(\d{10})$/);
  const coded = raw.match(/^\(?\+\s*\d{1,3}\)?(?:\)|[\s.-])[\s.-]*(.+)$/) || raw.match(/^\(\+\s*\d{1,3}\)(.+)$/);
  const national = (nanp?.[1] || coded?.[1] || raw).trim();
  return /phone/i.test(el.getAttribute("data-automation-id") || "") ? national.replace(/\D/g, "") : national;
}

function setNativeValue(el, value) {
  el.focus();
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
  el.dispatchEvent(new InputEvent("input", { bubbles: true, data: value, inputType: "insertText" }));
}

/**
 * Plain-looking location boxes often require one of their own suggestions.
 * @returns {Promise<boolean|null>} null when the field offers no suggestions
 */
async function pickSuggestion(el, value, label) {
  if (!/\b(?:location|city|address)\b/i.test(`${label} ${el.name} ${el.className}`)) return null;
  const list = el.parentElement?.querySelector('[class*="dropdown"], [class*="suggest"], [class*="autocomplete"], [class*="results"]');
  if (!list) return null;
  const leaves = () => Array.from(list.querySelectorAll("*")).filter((n) => !n.children.length && isVisible(n) && n.textContent.trim()).map((n) => ({ el: n, text: n.textContent.trim() }));
  let choice = null;
  // Ask again with just the city when the first lookup is slow or finds nothing.
  for (const query of new Set([value, value.split(",")[0].trim()])) {
    if (el.value !== query) setNativeValue(el, query);
    for (const type of ["keydown", "keyup"]) el.dispatchEvent(new KeyboardEvent(type, { bubbles: true, key: query.slice(-1) }));
    choice = await waitFor(() => pickOption(leaves(), value), 3500, 120);
    if (choice) break;
  }
  if (!choice) {
    setNativeValue(el, "");
    return false;
  }
  press(choice.el);
  await sleep(120);
  return true;
}

// ── Native select, radios, checkboxes, yes/no buttons ──

function fillSelect({ el, options }, answer) {
  const choice = pickOption(options, answer) || options.map((o) => ({ ...o, score: o.el.value.toLowerCase() === answer.toLowerCase() ? 100 : 0 })).find((o) => o.score);
  if (!choice) return skip(`No option matches ${quote(answer)}`);
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, choice.el.value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return el.value === choice.el.value ? { ok: true } : skip("This field didn't accept the answer");
}

async function fillChoice({ kind, options }, answer) {
  if (kind === "checkbox") {
    // Tick a lone box only for an explicit stored yes; never infer agreement.
    const box = options[0].el;
    const a = normalizeOption(answer);
    const yes = /^(?:yes|true|agree|i agree|checked|i consent)$/.test(a) || (options[0].text && a === normalizeOption(options[0].text));
    const no = /^(?:no|false|disagree|unchecked)$/.test(a);
    if (!yes && !no) return skip(`${quote(answer)} doesn't say whether to tick this`);
    if (isChosen(box) !== Boolean(yes)) await chooseOption(box);
    return isChosen(box) === Boolean(yes) ? { ok: true } : skip("This field didn't accept the answer");
  }

  // Only split when the whole answer isn't itself an option: some contain commas.
  const whole = pickOption(options, answer);
  const several = kind === "multi" && (answer.includes("\n") || !whole || whole.score < 80);
  const wanted = several ? splitMultiAnswer(answer) : [answer];
  const picks = wanted.map((w) => pickOption(options, w)).filter(Boolean);
  if (!picks.length) return skip(`No option matches ${quote(answer)}`);
  for (const pick of picks) if (!isChosen(pick.el)) await chooseOption(pick.el);
  return { ok: true };
}

/** Click the visible stand-in, then make sure the real input followed. */
async function chooseOption(el) {
  const target = el.tagName === "INPUT" && !isVisible(el) ? el.labels?.[0] || el : el;
  const before = isChosen(el);
  safeClick(target);
  await sleep(40);
  if (el.tagName === "INPUT" && el.checked === before) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "checked").set.call(el, !before);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
}

/** Press and click the way a pointer does; many widgets open on mousedown. */
function press(el) {
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
    const Ctor = type.startsWith("pointer") && typeof PointerEvent === "function" ? PointerEvent : MouseEvent;
    el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, button: 0 }));
  }
  el.click();
}

const observedSubmitForms = new WeakSet();

/**
 * Attach a one-time, passive, OBSERVE-ONLY submit listener to each form that
 * was just autofilled. `{ once: true, passive: true }` means this can never
 * block or alter the user's real submission — passive makes preventDefault()
 * a no-op even if ever called, and it isn't — matching safeClick()'s existing
 * "autofill must never submit" invariant, just extended to "and must never
 * interfere with whatever submission the user does themselves afterward."
 *
 * Known limitation: several SPA ATSs (Workday, Ashby, newer Greenhouse)
 * intercept their submit button with a JS click handler and post via
 * fetch/XHR directly, so the wrapping <form> never fires a native `submit`
 * event. Those sites still get the "autofill ran" log entry (sent separately,
 * from the AUTOFILL message handler) without a submit-detected note.
 * The tracker leaves the status unchanged until the user confirms submission.
 */
function observeFormSubmit(forms) {
  for (const form of forms) {
    if (observedSubmitForms.has(form)) continue;
    observedSubmitForms.add(form);
    form.addEventListener(
      "submit",
      () => {
        observedSubmitForms.delete(form);
        try {
          const meta = extractJobMeta();
          chrome.runtime
            .sendMessage({
              type: "LOG_APPLICATION_SUBMITTED",
              payload: {
                url: location.href,
                jobKey: getJobKey(),
                title: document.title,
                site: detectSite(),
                company: meta.company,
                role: meta.role,
                jd: (cachedScrape?.jd || "").slice(0, 8000),
              },
            })
            .then((result) => {
              // Submit detection never changes status; the user confirms Applied in the tracker.
              if (result?.applicationId) {
                showTailrToast("✓ Submit noted in Tailr — confirm in the tracker to mark Applied");
              }
            })
            .catch(() => {});
        } catch {
          // Extension context invalidated mid-navigation — nothing to recover.
        }
      },
      { once: true, passive: true },
    );
  }
}

/** Small on-page toast, same injected-style-block convention as the rest of this file. */
function showTailrToast(text, ms = 5000) {
  try {
    if (!document.getElementById("resume-optimizer-toast-style")) {
      const style = document.createElement("style");
      style.id = "resume-optimizer-toast-style";
      style.textContent = `
        .ro-tailr-toast {
          position: fixed !important;
          bottom: 20px !important;
          right: 20px !important;
          z-index: 2147483647 !important;
          background: #18181b !important;
          color: #fafafa !important;
          padding: 10px 16px !important;
          border-radius: 8px !important;
          font: 13px/1.4 -apple-system, system-ui, sans-serif !important;
          box-shadow: 0 4px 16px rgba(0,0,0,0.25) !important;
        }
      `;
      document.documentElement.appendChild(style);
    }
    const toast = document.createElement("div");
    toast.className = "ro-tailr-toast";
    toast.textContent = text;
    document.documentElement.appendChild(toast);
    setTimeout(() => toast.remove(), ms);
  } catch {
    // Best-effort UI only.
  }
}

/**
 * Press a control without ever submitting the form: a <button> with no `type`
 * defaults to submit.
 */
function safeClick(el) {
  const button = el.closest?.("button") || el;
  const implicitSubmit = button.tagName === "BUTTON" && !button.hasAttribute("type") && !!button.form;
  if (implicitSubmit) button.setAttribute("type", "button");
  try {
    press(el);
  } finally {
    if (implicitSubmit) button.removeAttribute("type");
  }
}

// ── Custom dropdowns ──

const OPTION_SEL = [
  '[role="option"]', '[role="listbox"] li', '[class*="select__option"]', '.dropdown-item:not([disabled])',
  '[class*="autocomplete-option"]', '[class*="combobox-option"]', '[class*="select-option"]', '[class*="typeahead"] li',
  '[data-automation-id="promptOption"]',
].join(", ");

/** Options showing now, limited to this control's own list when it names one. */
function openOptions(input, ignore) {
  const ids = [input.getAttribute("aria-controls"), input.getAttribute("aria-owns")].filter(Boolean).join(" ").split(/\s+/);
  const lists = ids.map((id) => id && document.getElementById(id)).filter(Boolean);
  const own = lists.flatMap((l) => Array.from(l.querySelectorAll(OPTION_SEL)));
  const found = own.length ? own : Array.from(document.querySelectorAll(OPTION_SEL)).filter((o) => !ignore.has(o));
  return found
    .filter((o) => isVisible(o) && o.getAttribute("aria-disabled") !== "true" && !o.querySelector('[role="option"]'))
    .map((o) => ({ el: o, text: (o.innerText || o.textContent || "").trim() }))
    .filter((o) => o.text && !/^no (?:options|results|matches)\b|^loading/i.test(o.text));
}

/** How to open, read and close one custom dropdown. */
function dropdownParts(el) {
  const control = selectControl(el);
  const input = el.tagName === "INPUT" ? el : el.querySelector("input:not([type=hidden])");
  const trigger = control || el;
  const ignore = new Set(Array.from(document.querySelectorAll(OPTION_SEL)).filter(isVisible));
  const options = () => openOptions(input || el, ignore);
  const isMulti = Boolean(control?.querySelector('[class*="is-multi"]'));

  const open = async () => {
    (input || el).focus();
    if (options().length) return;
    safeClick(trigger);
    if (await waitFor(() => options().length, 350)) return;
    (input || el).dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "ArrowDown", code: "ArrowDown", keyCode: 40 }));
    await waitFor(() => options().length, 350);
  };

  const close = async () => {
    const target = input || el;
    target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape", code: "Escape", keyCode: 27 }));
    target.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    target.blur();
    if (await waitFor(() => !options().length, 300)) return;
    safeClick(trigger); // a menu that only its own button closes
  };

  return { input, trigger, options, isMulti, open, close };
}

// Two dropdowns open at once would read each other's options.
let pageWork = Promise.resolve();
function oneAtATime(job) {
  const run = pageWork.then(job);
  pageWork = run.catch(() => {});
  return run;
}

/**
 * The choices a custom dropdown offers. They aren't on the page until it opens,
 * so open it, read the list and put everything back as it was.
 * @returns {Promise<{options: string[], multi: boolean}>} no options when the
 * list only appears as you type
 */
async function readOptions({ selector, label }) {
  const question = findQuestion(selector, label);
  if (!question) throw new Error("This question is no longer on the page.");
  if (question.kind !== "dropdown") return { options: question.options.map((o) => o.text).filter(Boolean), multi: question.kind === "multi" };

  const { options, isMulti, open, close } = dropdownParts(question.el);
  const { scrollX, scrollY } = window;
  const seen = new Set();
  let multi = isMulti;
  try {
    await open();
    await waitFor(() => options().length, 1200); // some lists load when opened
    for (let idle = 0; idle < 2 && seen.size < MAX_OPTIONS; ) {
      const now = options();
      const before = seen.size;
      for (const o of now) seen.add(o.text);
      idle = seen.size > before ? 0 : idle + 1;
      multi ||= now[0]?.el.closest('[role="listbox"]')?.getAttribute("aria-multiselectable") === "true";
      // Long lists only render the rows in view.
      const list = now.length ? scrollParent(now[0].el) : null;
      if (list) list.scrollTop += list.clientHeight;
      await sleep(80);
    }
  } finally {
    await close();
    window.scrollTo(scrollX, scrollY);
  }
  return { options: [...seen].slice(0, MAX_OPTIONS), multi };
}

function scrollParent(el) {
  for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
  }
  return null;
}

async function fillDropdown({ el }, answer) {
  const { input, trigger, options, isMulti, open } = dropdownParts(el);
  trigger.scrollIntoView({ block: "center" });

  const choose = async (wanted) => {
    await open();
    let choice = pickOption(options(), wanted);
    if (!choice && input && !input.readOnly) {
      // Long or remote lists only render what you search for.
      for (const query of new Set([wanted, wanted.split(/[,(]/)[0].trim()])) {
        setNativeValue(input, query);
        choice = await waitFor(() => pickOption(options(), wanted), 1800, 100);
        if (choice) break;
      }
    }
    if (!choice) return false;
    safeClick(choice.el);
    await sleep(120);
    return true;
  };

  let wanted = [answer];
  if (isMulti) {
    await open();
    // Only split when the whole answer isn't itself an option.
    if (answer.includes("\n") || !(pickOption(options(), answer)?.score >= 80)) wanted = splitMultiAnswer(answer);
  }
  let chosen = 0;
  for (const w of wanted) if (await choose(w)) chosen++;

  if (!chosen && input) setNativeValue(input, ""); // don't leave search text behind
  (input || el).dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  (input || el).blur();
  if (!chosen) return skip(`No option matches ${quote(answer)}`);
  return (await waitFor(() => currentAnswer({ el, kind: "dropdown", options: [] }), 600)) ? { ok: true } : skip("This field didn't accept the answer");
}

// ─── Inline AI generate button for essay fields ──────────────────────────────

const RO_BTN_CLASS = "ro-ai-gen-btn";
let roEssayButtons = []; // { btn, el }
let roScrollListenerAdded = false;

const SPARKLE_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <path d="M12 3l1.5 4.5L18 9l-4.5 1.5L12 15l-1.5-4.5L6 9l4.5-1.5L12 3z"/>
  <path d="M5 17l.75 2.25L8 20l-2.25.75L5 23l-.75-2.25L2 20l2.25-.75L5 17z"/>
  <path d="M19 3l.5 1.5L21 5l-1.5.5L19 7l-.5-1.5L17 5l1.5-.5L19 3z"/>
</svg>`;

const SPINNER_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
  <path d="M12 2a10 10 0 0 1 10 10" style="animation:ro-spin 0.7s linear infinite;transform-origin:center"/>
</svg>`;

/*
 * The generate menu lives in a shadow root: job sites style every textarea and
 * button (line-height, letter-spacing, display), and those rules used to reach
 * this menu, squashing the instructions box and keeping hidden items visible.
 */
const RO_MENU_CSS = `
    :host { all: initial !important; }
    .ro-ai-menu [hidden] { display: none !important; }
    .ro-ai-menu {
      position: fixed !important;
      z-index: 2147483646 !important;
      width: 280px !important;
      background: #ffffff !important;
      color: #18181b !important;
      border: 1px solid #e4e4e7 !important;
      border-radius: 10px !important;
      box-shadow: 0 8px 28px rgba(0,0,0,0.20) !important;
      padding: 6px !important;
      font: 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif !important;
      box-sizing: border-box !important;
    }
    .ro-ai-menu * { box-sizing: border-box !important; }
    .ro-ai-menu-item {
      display: flex !important;
      align-items: center !important;
      gap: 8px !important;
      width: 100% !important;
      text-align: left !important;
      padding: 8px 10px !important;
      border: none !important;
      background: transparent !important;
      color: #18181b !important;
      border-radius: 7px !important;
      cursor: pointer !important;
      font: inherit !important;
      font-weight: 500 !important;
    }
    .ro-ai-menu-item:hover { background: #f4f4f5 !important; }
    .ro-ai-menu-item svg { width: 15px !important; height: 15px !important; color: #52525b !important; flex: 0 0 auto !important; }
    .ro-ai-menu-item-sub { display: block !important; font-size: 11px !important; font-weight: 400 !important; color: #71717a !important; margin-top: 1px !important; }
    .ro-ai-menu-custom { padding: 6px !important; }
    .ro-ai-menu-custom textarea {
      width: 100% !important;
      min-height: 64px !important;
      resize: vertical !important;
      padding: 7px 9px !important;
      border: 1px solid #e4e4e7 !important;
      border-radius: 7px !important;
      font: inherit !important;
      color: #18181b !important;
      background: #ffffff !important;
      outline: none !important;
    }
    .ro-ai-menu-custom textarea:focus { border-color: #71717a !important; }
    .ro-ai-menu-custom .ro-ai-menu-row { display: flex !important; gap: 6px !important; margin-top: 6px !important; }
    .ro-ai-menu-submit {
      flex: 1 !important;
      padding: 7px 10px !important;
      border: none !important;
      border-radius: 7px !important;
      background: #18181b !important;
      color: #fafafa !important;
      font: inherit !important;
      font-weight: 600 !important;
      cursor: pointer !important;
    }
    .ro-ai-menu-submit:disabled { opacity: 0.6 !important; cursor: wait !important; }
    .ro-ai-menu-back {
      padding: 7px 10px !important;
      border: 1px solid #e4e4e7 !important;
      border-radius: 7px !important;
      background: #ffffff !important;
      color: #71717a !important;
      font: inherit !important;
      cursor: pointer !important;
    }
    @media (prefers-color-scheme: dark) {
      .ro-ai-menu { background: #18181b !important; color: #fafafa !important; border-color: #3f3f46 !important; }
      .ro-ai-menu-item { color: #fafafa !important; }
      .ro-ai-menu-item:hover { background: #27272a !important; }
      .ro-ai-menu-item svg { color: #a1a1aa !important; }
      .ro-ai-menu-submit { background: #fafafa !important; color: #18181b !important; }
      .ro-ai-menu-custom textarea { background: #27272a !important; color: #fafafa !important; border-color: #3f3f46 !important; }
      .ro-ai-menu-back { background: #27272a !important; color: #d4d4d8 !important; border-color: #3f3f46 !important; }
    }
`;

function injectEssayButtonStyles() {
  if (document.getElementById("ro-ai-btn-styles")) return;
  const s = document.createElement("style");
  s.id = "ro-ai-btn-styles";
  s.textContent = `
    .${RO_BTN_CLASS} {
      position: fixed !important;
      z-index: 2147483645 !important;
      width: 28px !important;
      height: 28px !important;
      border-radius: 8px !important;
      background: linear-gradient(180deg, #3f3f46 0%, #18181b 100%) !important;
      color: #fafafa !important;
      border: 1px solid rgba(255,255,255,0.10) !important;
      cursor: pointer !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      padding: 0 !important;
      margin: 0 !important;
      box-shadow: 0 1px 2px rgba(0,0,0,0.30), 0 4px 12px rgba(9,9,11,0.18), inset 0 1px 0 rgba(255,255,255,0.08) !important;
      opacity: 0.9 !important;
      transition: opacity 0.15s, transform 0.12s, box-shadow 0.15s !important;
      pointer-events: auto !important;
      line-height: 1 !important;
    }
    .${RO_BTN_CLASS}:hover { opacity: 1 !important; transform: translateY(-1px) !important; box-shadow: 0 2px 4px rgba(0,0,0,0.30), 0 8px 18px rgba(9,9,11,0.24), inset 0 1px 0 rgba(255,255,255,0.10) !important; }
    .${RO_BTN_CLASS}:focus-visible { outline: 2px solid #a1a1aa !important; outline-offset: 2px !important; }
    .${RO_BTN_CLASS}:disabled { cursor: wait !important; opacity: 1 !important; transform: none !important; }
    .${RO_BTN_CLASS} svg { width: 14px !important; height: 14px !important; pointer-events: none !important; }
    @keyframes ro-spin { to { transform: rotate(360deg); } }
    .${RO_BTN_CLASS}:disabled svg { animation: ro-spin 0.75s linear infinite !important; }

    .ro-ai-loading {
      position: fixed !important;
      z-index: 2147483646 !important;
      display: flex !important;
      align-items: center !important;
      gap: 6px !important;
      padding: 5px 10px !important;
      background: #18181b !important;
      color: #fafafa !important;
      border: 1px solid rgba(255,255,255,0.10) !important;
      border-radius: 999px !important;
      font: 600 11px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif !important;
      box-shadow: 0 4px 14px rgba(9,9,11,0.25) !important;
      pointer-events: none !important;
      white-space: nowrap !important;
    }
    .ro-ai-loading svg { width: 13px !important; height: 13px !important; animation: ro-spin 0.75s linear infinite !important; }

  `;
  document.documentElement.appendChild(s);
}

function removeEssayButtons() {
  closeFieldMenu();
  for (const { btn } of roEssayButtons) btn.remove();
  roEssayButtons = [];
}

/** Words that make a question open-ended: it wants a few sentences, not a fact. */
const ESSAY_CUE = /\b(describe|explain|tell us|tell me|walk us through|share|elaborate|why\b|how (?:did|do|would|have|will)|what (?:is|was|are|were) (?:the|your|a|an|one)|what (?:excites|interests|motivates|draws|attracted)|a time (?:when|you)|example of|most (?:meaningful|challenging|impactful|proud)|sentences?|paragraphs?|in a few words|briefly)\b/i;
/** Labels of short, factual fields that may still contain an essay cue word. */
const FACT_FIELD = /\b(name|e-?mail|phone|address|city|state|zip|postal|country|linkedin|github|portfolio|website|url|salary|compensation|pay|start date|notice period|years of experience|how did you hear|referr|pronoun|gpa|graduation|degree|school|university|title|company|employer)\b/i;

/** A single-line text box that asks an open-ended question ("Describe… 3–5 sentences"). */
function isEssayInput(el, label) {
  if (el.tagName !== "INPUT") return false;
  const type = (el.getAttribute("type") || "text").toLowerCase();
  if (type !== "text" && type !== "search") return false;
  const text = String(label || "").replace(/\s+/g, " ").trim();
  if (text.length < 25) return false;
  // "What is your LinkedIn URL?" is a fact; a long question that mentions a title is not.
  if (text.length < 70 && FACT_FIELD.test(text)) return false;
  return ESSAY_CUE.test(text) || isOpenQuestion(text);
}

/** Questions answered with a number, a date, a place or a yes/no. */
const SHORT_ANSWER_OPENER = /^(?:how (?:many|much|long|soon|old)|when|where|which|who|whom|are|is|do|does|did|will|would|have|has|had|can|could|should|may)\b/i;

/**
 * "What startup experience do you have?" and "What experience do you have
 * with Claude Code?": a what/how question that isn't asking for a fact.
 */
function isOpenQuestion(text) {
  const question = text.split(/(?<=\?)\s/)[0].trim();
  if (!question.endsWith("?") || question.length < 25 || SHORT_ANSWER_OPENER.test(question)) return false;
  return /^(?:what|how|why|in what way|tell|describe|share)\b/i.test(question) || /\bexperience\b/i.test(question);
}

function isEssayField(el, label = "") {
  return (
    el.tagName === "TEXTAREA" ||
    el.getAttribute("contenteditable") === "true" ||
    el.getAttribute("contenteditable") === "" ||
    isEssayInput(el, label)
  );
}

/** Our own floating UI, which must not count as covering a field. */
const isOurs = (node) => Boolean(node?.closest?.(`.${RO_BTN_CLASS}, .ro-ai-menu-host, .ro-ai-loading, #resume-optimizer-overlay`));

/**
 * Pins the button to the field's bottom-right corner, or hides it when that
 * corner can't be seen: off-screen, hidden by a step change, scrolled under a
 * sticky header/footer, or clipped by a scrolling panel (Workday does all four).
 */
function positionEssayButton(btn, el) {
  const hide = () => btn.style.setProperty("display", "none", "important");
  if (!el.isConnected || !isVisible(el)) return hide();
  const rect = el.getBoundingClientRect();
  if (rect.width < 30 || rect.height < 20) return hide();
  // Bottom-right corner of a tall box; vertically centred in a single-line one.
  const top = Math.round(rect.height >= 56 ? rect.bottom - 32 : rect.top + (rect.height - 26) / 2);
  const left = Math.round(rect.right - (rect.height >= 56 ? 32 : 30));
  // The button's centre must land on the field itself.
  const x = left + 13, y = top + 13;
  if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return hide();
  const hit = document.elementsFromPoint(x, y).find((node) => !isOurs(node));
  if (!hit || (hit !== el && !el.contains(hit))) return hide();
  btn.style.setProperty("display", "flex", "important");
  btn.style.setProperty("top", `${top}px`, "important");
  btn.style.setProperty("left", `${left}px`, "important");
}

function injectEssayButtons(fields) {
  // Don't tear down/rebuild buttons while the generate menu is open — the
  // page's mutation-driven re-scrape would otherwise close it mid-interaction.
  if (roOpenMenu) return;
  removeEssayButtons();
  injectEssayButtonStyles();

  for (const field of fields) {
    let el;
    try { el = document.querySelector(field.selector); } catch { continue; }
    if (!el || !isEssayField(el, field.label) || !isVisible(el)) continue;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = RO_BTN_CLASS;
    btn.title = "Generate AI answer";
    btn.setAttribute("aria-label", "Generate AI answer");
    btn.innerHTML = SPARKLE_SVG;
    btn.title = "Generate AI answer";
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      openFieldMenu(field, el, btn);
    });

    document.documentElement.appendChild(btn);
    positionEssayButton(btn, el);
    roEssayButtons.push({ btn, el });
  }
  // An essay field means an AI answer is likely soon: load the model now.
  if (roEssayButtons.length) {
    try { if (chrome?.runtime?.id) chrome.runtime.sendMessage({ type: "WARM_AI_MODEL" }, () => void chrome.runtime.lastError); } catch { /* extension reloading */ }
  }

  // One shared scroll/resize listener to keep buttons aligned
  if (!roScrollListenerAdded) {
    roScrollListenerAdded = true;
    const reposition = () => {
      for (let i = roEssayButtons.length - 1; i >= 0; i--) {
        const { btn, el } = roEssayButtons[i];
        if (!document.contains(el)) {
          btn.remove();
          roEssayButtons.splice(i, 1);
        } else {
          positionEssayButton(btn, el);
        }
      }
    };
    window.addEventListener("scroll", reposition, { passive: true, capture: true });
    window.addEventListener("resize", reposition, { passive: true });
    // Single-page forms move and hide fields without scrolling or resizing.
    setInterval(() => { if (roEssayButtons.length) reposition(); }, 400);
  }
}

// ── AI generate menu (Generate / Generate with instructions) ──

let roOpenMenu = null;     // the shadow host on the page
let roOpenMenuBtn = null;
let roMenuKeeper = null;    // puts the menu back if the page removes it

/** The menu panel inside the open menu's shadow root. */
const menuPanel = () => roOpenMenu?.shadowRoot?.querySelector(".ro-ai-menu");

function repositionOpenMenu() {
  if (roOpenMenu && roOpenMenuBtn) positionMenu(menuPanel(), roOpenMenuBtn);
}

function closeFieldMenu() {
  if (roOpenMenu) {
    roMenuKeeper?.disconnect();
    roMenuKeeper = null;
    roOpenMenu.remove();
    roOpenMenu = null;
    roOpenMenuBtn = null;
    document.removeEventListener("mousedown", onMenuOutsideClick, true);
    document.removeEventListener("keydown", onMenuEscape, true);
    window.removeEventListener("scroll", repositionOpenMenu, true);
    window.removeEventListener("resize", repositionOpenMenu);
  }
}

function onMenuOutsideClick(e) {
  // Ignore clicks on a sparkle button — its own handler toggles the menu.
  if (e.target.closest?.(`.${RO_BTN_CLASS}`)) return;
  // Clicks inside a shadow root reach the page as clicks on its host.
  if (roOpenMenu && !e.composedPath().includes(roOpenMenu)) closeFieldMenu();
}

function onMenuEscape(e) {
  if (e.key === "Escape" && roOpenMenu) closeFieldMenu();
}

function positionMenu(menu, btn) {
  if (!menu) return;
  const r = btn.getBoundingClientRect();
  // The page hid or replaced the field: keep the menu where it is.
  if (!btn.isConnected || (r.width === 0 && r.height === 0)) return;
  const w = 280, gap = 6;
  let left = r.right - w;
  if (left < 8) left = 8;
  let top = r.bottom + gap;
  // Flip above if it would overflow the viewport bottom
  if (top + menu.offsetHeight > window.innerHeight - 8) {
    top = Math.max(8, r.top - menu.offsetHeight - gap);
  }
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
}

function openFieldMenu(field, el, btn) {
  if (roOpenMenu) { closeFieldMenu(); return; }

  const host = document.createElement("div");
  host.className = "ro-ai-menu-host";
  const root = host.attachShadow({ mode: "open" });
  const sparkle = SPARKLE_SVG;
  root.innerHTML = `<style>${RO_MENU_CSS}</style>
    <div class="ro-ai-menu" role="menu">
      <button type="button" class="ro-ai-menu-item" data-act="generate">
        ${sparkle}
        <span>Generate
          <span class="ro-ai-menu-item-sub">From your profile + this job</span>
        </span>
      </button>
      <button type="button" class="ro-ai-menu-item" data-act="custom">
        ${sparkle}
        <span>Generate with instructions
          <span class="ro-ai-menu-item-sub">Tell it which experience / angle to use</span>
        </span>
      </button>
      <div class="ro-ai-menu-custom" hidden>
        <textarea placeholder="e.g. Focus on my Backend Engineer role and how I cut API latency."></textarea>
        <div class="ro-ai-menu-row">
          <button type="button" class="ro-ai-menu-back" data-act="back">Back</button>
          <button type="button" class="ro-ai-menu-submit" data-act="submit">Generate</button>
        </div>
      </div>
    </div>`;

  // Typing here is not typing into the page: its shortcuts and form logic
  // (which can close popups or re-render on keys and focus changes) never see it.
  for (const type of ["keydown", "keyup", "keypress", "input", "beforeinput", "paste", "focusin", "focusout", "wheel"]) {
    host.addEventListener(type, (e) => {
      e.stopPropagation();
    });
  }

  document.documentElement.appendChild(host);
  roOpenMenu = host;
  roOpenMenuBtn = btn;
  const menu = menuPanel();
  positionMenu(menu, btn);
  document.addEventListener("mousedown", onMenuOutsideClick, true);
  document.addEventListener("keydown", onMenuEscape, true);
  window.addEventListener("scroll", repositionOpenMenu, true);
  window.addEventListener("resize", repositionOpenMenu);
  // Some sites drop elements they didn't render; put the menu (and what was typed) back.
  roMenuKeeper = new MutationObserver(() => {
    if (roOpenMenu === host && !host.isConnected) document.documentElement.appendChild(host);
  });
  roMenuKeeper.observe(document.documentElement, { childList: true });

  const customArea = root.querySelector(".ro-ai-menu-custom");
  const items = root.querySelectorAll(".ro-ai-menu-item");
  const textarea = customArea.querySelector("textarea");
  const submit = () => {
    const instructions = textarea.value.trim();
    closeFieldMenu();
    runFieldGenerate(field, el, btn, instructions);
  };
  // Ctrl/Cmd+Enter generates.
  textarea.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); }
  });

  root.addEventListener("click", (e) => {
    const act = e.target.closest?.("[data-act]")?.dataset.act;
    if (!act) return;
    if (act === "generate") {
      closeFieldMenu();
      runFieldGenerate(field, el, btn, "");
    } else if (act === "custom") {
      items.forEach((i) => (i.hidden = true));
      customArea.hidden = false;
      positionMenu(menu, btn);
      textarea.focus();
    } else if (act === "back") {
      customArea.hidden = true;
      items.forEach((i) => (i.hidden = false));
      positionMenu(menu, btn);
    } else if (act === "submit") {
      submit();
    }
  });
}

/**
 * Detect a character/word limit for a field from: the maxlength attribute, a
 * nearby "X / 500" or "500 characters" counter, or a limit stated in the question.
 */
function getFieldLimit(el, questionLabel) {
  let maxChars = 0;
  let maxWords = 0;

  // 1. maxlength attribute (most reliable)
  const ml = parseInt(el.getAttribute("maxlength") ?? "", 10);
  if (Number.isFinite(ml) && ml > 0) maxChars = ml;

  // 2. Nearby counter / helper text (climb a few ancestors)
  let counterText = "";
  let node = el.parentElement;
  for (let i = 0; i < 3 && node; i++, node = node.parentElement) {
    counterText += " " + (node.innerText || "");
  }
  const fromCounter =
    counterText.match(/(?:max(?:imum)?|limit(?:ed)?(?:\s*to)?)\s*(?:of\s*)?(\d{2,5})\s*(?:characters?|chars?)/i)?.[1] ||
    counterText.match(/(\d{2,5})\s*(?:characters?|chars?)\s*(?:max|maximum|limit|allowed|remaining|left)/i)?.[1] ||
    (/(?:character|char)/i.test(counterText) ? counterText.match(/\/\s*(\d{2,5})\b/)?.[1] : null);
  if (fromCounter) {
    const n = parseInt(fromCounter, 10);
    if (n > 0 && (!maxChars || n < maxChars)) maxChars = n;
  }

  // 3. Limit stated in the question text itself
  const q = questionLabel || "";
  // "150-300 words" is at most 300; "minimum 100 words" is no maximum.
  const qWords = q.match(/(?<!(?:min(?:imum)?|at least|no fewer than)\s*(?:of\s*)?)\b(\d{2,5})\s*words?\b/i)?.[1];
  if (qWords) maxWords = parseInt(qWords, 10);
  const qChars = q.match(/(\d{2,5})\s*characters?\b/i)?.[1];
  if (qChars) {
    const n = parseInt(qChars, 10);
    if (n > 0 && (!maxChars || n < maxChars)) maxChars = n;
  }

  return { maxChars: maxChars || 0, maxWords: maxWords || 0 };
}

/** Trim text to a hard char limit at a sentence/word boundary as a safety net. */
function enforceCharLimit(text, maxChars) {
  if (!maxChars || text.length <= maxChars) return text;
  let t = text.slice(0, maxChars);
  const lastStop = Math.max(t.lastIndexOf(". "), t.lastIndexOf("! "), t.lastIndexOf("? "));
  if (lastStop > maxChars * 0.6) {
    t = t.slice(0, lastStop + 1);
  } else {
    const lastSpace = t.lastIndexOf(" ");
    if (lastSpace > maxChars * 0.5) t = t.slice(0, lastSpace);
  }
  return t.trim();
}

/** Floating "Generating…" pill anchored to a field; returns a remover. */
function showFieldLoadingPill(el) {
  injectEssayButtonStyles();
  const pill = document.createElement("div");
  pill.className = "ro-ai-loading";
  pill.innerHTML = `${SPINNER_SVG}<span>Generating…</span>`;
  document.documentElement.appendChild(pill);

  const place = () => {
    const r = el.getBoundingClientRect();
    pill.style.top = `${Math.round(r.top + 8)}px`;
    pill.style.left = `${Math.round(Math.max(8, r.right - pill.offsetWidth - 8))}px`;
  };
  place();
  const onMove = () => place();
  window.addEventListener("scroll", onMove, true);
  window.addEventListener("resize", onMove);

  return () => {
    pill.remove();
    window.removeEventListener("scroll", onMove, true);
    window.removeEventListener("resize", onMove);
  };
}

/**
 * The whole question a long-answer field asks: its label plus the description
 * boards put under it ("Why are you interested? What is your experience
 * with…?"), which is often where most of the question is.
 */
function fieldQuestionText(el, label) {
  const own = el.isContentEditable ? (el.innerText || "").trim() : "";
  const strip = (t) => {
    let out = String(t || "");
    if (own) out = out.replace(own, " ");
    return out
      .replace(/\b\d+\s*\/\s*\d+\b|\b\d+\s+(?:characters?|words?)\s+(?:remaining|left|max(?:imum)?)\b/gi, " ")
      .replace(/\s*[*✱]\s*$/gm, "")
      .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
  };
  const described = (el.getAttribute("aria-describedby") || "").split(/\s+/)
    .map((id) => id && document.getElementById(id)).filter(Boolean).map((n) => textOf(n)).join("\n");

  let around = "";
  for (let node = el.parentElement, i = 0; node && i < 6 && node !== document.body && node.tagName !== "FORM"; node = node.parentElement, i++) {
    const others = Array.from(node.querySelectorAll(CONTROL_SEL)).filter((c) => c !== el && !c.contains(el) && !el.contains(c) && isAskable(c));
    if (others.length) break;
    const text = strip(textOf(node));
    if (text.length > 1500) break;
    around = text;
  }

  const lines = [];
  const seen = (t) => lines.some((l) => l.toLowerCase().includes(t.toLowerCase()));
  for (const chunk of [label, described, around]) {
    for (const line of strip(chunk).split("\n").map((l) => l.trim()).filter((l) => l.length > 2)) {
      if (!seen(line)) lines.push(line);
    }
  }
  return lines.join("\n").slice(0, 1200);
}

/** Answers already written in this form's other long fields, so a new answer can tell a different story. */
function otherLongAnswers(el) {
  const fields = Array.from(document.querySelectorAll('textarea, input[type="text"], input:not([type]), [contenteditable="true"], [contenteditable=""]'));
  return fields
    .filter((f) => f !== el && !f.contains(el) && !el.contains(f))
    .map((f) => (f.isContentEditable ? f.innerText : f.value || "").trim())
    .filter((t) => t.length >= 80)
    .slice(0, 4)
    .map((t) => t.slice(0, 800));
}

async function runFieldGenerate(field, el, btn, customInstructions) {
  if (btn.disabled) return;
  btn.disabled = true;
  const prevHtml = btn.innerHTML;
  btn.innerHTML = SPINNER_SVG;
  const removeLoading = showFieldLoadingPill(el);

  const limit = getFieldLimit(el, field.label);
  const current = (el.isContentEditable ? el.innerText : el.value || "").trim();
  if (limit.maxChars || limit.maxWords) {
    console.log(`[RO] field limit:`, limit);
  }

  try {
    const response = await new Promise((resolve) => {
      try {
        if (!chrome?.runtime?.id) { resolve({ error: "Extension reloaded — refresh the page." }); return; }
        chrome.runtime.sendMessage(
          {
            type: "GENERATE_FIELD_ANSWER",
            payload: {
              question: fieldQuestionText(el, field.label),
              jd: cachedScrape?.jd || "",
              // What the applicant typed themselves is a draft to keep; our own last answer isn't.
              draftAnswer: current && current !== el.dataset.tailrAnswer ? current.slice(0, 2000) : "",
              otherAnswers: otherLongAnswers(el),
              customInstructions: customInstructions || "",
              maxChars: limit.maxChars,
              maxWords: limit.maxWords,
            },
          },
          (res) => {
            if (chrome.runtime.lastError) resolve({ error: chrome.runtime.lastError.message });
            else resolve(res);
          }
        );
      } catch (e) {
        resolve({ error: String(e?.message || e) });
      }
    });

    if (response?.error) {
      showFieldBtnTooltip(btn, response.error, true);
      return;
    }

    let answer = (response?.optimizedAnswer || "").trim();
    if (!answer) { showFieldBtnTooltip(btn, "No answer returned.", true); return; }

    // A one-line box drops line breaks, which would glue paragraphs together.
    if (el.tagName === "INPUT") answer = answer.replace(/\s*\n+\s*/g, " ");
    // Safety net: hard-trim to the form's char limit if the model overshot.
    if (limit.maxChars) answer = enforceCharLimit(answer, limit.maxChars);

    // Inject the answer into the field (same logic as autofill)
    if (el.getAttribute("contenteditable") === "true" || el.getAttribute("contenteditable") === "") {
      el.focus();
      document.execCommand("selectAll", false, null);
      document.execCommand("insertText", false, answer);
      el.dispatchEvent(new InputEvent("input", { bubbles: true }));
    } else {
      const proto = el.tagName === "INPUT" ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(el, answer); else el.value = answer;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
    el.dataset.tailrAnswer = answer;
    const within = limit.maxChars ? ` (${answer.length}/${limit.maxChars})` : "";
    showFieldBtnTooltip(btn, `Done ✓${within}`, false);
  } catch (e) {
    showFieldBtnTooltip(btn, "Failed.", true);
    console.warn("[Tailr] Field AI generate failed:", e);
  } finally {
    removeLoading();
    btn.innerHTML = prevHtml;
    btn.disabled = false;
  }
}

/** Show a brief tooltip above the button then auto-hide after 2s. */
function showFieldBtnTooltip(btn, msg, isError) {
  const tip = document.createElement("div");
  tip.style.cssText = `
    position: fixed !important;
    z-index: 2147483646 !important;
    background: ${isError ? "#dc2626" : "#16a34a"} !important;
    color: #fff !important;
    font: 600 11px/1.4 system-ui, sans-serif !important;
    padding: 4px 8px !important;
    border-radius: 5px !important;
    white-space: nowrap !important;
    pointer-events: none !important;
    box-shadow: 0 2px 6px rgba(0,0,0,0.25) !important;
  `;
  tip.textContent = msg;
  document.documentElement.appendChild(tip);

  const rect = btn.getBoundingClientRect();
  tip.style.left = `${Math.round(rect.left + rect.width / 2 - tip.offsetWidth / 2)}px`;
  tip.style.top = `${Math.round(rect.top - tip.offsetHeight - 6)}px`;
  setTimeout(() => tip.remove(), 2000);
}

// ─── Work Experience auto-fill (Workday + generic) ───────────────────────────

const MONTHS = [
  "january","february","march","april","may","june",
  "july","august","september","october","november","december",
];

/** Parse a free-text date like "Jan 2025" / "2023-05" / "May 2027" → {month:1-12, year}. */
function parseDateParts(str) {
  const s = (str || "").trim().toLowerCase();
  if (!s) return null;
  if (/^(?:present|current|now|ongoing)\b/.test(s)) return { present: true };

  let year = null;
  const yearMatch = s.match(/\b(19|20)\d{2}\b/);
  if (yearMatch) year = yearMatch[0];

  let month = null;
  for (let i = 0; i < MONTHS.length; i++) {
    if (s.includes(MONTHS[i]) || s.includes(MONTHS[i].slice(0, 3))) { month = i + 1; break; }
  }
  // "2025-05" (how the profile's month pickers store dates).
  const iso = s.match(/\b(?:19|20)\d{2}[-/](0?[1-9]|1[0-2])\b/);
  if (month == null && iso) month = parseInt(iso[1], 10);
  if (month == null) {
    const mNum = s.match(/\b(0?[1-9]|1[0-2])\b[\/\-]/);
    if (mNum) month = parseInt(mNum[1], 10);
  }
  if (!year && month == null) return null;
  return { month, year };
}

function fireInput(el, value) {
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, value); else el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

// Labels of a work-experience entry's fields.
const WE_TITLE = /\b(?:job title|title|position|role)\b/i;
const WE_COMPANY = /\b(?:company|employer|organi[sz]ation|business name)\b/i;
const WE_START = /\b(?:start|from|began|begin)\b/i;
const WE_END = /\b(?:end|to|until|finish|through)\b/i;
const WE_DATEISH = /\b(?:date|year|month|start|end|from|to|until)\b/i;

/** A field's label, or its placeholder when the label says nothing. */
function weLabel(el) {
  return [getFieldLabel(el), el.getAttribute("placeholder"), el.getAttribute("name"), el.id].filter(Boolean).join(" ");
}
/** Text inputs, textareas and selects in a container, visible to the user. */
function weFields(root) {
  return [...root.querySelectorAll("input, textarea, select")]
    .filter((el) => isVisible(el) && !/^(?:checkbox|radio|file|hidden|submit|button)$/i.test(el.type || ""));
}

/** Find an input/textarea inside a panel by automation-id list, then by label text. */
function findFieldInPanel(panel, automationIds, labelKeywords) {
  for (const id of automationIds) {
    const byAuto = panel.querySelector(
      `[data-automation-id="${id}"], [data-automation-id="${id}"] input, [data-automation-id="${id}"] textarea`
    );
    if (byAuto) {
      if (byAuto.tagName === "INPUT" || byAuto.tagName === "TEXTAREA") return byAuto;
      const inner = byAuto.querySelector("input, textarea");
      if (inner) return inner;
    }
  }
  // Fallback: the label (or placeholder) names the field. Dates never count:
  // "Start date" must not be taken for a title.
  for (const el of weFields(panel)) {
    if (el.tagName === "SELECT") continue;
    const label = weLabel(el).toLowerCase();
    if (/\b(?:date|year|month)\b/.test(label)) continue;
    if (labelKeywords.some((kw) => new RegExp(`\\b${kw}\\b`).test(label))) return el;
  }
  return null;
}

/**
 * Type text into a field one key at a time, the way a person does. Workday's
 * month/year boxes are spinbuttons that only react to key presses and put back
 * any value set directly, so a plain value write leaves them blank.
 */
function typeKeys(el, text) {
  el.focus();
  try { el.select?.(); } catch { /* not selectable */ }
  for (const ch of text) {
    const code = /\d/.test(ch) ? `Digit${ch}` : ch === "/" ? "Slash" : `Key${ch.toUpperCase()}`;
    const init = { key: ch, code, keyCode: ch.charCodeAt(0), which: ch.charCodeAt(0), bubbles: true, cancelable: true, composed: true };
    const down = el.dispatchEvent(new KeyboardEvent("keydown", init));
    const press = down && el.dispatchEvent(new KeyboardEvent("keypress", init));
    // A widget that handles the key itself cancels it; otherwise insert the character.
    if (down && press && "value" in el) {
      let inserted = false;
      try { inserted = document.execCommand("insertText", false, ch); } catch { /* not editable */ }
      if (!inserted) fireInput(el, (el.value || "") + ch);
    }
    el.dispatchEvent(new KeyboardEvent("keyup", init));
  }
}

/** What a date box shows: its value, its spinbutton value, or the display beside it. */
function dateBoxText(el) {
  // Its own display ("dateSectionYear-display" for the year), not the month's beside it.
  const part = (el.getAttribute("data-automation-id") || "").match(/^dateSection(\w+)-input$/)?.[1];
  const display = part ? el.parentElement?.querySelector(`[data-automation-id="dateSection${part}-display"]`) : null;
  return [el.value, el.getAttribute("aria-valuenow"), el.getAttribute("aria-valuetext"), display?.textContent]
    .map((t) => String(t || "").trim()).find((t) => /\d/.test(t)) || "";
}

/** Month and year boxes of a Workday date (each a spinbutton, or a display to click first). */
function workdayDateBoxes(wrapper) {
  const pick = (part) => {
    const input = wrapper.querySelector(`input[data-automation-id="dateSection${part}-input"], [role="spinbutton"][aria-label*="${part}" i], input[aria-label*="${part}" i]`);
    if (input) return input;
    const display = wrapper.querySelector(`[data-automation-id="dateSection${part}-display"]`);
    if (!display) return null;
    safeClick(display); // Workday swaps the display for its input on click
    return wrapper.querySelector(`input[data-automation-id="dateSection${part}-input"]`) || display;
  };
  return { month: pick("Month"), year: pick("Year") };
}

/**
 * The wrapper of a Workday-style start or end date in a panel: by automation id
 * ("formField-startDate"), else the date group whose label says From/Start or
 * To/End, else the first (start) or second (end) date group.
 */
function findWorkdayDate(panel, which) {
  const ids = which === "start" ? ["formField-startDate", "startDate"] : ["formField-endDate", "endDate"];
  for (const id of ids) {
    const el = panel.querySelector(`[data-automation-id="${id}"]`);
    if (el) return el;
  }
  const boxes = [...panel.querySelectorAll('[data-automation-id="dateSectionMonth-input"], [data-automation-id="dateSectionMonth-display"], [data-automation-id="dateSectionYear-input"]')];
  const groups = [];
  for (const box of boxes) {
    let group = box.parentElement;
    // Up to the field that holds this date's label ("From", "Start date").
    for (let i = 0; i < 6 && group && group !== panel; i++, group = group.parentElement) {
      if (group.matches('[data-automation-id^="formField"], fieldset') || group.querySelector("label, legend")) break;
    }
    if (group && !groups.includes(group)) groups.push(group);
  }
  const side = which === "start" ? WE_START : WE_END;
  const named = groups.find((g) => side.test((g.querySelector("label, legend")?.textContent || g.getAttribute("aria-label") || "").trim()));
  return named || groups[which === "start" ? 0 : 1] || null;
}

/** Fill a Workday-style date (separate month/year spinbuttons, shown as MM/YYYY). */
function fillDateField(panel, which, parts) {
  if (!parts || parts.present) return false;
  const wrapper = findWorkdayDate(panel, which);
  if (!wrapper) return false;
  const { month, year } = workdayDateBoxes(wrapper);
  if (!month && !year) {
    // One text box asking for MM/YYYY.
    const box = wrapper.querySelector('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])');
    if (!box || !parts.year) return false;
    if (!box.value.trim()) {
      const mm = parts.month != null ? `${String(parts.month).padStart(2, "0")}/` : "";
      typeKeys(box, `${mm}${parts.year}`);
      box.dispatchEvent(new Event("blur", { bubbles: true }));
    }
    return true;
  }
  // Type month then year in one go, the way a person does, and only leave the
  // field at the end: Workday checks the date when focus leaves it, and a check
  // between the two parts leaves "Invalid Date: 06/" behind.
  const mm = parts.month != null ? String(parts.month).padStart(2, "0") : "";
  const yyyy = parts.year ? String(parts.year) : "";
  const typeInto = (box, text) => {
    if (!box || !text || dateBoxText(box)) return null; // never overwrite
    if (box.tagName !== "INPUT" && box.getAttribute("role") !== "spinbutton") return null;
    typeKeys(box, text);
    if (box.tagName === "INPUT" && !dateBoxText(box)) fireInput(box, text);
    return box;
  };
  const last = [typeInto(month, mm), typeInto(year, yyyy)].filter(Boolean).pop();
  if (last) last.blur();
  return true;
}

/** Pick the <select> option for a month or year. */
function selectDatePart(select, kind, parts) {
  const month = parts.month, year = String(parts.year || "");
  const wanted = (o) => {
    const t = `${o.textContent} ${o.value}`.trim().toLowerCase();
    if (kind === "year") return year && new RegExp(`\\b${year}\\b`).test(t);
    if (month == null) return false;
    const name = MONTHS[month - 1];
    return t.includes(name) || new RegExp(`^${name.slice(0, 3)}\\b`).test(t) || new RegExp(`^0?${month}$`).test(o.value.trim()) || new RegExp(`^0?${month}$`).test(o.textContent.trim());
  };
  const option = [...select.options].find((o) => o.value && wanted(o));
  if (!option) return false;
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, option.value);
  select.dispatchEvent(new Event("input", { bubbles: true }));
  select.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

/**
 * Fill a start or end date however the form asks for it: separate month and
 * year boxes or dropdowns ("Start year"), <input type="month|date">, or one
 * text box ("Start date", written MM/YYYY unless its placeholder says otherwise).
 */
function fillGenericDate(panel, which, parts) {
  if (!parts || parts.present || (!parts.year && parts.month == null)) return false;
  const side = which === "start" ? WE_START : WE_END;
  const other = which === "start" ? WE_END : WE_START;
  const fields = weFields(panel).filter((el) => {
    const label = weLabel(el);
    return WE_DATEISH.test(label) && side.test(label) && !(other.test(label) && !side.test(label.split(other)[0]));
  });
  const mm = parts.month != null ? String(parts.month).padStart(2, "0") : "";
  let done = false;
  for (const el of fields) {
    if ((el.value || "").trim()) { done = true; continue; } // never overwrite
    const label = weLabel(el).toLowerCase();
    const kind = /\bmonth\b/.test(label) ? "month" : /\byear\b/.test(label) && !/\bdate\b/.test(label) ? "year" : "date";
    if (el.tagName === "SELECT") { done = selectDatePart(el, kind === "date" ? "year" : kind, parts) || done; continue; }
    const type = (el.type || "").toLowerCase();
    let value = "";
    if (type === "month") value = parts.year && mm ? `${parts.year}-${mm}` : "";
    else if (type === "date") value = parts.year ? `${parts.year}-${mm || "01"}-01` : "";
    else if (kind === "year") value = String(parts.year || "");
    else if (kind === "month") value = parts.month != null ? (el.type === "number" ? String(parts.month) : MONTHS[parts.month - 1].replace(/^./, (c) => c.toUpperCase())) : "";
    else {
      const hint = (el.getAttribute("placeholder") || "").toLowerCase();
      if (/yyyy-mm/.test(hint)) value = parts.year ? `${parts.year}${mm ? `-${mm}` : ""}` : "";
      else value = parts.year ? (mm ? `${mm}/${parts.year}` : String(parts.year)) : "";
    }
    if (value) { fireInput(el, value); el.dispatchEvent(new Event("blur", { bubbles: true })); done = true; }
  }
  return done;
}

const WORK_EXP_RE = /work\s+experience|work\s+history|employment\s+history|employment\s+information|professional\s+experience|experience/i;

/** Locate the Work Experience section container on the page. */
function findWorkExperienceSection() {
  // 1. Workday-specific automation ids (cover common tenant spellings)
  const wdSel = [
    '[data-automation-id*="workExperience" i]',
    '[data-automation-id*="work-experience" i]',
    '[data-automation-id*="employmentHistory" i]',
    '[data-automation-id*="employment-history" i]',
    '[aria-label*="Work Experience" i]',
  ];
  for (const sel of wdSel) {
    try {
      const el = document.querySelector(sel);
      if (el && isVisible(el)) {
        console.log(`[RO] work-exp section via "${sel}"`);
        return el;
      }
    } catch { /* invalid selector */ }
  }

  // 2. Heading-based: a short "Work experience" title, then the container that
  //    holds its fields: one with a company or job-title field.
  // Real headings first: an empty section's own box ("Work Experience Add")
  // is short enough to look like a heading, and climbing from it reaches the form.
  const candidates = [
    ...document.querySelectorAll("h1, h2, h3, h4, h5, h6, legend, [role='heading'], [data-automation-id$='Label'], [data-automation-id*='label']"),
    ...document.querySelectorAll("div, span, p"),
  ];
  for (const h of candidates) {
    const text = (h.innerText || h.textContent || "").trim();
    if (text.length > 45 || !WORK_EXP_RE.test(text)) continue;
    // "Years of experience?" is a question, not a section.
    if (/\?|\byears?\b|\bhow\b/i.test(text)) continue;
    let node = h;
    for (let i = 0; i < 6 && node; i++) {
      node = node.parentElement;
      if (!node) break;
      if (experienceAnchors(node).length || findAddButton(node, { quiet: true, experienceOnly: true })) {
        console.log(`[RO] work-exp section via heading "${text}"`);
        return node;
      }
    }
  }
  // Many forms (most Greenhouse and Lever pages) have no work history section,
  // only a résumé upload, and autofill checks every page. Not an error.
  console.log("[RO] no Work Experience section on this page");
  return null;
}

/**
 * The section holds work history and nothing else: no other section's heading
 * (Education, Skills, Websites…), so its Add button can only add a job.
 */
function isOnlyWorkHistory(section) {
  const OTHER = /\b(?:education|school|skills?|websites?|links?|certifications?|languages?|references?|projects?)\b/i;
  const headings = [...section.querySelectorAll("h1, h2, h3, h4, h5, h6, legend, [role='heading']")].filter(isVisible);
  if (headings.some((h) => OTHER.test((h.innerText || h.textContent || "").trim()))) return false;
  return Boolean(findAddButton(section, { quiet: true, experienceOnly: true }));
}

/** Find the "Add" button for a section (Workday: aria-label/text "Add ..."). */
function findAddButton(section, opts = {}) {
  const candidates = section.querySelectorAll(
    'button, [role="button"], a, [data-automation-id*="add" i], [data-automation-id*="Add"]'
  );
  for (const b of candidates) {
    if (!isVisible(b)) continue;
    const txt = (b.innerText || b.getAttribute("aria-label") || b.getAttribute("title") || "")
      .trim().toLowerCase();
    const auto = (b.getAttribute("data-automation-id") || "").toLowerCase();
    const adds = /\badd\b/.test(txt) || auto === "add" || auto.includes("add-button") || /(^|[^a-z])add($|[^a-z])/.test(auto);
    if (!adds) continue;
    // "+ Add other work experience", "Add employment", Workday's bare "Add" inside the section.
    if (opts.experienceOnly && !/experience|employ|work|position|job/.test(txt) && !auto) continue;
    if (!opts.quiet) console.log(`[RO] add button: "${txt || auto}"`);
    return b;
  }
  return null;
}

/** The company fields in a container (else its job-title fields): one per entry. */
function experienceAnchors(root) {
  const fields = weFields(root).filter((el) => el.tagName !== "SELECT" && !/\b(?:date|year|month)\b/i.test(weLabel(el)));
  const companies = fields.filter((el) => WE_COMPANY.test(weLabel(el)) || el.matches('[data-automation-id="company"] *, [data-automation-id="company"]'));
  if (companies.length) return companies;
  return fields.filter((el) => WE_TITLE.test(weLabel(el)) || el.matches('[data-automation-id="jobTitle"] *, [data-automation-id="jobTitle"]'));
}

function getExperiencePanels(section) {
  // 1. Workday wraps each entry in an indexed panel container
  const panels = section.querySelectorAll(
    '[data-automation-id*="workExperience-"], [data-automation-id^="panel-"], [data-automation-id*="WorkExperience-"]'
  );
  if (panels.length) return Array.from(panels);

  // 2. Elsewhere an entry is the largest block around one company field that
  //    holds no other entry's company field.
  const anchors = experienceAnchors(section);
  const count = (node) => anchors.filter((a) => node.contains(a)).length;
  const wrappers = [];
  for (const anchor of anchors) {
    let node = anchor;
    while (node.parentElement && node.parentElement !== section && count(node.parentElement) === 1) node = node.parentElement;
    if (node === anchor && anchors.length === 1) node = section;
    if (!wrappers.includes(node)) wrappers.push(node);
  }
  return wrappers;
}

/** Tick or untick the entry's "I currently work here" / "most recent" box. */
function setCurrentBox(panel, exp, index) {
  const boxes = [...panel.querySelectorAll('input[type="checkbox"], [role="checkbox"]')];
  for (const cb of boxes) {
    const label = (getFieldLabel(cb) || cb.getAttribute("aria-label") || cb.closest("label")?.textContent || "").toLowerCase();
    const auto = cb.closest('[data-automation-id="currentlyWorkHere"]') || cb.matches('[data-automation-id="currentlyWorkHere"]');
    let want = null;
    if (auto || /currently|current(?:ly)? (?:work|role|job|position|employ)|still work|present|to date|i work here/.test(label)) want = !exp.end?.trim() || /present|current|now/i.test(exp.end);
    else if (/most recent|latest/.test(label)) want = index === 0;
    if (want === null) continue;
    if (isChosen(cb) !== want) safeClick(cb.tagName === "INPUT" && !isVisible(cb) ? cb.labels?.[0] || cb : cb);
  }
}

async function fillOneExperiencePanel(panel, exp, index = 0) {
  // Fill only empty boxes: what the user already typed in this entry stays.
  const set = (el, value) => { if (el && value && !String(el.value || "").trim()) { fireInput(el, value); el.dispatchEvent(new Event("blur", { bubbles: true })); } };
  set(findFieldInPanel(panel, ["jobTitle"], ["job title", "title", "position", "role"]), exp.title || "");
  set(findFieldInPanel(panel, ["company"], ["company", "employer", "organization", "organisation"]), exp.company || "");
  if (exp.location) set(findFieldInPanel(panel, ["location"], ["location", "city"]), exp.location);
  const desc = findFieldInPanel(panel, ["roleDescription", "description"], ["description", "responsibilities", "summary", "duties"]);
  if (desc && exp.bullets?.length && !desc.value.trim()) set(desc, exp.bullets.join("\n").replace(/\*\*/g, ""));

  // An experience with no end date is the current one, as in the profile view.
  const endParts = exp.end?.trim() ? parseDateParts(exp.end) : { present: true };
  setCurrentBox(panel, exp, index);
  await new Promise((r) => setTimeout(r, 120)); // ticking "current" can hide the end date

  const start = parseDateParts(exp.start);
  if (!fillDateField(panel, "start", start)) fillGenericDate(panel, "start", start);
  if (!endParts?.present && !fillDateField(panel, "end", endParts)) fillGenericDate(panel, "end", endParts);

  await new Promise((r) => setTimeout(r, 150));
}

/**
 * Fill the Work Experience section from profile entries, newest first.
 * Each experience goes in its own entry, the existing one first, then "Add".
 * With `auto` (during autofill) nothing is added unless the button plainly adds
 * experience, and a page with no entry fields is left alone.
 */
async function fillWorkExperience(experiences, { auto = false } = {}) {
  if (!experiences.length) return { filled: 0, error: "No experience in profile." };

  const section = findWorkExperienceSection();
  if (!section) return { filled: 0, error: "Could not find a Work Experience section on this page." };
  // Workday's section starts empty, with only an Add button. In auto mode,
  // add the first entry only when the section is clearly work history alone.
  if (auto && !getExperiencePanels(section).length && !isOnlyWorkHistory(section)) return { filled: 0 };

  if (!auto) {
    section.scrollIntoView({ behavior: "smooth", block: "center" });
    await new Promise((r) => setTimeout(r, 300));
  }

  const valueOf = (panel, ids, words) => (findFieldInPanel(panel, ids, words)?.value || "").trim().toLowerCase();
  const titleIn = (panel) => valueOf(panel, ["jobTitle"], ["job title", "title", "position", "role"]);
  const companyIn = (panel) => valueOf(panel, ["company"], ["company", "employer", "organization", "organisation"]);
  const used = new Set();

  let filled = 0;
  const run = fillRun;
  for (const [index, exp] of experiences.entries()) {
    if (run !== fillRun) break;
    const panels = getExperiencePanels(section).filter((p) => !used.has(p));
    const company = (exp.company || "").trim().toLowerCase(), title = (exp.title || "").trim().toLowerCase();
    // Reuse this job's own entry, then one only its title was filled in
    // (autofill may have done that), then an empty one, before adding another.
    // Running twice must not duplicate the applicant's history.
    let panel =
      panels.find((p) => companyIn(p) && companyIn(p) === company) ||
      panels.find((p) => !companyIn(p) && titleIn(p) && titleIn(p) === title) ||
      panels.find((p) => !titleIn(p) && !companyIn(p));
    if (!panel) {
      const addBtn = findAddButton(section, { experienceOnly: auto });
      if (!addBtn) break;
      // The new entry is the one around a company field that wasn't there before.
      const beforePanels = getExperiencePanels(section);
      const beforeAnchors = experienceAnchors(section);
      safeClick(addBtn);
      panel = await waitFor(() => {
        const fresh = experienceAnchors(section).find((a) => !beforeAnchors.includes(a));
        const panels = getExperiencePanels(section);
        return fresh ? panels.find((p) => p.contains(fresh)) : panels.find((p) => !beforePanels.includes(p) && !p.contains(beforeAnchors[0]));
      }, 2500, 100);
      if (!panel) break;
    }
    used.add(panel);
    await fillOneExperiencePanel(panel, exp, index);
    filled++;
  }

  return { filled };
}

// ─── Other repeating sections (Education, Websites, Skills) ─────────────────

/**
 * The block a short section heading ("Education", "Websites") starts: the
 * widest ancestor that still holds only this one heading.
 */
function findSectionByHeading(re) {
  const HEAD = "h1, h2, h3, h4, h5, legend, [role='heading']";
  for (const h of document.querySelectorAll(HEAD)) {
    const text = (h.innerText || h.textContent || "").trim();
    if (!text || text.length > 40 || !re.test(text) || !isVisible(h)) continue;
    let section = h;
    for (let node = h.parentElement, i = 0; node && node !== document.body && i < 6; node = node.parentElement, i++) {
      if (node.querySelectorAll(HEAD).length > 1) break;
      section = node;
    }
    if (section !== h) return section;
  }
  return null;
}

/** Workday-style typeahead/dropdown controls (school, degree, field of study, skills). */
function isPickerControl(el) {
  return el.matches('button[aria-haspopup="listbox"], [role="combobox"]') ||
    Boolean(el.closest('[data-uxi-widget-type="selectinput"], [data-automation-id="multiselectInputContainer"]'));
}

/**
 * Search a typeahead for `value` and pick the option that matches. Workday
 * searches when you press Enter. Free text a picker won't accept is cleared.
 */
/**
 * The parts of one option row worth clicking, innermost first. Workday's
 * multi-selects wrap each choice in a row (role=option) whose click handler
 * sits on the label or checkbox inside, so a click on the row itself selects
 * nothing.
 */
function optionClickTargets(option) {
  const row = option.closest?.('[role="option"], [data-automation-id="menuItem"]') || option;
  const inner = [
    'input[type="checkbox"]',
    '[data-automation-id="promptOption"]',
    '[data-automation-id="promptLeafNode"]',
    '[data-automation-id="checkboxPanel"]',
  ].flatMap((sel) => [...row.querySelectorAll(sel)]);
  return [...new Set([option, ...inner, row])].filter((el) => el && el.isConnected);
}

async function fillPicker(el, value, { wait = 1500, skipIf = () => false, picked } = {}) {
  if (el.tagName === "BUTTON") return (await fillDropdown({ el }, value).catch(() => skip("failed"))).ok;
  const before = new Set([...document.querySelectorAll(OPTION_SEL)].filter(isVisible));
  for (const query of new Set([value, value.split(/[,(]/)[0].trim()])) {
    el.focus();
    setNativeValue(el, query);
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true, cancelable: true }));
    // Wait for results, not for a match: a search with no hit gives up quickly.
    if (!(await waitFor(() => openOptions(el, before).length, wait, 80))) continue;
    await sleep(150); // let the list finish rendering
    const choice = pickOption(openOptions(el, before), value);
    if (choice && skipIf(choice)) break; // already picked under that name
    if (choice && !picked) {
      safeClick(choice.el);
      await sleep(250);
      return true;
    }
    if (choice) {
      // Multi-selects: count it only once the form shows it as chosen.
      const row = choice.el.closest?.('[role="option"], [data-automation-id="menuItem"]') || choice.el;
      // The row itself says it's ticked; another click would untick it.
      const ticked = () => row.getAttribute("aria-selected") === "true" || row.getAttribute("aria-checked") === "true" || Boolean(row.querySelector('input[type="checkbox"]:checked'));
      for (const target of optionClickTargets(choice.el)) {
        safeClick(target);
        if (await waitFor(() => picked(choice.text), 700, 70)) return true;
        if (ticked()) return true;
        if (!openOptions(el, before).length) break; // the list closed without taking it
      }
      break;
    }
  }
  setNativeValue(el, "");
  el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
  return false;
}

/** Put a value in a text box or a picker; never overwrite what's there. */
async function fillEntryField(el, value) {
  if (!el || !value) return false;
  if (isPickerControl(el)) {
    if (el.tagName === "BUTTON" ? !isPlaceholderText((el.innerText || "").trim()) : (el.value || "").trim()) return false;
    return fillPicker(el, value);
  }
  if ((el.value || "").trim()) return false;
  fireInput(el, value);
  el.dispatchEvent(new Event("blur", { bubbles: true }));
  return true;
}

/** A field in an entry whose label matches, including Workday's dropdown buttons. */
function entryField(panel, re, { exclude } = {}) {
  const controls = [...weFields(panel), ...panel.querySelectorAll('button[aria-haspopup="listbox"]')].filter(isVisible);
  return controls.find((el) => {
    const label = weLabel(el) || el.getAttribute("aria-label") || "";
    return re.test(label) && !(exclude && exclude.test(label));
  }) || null;
}

/**
 * Fill one repeating section: reuse its empty entries, then press its own Add
 * button for each item left. `anchorOf(panel)` names the field that is one per
 * entry (school, URL); `fill(panel, item)` fills an entry.
 */
async function fillRepeatingSection(section, items, { anchor, fill, sameAs, fits = () => true }) {
  const anchors = () => [...section.querySelectorAll("input, textarea, button[aria-haspopup='listbox']")]
    .filter((el) => isVisible(el) && anchor.test(weLabel(el) || el.getAttribute("aria-label") || ""));
  const panelOf = (a) => {
    let node = a;
    const all = anchors();
    while (node.parentElement && node.parentElement !== section && all.filter((x) => node.parentElement.contains(x)).length === 1) node = node.parentElement;
    return node;
  };
  const valueOf = (a) => (a.tagName === "BUTTON" ? (isPlaceholderText((a.innerText || "").trim()) ? "" : a.innerText) : a.value || "").trim().toLowerCase();
  const used = new Set();
  let filled = 0;
  const run = fillRun;
  for (const item of items) {
    if (run !== fillRun) break;
    // Already on the form (a second run, or the applicant typed it): leave it.
    if (anchors().some((a) => sameAs(valueOf(a), item))) continue;
    let target = anchors().find((a) => !used.has(a) && !valueOf(a) && fits(a, item));
    if (!target) {
      const add = findAddButton(section, { quiet: true });
      if (!add) break;
      const before = anchors();
      safeClick(add);
      target = await waitFor(() => anchors().find((a) => !before.includes(a)), 2500, 100);
      if (!target) break;
    }
    used.add(target);
    await fill(panelOf(target), item, target);
    filled++;
    await sleep(150);
  }
  return filled;
}

const DEGREE_LEVELS = [
  [/\b(?:ph\.?\s?d|doctor(?:ate)?)\b/i, "Doctorate"],
  [/\b(?:master|m\.?\s?s\.?c?|m\.?\s?eng|mba|m\.?a\.)\b/i, "Master"],
  [/\b(?:bachelor|b\.?\s?s\.?c?|b\.?\s?eng|b\.?\s?tech|b\.?a\.)\b/i, "Bachelor"],
  [/\bassociate\b/i, "Associate"],
  [/\bhigh school|ged|diploma\b/i, "High School"],
];

/** "Bachelor of Science in Computer Science" → level "Bachelor", field "Computer Science". */
function degreeParts(degree) {
  const text = String(degree || "").trim();
  const level = DEGREE_LEVELS.find(([re]) => re.test(text))?.[1] || "";
  const field = (text.match(/\b(?:in|of)\s+([A-Z][^,;()]+)$/)?.[1] || text.match(/,\s*([^,]+)$/)?.[1] || "").replace(/^science in\s+/i, "").trim();
  return { level, field: /^(?:science|arts)$/i.test(field) ? "" : field };
}

async function fillEducationEntry(panel, edu) {
  const { level, field } = degreeParts(edu.degree);
  await fillEntryField(entryField(panel, /\b(?:school|university|college|institution)\b/i), edu.school);
  const degreeBox = entryField(panel, /\bdegree\b/i, { exclude: /\bfield\b/i });
  if (degreeBox && !(await fillEntryField(degreeBox, edu.degree)) && level) await fillEntryField(degreeBox, level);
  await fillEntryField(entryField(panel, /\b(?:field of study|major|discipline|area of study)\b/i), field);
  const gpa = (edu.details || []).join(" ").match(/\bGPA[:\s]*([0-4]\.\d{1,2})/i)?.[1];
  await fillEntryField(entryField(panel, /\b(?:gpa|grade average|overall result)\b/i), gpa);
  const start = parseDateParts(edu.start), end = parseDateParts(edu.end);
  if (!fillDateField(panel, "start", start)) fillGenericDate(panel, "start", start);
  if (end && !end.present && !fillDateField(panel, "end", end)) fillGenericDate(panel, "end", end);
}

const LINK_SITES = ["linkedin", "github", "gitlab", "twitter", "x.com", "behance", "dribbble", "medium", "stackoverflow", "portfolio", "kaggle", "leetcode"];

/**
 * A "GitHub URL" box takes only the GitHub link; a plain "Website"/"URL" box
 * takes any link not claimed by its own box ("Portfolio" fits a site that
 * isn't one of the named ones).
 */
function linkFitsBox(box, link) {
  const label = `${weLabel(box)} ${box.getAttribute("aria-label") || ""}`.toLowerCase();
  const site = LINK_SITES.find((name) => `${link.label} ${link.url}`.toLowerCase().includes(name)) || "";
  const named = LINK_SITES.filter((name) => name !== "portfolio" && label.includes(name.replace(".com", "")));
  if (named.length) return named.some((name) => site === name);
  if (/\bportfolio\b/.test(label)) return !site || site === "portfolio";
  return true;
}

/** Skills go into a multi-select typeahead one at a time, only ones it offers. */
async function fillSkillsSection(section, skills) {
  const input = section.querySelector('[data-automation-id="multiselectInputContainer"] input, input[data-automation-id="searchBox"]') ||
    [...section.querySelectorAll("input")].find((el) => isVisible(el) && /\bskills?\b|search/i.test(`${weLabel(el)} ${el.getAttribute("aria-label") || ""} ${el.placeholder || ""}`)) ||
    [...section.querySelectorAll('input[type="text"], input:not([type])')].find(isVisible);
  if (!input) return 0;
  // What's already picked: Workday's selected pills, else the section's text
  // outside the search box and its list (which may be inside the section).
  const chosen = () => {
    const pills = [...section.querySelectorAll('[data-automation-id="selectedItem"], [data-automation-id="selectedItemList"] li')];
    if (pills.length) return ` ${pills.map((p) => (p.getAttribute("title") || p.innerText || p.textContent || "").trim()).join(" | ").replace(/\s+/g, " ").toLowerCase()} `.replace(/ \| /g, "  ");
    const copy = section.cloneNode(true);
    copy.querySelectorAll('input, [role="listbox"], label, [data-automation-id="activeListContainer"]').forEach((n) => n.remove());
    return ` ${(copy.textContent || "").replace(/\s+/g, " ").toLowerCase()} `;
  };
  const has = (text) => chosen().includes(` ${text.toLowerCase()} `) || chosen().includes(`(${text.toLowerCase()})`);
  let added = 0;
  const run = fillRun;
  for (const skill of skills.slice(0, 20)) {
    if (run !== fillRun) break;
    if (has(skill)) continue;
    if (await fillPicker(input, skill, { wait: 900, skipIf: (option) => has(option.text), picked: (text) => has(text) })) added++;
  }
  // Close the list so the last pick is committed (Workday keeps it open while you search).
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
  input.blur();
  return added;
}

/**
 * Education, websites and skills, each section found by its heading and
 * filled entry by entry like work history. Languages and certifications are
 * left alone: the profile doesn't record them.
 */
async function fillProfileSections(profile) {
  const out = { education: 0, websites: 0, skills: 0 };
  const education = [...(profile.education || [])].filter((e) => e.school)
    .sort((a, b) => String(b.end || b.start || "").localeCompare(String(a.end || a.start || "")));
  const eduSection = education.length && findSectionByHeading(/^education\b/i);
  if (eduSection) {
    out.education = await fillRepeatingSection(eduSection, education, {
      anchor: /\b(?:school|university|college|institution)\b/i,
      sameAs: (value, edu) => value && value === edu.school.trim().toLowerCase(),
      fill: (panel, edu) => fillEducationEntry(panel, edu),
    });
  }

  const links = (profile.links || []).filter((l) => /^https?:\/\//i.test(l.url || ""));
  const webSection = links.length && findSectionByHeading(/^(?:websites?|links?|linkedin|social(?: media)?(?: profiles?)?|online profiles?)\b/i);
  if (webSection) {
    out.websites = await fillRepeatingSection(webSection, links, {
      anchor: /\b(?:url|website|link|address|linkedin)\b/i,
      sameAs: (value, link) => value && value.replace(/\/+$/, "") === link.url.trim().toLowerCase().replace(/\/+$/, ""),
      fits: (box, link) => linkFitsBox(box, link),
      fill: (_panel, link, target) => fillEntryField(target, link.url),
    });
  }

  const skills = [...new Set([...(profile.skills || []), ...(profile.skillCategories || []).flatMap((c) => c.items || [])].map((s) => s.trim()).filter(Boolean))];
  const skillSection = skills.length && findSectionByHeading(/^skills?\b/i);
  if (skillSection) out.skills = await fillSkillsSection(skillSection, skills);
  return out;
}

// ─── Page actions (for AI apps: Apply, Next, Submit) ─────────────────────────

const ACTION_TEXT = /^(easy apply|apply|i'?m interested|start( (my|your))? application|start|next|continue|save (and|&) continue|save (and|&) next|review( (my|your))?( application)?|submit|send( my)? application|finish|complete( my)? application|proceed)\b/i;
const SUBMIT_TEXT = /\bsubmit\b|\bsend (my )?application\b|\bfinish( application)?\b|\bcomplete (my )?application\b/i;

function actionText(el) {
  return String(el.innerText || el.value || el.getAttribute?.("aria-label") || el.title || "").replace(/\s+/g, " ").trim();
}

/**
 * Whether pressing this sends the application. By its words ("Submit",
 * "Send application"), or an "Apply" button that submits a form already
 * holding application fields (some boards label the final button "Apply").
 */
function isSubmitAction(el, text) {
  if (SUBMIT_TEXT.test(text)) return true;
  const submits = (el.type || "").toLowerCase() === "submit" || (el.tagName === "BUTTON" && !el.getAttribute("type") && el.form);
  if (submits && /\bapply\b/i.test(text)) {
    const form = el.form || el.closest("form");
    if (form && form.querySelectorAll("input:not([type=hidden]), textarea, select").length >= 3) return true;
  }
  return false;
}

function collectActions() {
  const seen = new Set();
  const out = [];
  const candidates = document.querySelectorAll('button, [role="button"], input[type="submit"], input[type="button"], a[href]');
  for (const el of candidates) {
    if (out.length >= 20) break;
    if (el.closest(`#${OVERLAY_ID}, #${PILL_ID}`) || !isVisible(el)) continue;
    const text = actionText(el);
    if (!text || text.length > 60 || !ACTION_TEXT.test(text)) continue;
    // Links count only when they start or continue an application.
    if (el.tagName === "A" && !/apply|start|interested|continue|next/i.test(text)) continue;
    const kind = isSubmitAction(el, text) ? "submit" : "navigate";
    const key = `${kind}|${text.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const disabled = Boolean(el.disabled) || el.getAttribute("aria-disabled") === "true";
    out.push({ selector: questionSelector({ el }), text, kind, ...(disabled ? { disabled: true } : {}), ...(el.tagName === "A" ? { href: el.href } : {}) });
  }
  return out;
}

function clickAction(selector, allowSubmit) {
  let el;
  try { el = document.querySelector(selector); } catch { el = null; }
  if (!el) return { error: "That button isn't on the page any more. Read the page again." };
  const text = actionText(el);
  const kind = isSubmitAction(el, text) ? "submit" : "navigate";
  if (kind === "submit" && !allowSubmit) return { error: `"${text}" sends the application. Use submit_application for that.` };
  if (el.disabled || el.getAttribute("aria-disabled") === "true") return { error: `"${text}" is disabled; the form probably has required fields left.` };
  el.scrollIntoView({ block: "center" });
  // Reply first: the click may unload this page.
  setTimeout(() => el.click(), 50);
  return { ok: true, text, kind };
}

const CONFIRMATION = /thank(s| you)[^.]{0,40}\b(appl(y|ying|ication)|interest|submitting)\b|application (has been |was )?(submitted|received|sent)|we('ve| have) received your application|successfully (submitted|applied)|you('ve| have) applied/i;

/** After a submit: whether the page confirms it, and any error messages it shows. */
function pageStatus() {
  const text = String(document.body?.innerText || "").replace(/\s+/g, " ");
  const errors = [];
  const errorEls = document.querySelectorAll('[role="alert"], [aria-live="assertive"], .error, .errors, [class*="error-message"], [class*="errorMessage"], [class*="field-error"], [data-automation-id*="error"]');
  for (const el of errorEls) {
    if (errors.length >= 10) break;
    if (el.closest(`#${OVERLAY_ID}`) || !isVisible(el)) continue;
    const t = actionText(el);
    if (t && t.length <= 300 && !errors.includes(t)) errors.push(t);
  }
  const invalid = [...document.querySelectorAll('[aria-invalid="true"]')].filter(isVisible).length;
  return {
    url: location.href,
    title: document.title,
    confirmed: CONFIRMATION.test(text),
    errors,
    invalidFields: invalid,
    captcha: Boolean(document.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], .g-recaptcha, .h-captcha')),
    excerpt: text.slice(0, 600),
  };
}

// ─── Utilities ───────────────────────────────────────────────────────────────

function isVisible(el) {
  if (!el) return false;
  if (el.offsetWidth === 0 && el.offsetHeight === 0 && el.getClientRects().length === 0) return false;
  const style = window.getComputedStyle(el);
  return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
}

/** Radio / checkbox, native or ARIA. */
function isChoiceInput(el) {
  if (!el || el.nodeType !== 1) return false;
  const type = (el.type || "").toLowerCase();
  const role = (el.getAttribute?.("role") || "").toLowerCase();
  return type === "radio" || type === "checkbox" || role === "radio" || role === "checkbox";
}

/**
 * Ashby (and most modern ATS) render the real <input type="radio|checkbox">
 * with opacity:0 and paint a styled span in its place, so isVisible() reports
 * false for a control the user can plainly see. Judge those by whatever stands
 * in for them on screen instead.
 */
function isChoiceVisible(el) {
  if (isVisible(el)) return true;
  if (!isChoiceInput(el)) return false;
  const proxies = [
    el.parentElement,
    el.id ? document.querySelector(`label[for="${escapeCssAttr(el.id)}"]`) : null,
    el.closest?.('label, [class*="_option_"], [class*="option"]'),
  ];
  return proxies.some((p) => p && isVisible(p));
}

function normalizeLabelText(str) {
  return String(str || "")
    .replace(/\s+/g, " ")
    .replace(/[\s*✱﹡]+$/g, "")
    .trim()
    .toLowerCase();
}

function truncate(str, max) {
  return str.length > max ? str.slice(0, max) + "\n[…truncated]" : str;
}

})();
