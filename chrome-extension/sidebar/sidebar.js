/**
 * sidebar.js — panel UI (Autofill / Keywords / Profile / Settings).
 *
 * Keyword matching runs locally through keyword-engine.js, which is generated
 * from the web app's own matcher. answer-match.js decides which stored answer a
 * field gets. Every network call goes through background.js.
 */

// ─── State ────────────────────────────────────────────────────────────────────

const DEFAULT_APP_URL = globalThis.TAILR_CONFIG?.defaultAppUrl || "http://localhost:3000";
const SYNC_INTERVAL_MS = 60_000;
// While signed out, look again this often so signing in in another tab shows up here.
const SESSION_RECHECK_MS = 8_000;
const VIEWS = ["autofill", "keywords", "profile", "settings"];

const state = {
  view: "autofill",
  lastTab: "autofill",          // where the settings button returns to
  nextAction: null,             // the page's Next/Continue button (footer)
  settings: {
    appUrl: DEFAULT_APP_URL,
    aiProvider: "ollama",
    geminiApiKey: "",
    ollamaBaseUrl: "http://127.0.0.1:11434",
    ollamaModel: "llama3.2",
    skillsMd: "",
    personalContext: "",
    profile: null,
    applicationAnswerDocs: [],   // synced from workspace — used for template matching
    resumes: [],                 // saved résumés from the app; the primary one is attached on autofill
    primaryResumeId: "",         // set in the app ("" = the most recently edited résumé)
    coverLetterTemplate: "",     // the latest base cover letter, which sidebar letters start from
  },
  scraped: null,                // { jd, fields, resumeFileInputs?, url, title, jobKey }
  fillState: new Map(),         // selector → { filled: boolean, reason?: string }
  drafts: new Map(),            // selector → text typed but not saved
  openDrawers: new Set(),
  choices: new Map(),           // selector → { options, multi } read from a dropdown
  busy: false,
  stopRequested: false,
  lastSyncAt: 0,
  resumePdfBase64: null,
  resumePdfObjectUrl: null,
  resumeFilename: "Resume.pdf",
  coverLetter: null,            // { text, removed, jobKey } written in the sidebar for this job
  coverLetterPdf: null,         // { text, pdfBase64, filename }: the PDF of the letter as last attached
  savedResumePdfs: new Map(),   // "<id>:<updatedAt>" → Promise of { pdfBase64, filename } or { error }
  lastResumeOptimize: null,
  kwSource: "resume",          // Keywords tab: score the tailored résumé or the whole profile
  session: { status: "unknown" }, // app sign-in: unknown | signed-in (+ user) | signed-out | offline
};

const $ = (id) => document.getElementById(id);
const on = (id, event, fn) => $(id)?.addEventListener(event, fn);
/** Field label without the required marker. */
const fieldLabel = (label) => String(label || "").replace(/\s*[*✱﹡]+\s*$/, "").trim();
const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;

// ─── Init ─────────────────────────────────────────────────────────────────────

function isContextInvalidatedError(err) {
  return String(err?.message || err || "").includes("Extension context invalidated");
}

function safeAsync(fn) {
  return (...args) =>
    Promise.resolve()
      .then(() => fn(...args))
      .catch((e) => {
        if (isContextInvalidatedError(e)) return;
        console.error(e);
        showError(e?.message || "Something went wrong.");
      });
}

async function init() {
  await loadSettings();
  bindEvents();
  await bindAutoDetectListener();
  showView(state.view);
  renderAll();

  requestCachedScrape().catch(() => {});
  renderBatchBoard().catch(() => {});
  await checkSession({ sync: false });
  connectAndSync({ silent: true }).catch(() => {});
  watchSession();
}

function renderAll() {
  renderAccount();
  renderConnectionNotice();
  renderJobBar();
  renderFields();
  renderKeywords();
  renderProfile();
  updateResumeAttachHint();
  renderAttachChoice();
  renderCoverLetter();
}

// ─── Page detection ───────────────────────────────────────────────────────────

async function bindAutoDetectListener() {
  // Detections are broadcast to every open panel, so ignore other tabs' jobs.
  const ownTab = await chrome.tabs.getCurrent().catch(() => null);
  try {
    chrome.runtime.onMessage.addListener((msg, sender) => {
      if (msg?.type !== "AUTO_DETECTED") return;
      if (ownTab && sender.tab?.id !== ownTab.id) return;
      // One frame reports only itself; read the whole page again.
      if (!state.busy) requestCachedScrape().catch(() => {});
    });
  } catch {
    // Extension reloaded — listener will be re-registered next time.
  }
}

const fieldSignature = (fields) => (fields || []).map((f) => `${f.selector}|${f.label}|${f.currentValue}`).join("\n");
const isAppFormUrl = (url) => /\/(application|apply|submission)\b/i.test(url || "");
const jdSessionKey = (jobKey) => `tailr:jd:${jobKey}`;

async function rememberJd(jobKey, jd) {
  if (!jobKey || !jd || jd.length < 150) return;
  try {
    const key = jdSessionKey(jobKey);
    const data = await chrome.storage?.session?.get?.(key);
    const existing = typeof data?.[key] === "string" ? data[key] : "";
    // Never overwrite a full posting JD with short boilerplate from an /apply page.
    if (existing && jd.length < existing.length * 0.7) return;
    await chrome.storage?.session?.set?.({ [key]: jd });
  } catch {}
}

async function recallJd(jobKey) {
  if (!jobKey) return "";
  try {
    const key = jdSessionKey(jobKey);
    const data = await chrome.storage?.session?.get?.(key);
    return typeof data?.[key] === "string" ? data[key] : "";
  } catch {
    return "";
  }
}

/** Take a fresh scrape of the page and update whatever it changed. */
function applyScrape(payload) {
  if (!payload) return;
  const previous = state.scraped;
  const sameJob = previous && previous.jobKey === payload.jobKey;
  const next = { ...payload, fields: payload.fields || [] };
  const prevJd = previous?.jd || "";
  const nextJd = next.jd || "";
  const onForm = isAppFormUrl(next.url);

  // Later steps of one application often drop the JD or replace it with short form
  // boilerplate (e.g. Stripe /apply showing only "Stripe"). Keep the fuller posting JD.
  const nextIsShorter = prevJd.length >= 150 && (nextJd.length < 150 || (onForm && nextJd.length < prevJd.length * 0.6));
  if (nextIsShorter && (sameJob || (onForm && next.fields.length >= 2))) {
    next.jd = prevJd;
  }

  if (next.jd && next.jd.length >= 150) {
    void rememberJd(next.jobKey, next.jd);
  }

  if (previous && !sameJob) {
    state.fillState.clear();
    state.drafts.clear();
    state.openDrawers.clear();
    state.choices.clear();
    clearTailoredResume();
    state.coverLetter = null;
    state.coverLetterPdf = null;
    clearMessages();
  }
  state.scraped = next;

  renderJobBar();
  schedulePageNav();
  if (!previous || !sameJob || Boolean(previous.jd) !== Boolean(next.jd) || fieldSignature(previous.fields) !== fieldSignature(next.fields)) renderFields();
  if (!previous || !sameJob || previous.jd !== next.jd) renderKeywords();
  updateResumeAttachHint();
  // The page has an empty résumé upload: build the PDF now so autofill doesn't wait for it.
  if ((next.resumeFileInputs || []).some((i) => !i.attached)) savedResumePdf(primaryResume());
  renderCoverLetter();

  // If the sidebar was opened fresh (or reloaded) on the application step, restore
  // the fuller JD captured for this jobKey.
  if (next.jobKey && (onForm || (next.jd || "").length < 150)) {
    const key = next.jobKey;
    recallJd(key).then((saved) => {
      if (!saved || state.scraped?.jobKey !== key) return;
      const cur = state.scraped?.jd || "";
      if (cur.length >= saved.length * 0.6) return;
      state.scraped = { ...state.scraped, jd: saved };
      renderJobBar();
      renderFields();
      renderKeywords();
    }).catch(() => {});
  }

  // Pick up answers saved in the app, without syncing on every DOM mutation.
  if (Date.now() - state.lastSyncAt > SYNC_INTERVAL_MS) connectAndSync({ silent: true }).catch(() => {});
}

async function requestCachedScrape() {
  const response = await sendToContent({ type: "GET_LAST_SCRAPE" });
  if (response && !response.error && !state.busy) applyScrape(response);
}

const currentJd = () => state.scraped?.jd || "";

async function handleRescan() {
  const btn = $("btn-questions-rescan");
  const label = btn.querySelector("span");
  btn.disabled = true;
  label.textContent = "Scanning…";
  clearMessages();
  const ok = await rescan();
  btn.disabled = false;
  label.textContent = "Re-scan";
  if (!ok) return;

  const n = state.scraped.fields.length;
  const found = [
    n ? `${n} form field${n === 1 ? "" : "s"}` : "",
    currentJd() ? "a job description" : "",
  ].filter(Boolean);
  setScanStatus(found.length ? `Found ${found.join(" and ")}.` : "No job description or form fields found on this page.");
}

/** @returns {Promise<boolean>} false when the page couldn't be read */
async function rescan() {
  const response = await sendToContent({ type: "SCRAPE" });
  if (!response || response.error) {
    showError(`Couldn't read this page. ${response?.error || "Reload the page and try again."}`);
    return false;
  }
  applyScrape(response);
  return true;
}

function renderJobBar() {
  const { title, url, fields, jd } = state.scraped || {};
  const detected = Boolean(jd || fields?.length);
  let host = "";
  try { host = new URL(url).hostname.replace(/^www\./, ""); } catch {}
  setText("job-card-title", detected ? title || host : "No job detected");
  setText("job-card-sub", detected ? host : "Open a job posting or application, then re-scan");
}

// ─── Next page ────────────────────────────────────────────────────────────────

/*
 * Multi-step forms (Workday, iCIMS, SuccessFactors) put Next at the bottom,
 * often under this panel. The footer presses the page's own Next/Continue
 * button. It never presses Submit: that stays the applicant's click.
 */
const NEXT_RANK = [
  [/^(next|continue|save (and|&) (continue|next)|proceed)\b/i, 3],
  [/^review\b/i, 2],
  [/^(easy apply|apply|i'?m interested|start)\b/i, 1],
];
const nextRank = (text) => NEXT_RANK.find(([re]) => re.test(text))?.[1] || 0;
let pageNavTimer = 0;
let pageNavBusy = false;

function schedulePageNav(delay = 300) {
  clearTimeout(pageNavTimer);
  pageNavTimer = setTimeout(() => refreshPageNav().catch(() => {}), delay);
}

async function refreshPageNav() {
  if (pageNavBusy) return;
  const response = await sendToContent({ type: "PAGE_ACTIONS" });
  const actions = response?.actions || [];
  const next = actions
    .filter((a) => a.kind === "navigate" && nextRank(a.text))
    .sort((a, b) => nextRank(b.text) - nextRank(a.text))[0];
  const submit = actions.find((a) => a.kind === "submit");
  state.nextAction = next || null;
  const bar = $("page-nav");
  bar.classList.toggle("hidden", !next && !submit);
  $("btn-next-page").classList.toggle("hidden", !next);
  setText("btn-next-page-text", next ? (next.text.length > 22 ? "Next page" : next.text) : "");
  $("btn-next-page").disabled = Boolean(next?.disabled);
  setText(
    "page-nav-note",
    next?.disabled ? "Fill the required fields first" : next ? "Go to the next step of this form" : "Last step: review it, then press Submit on the page",
  );
}

async function handleNextPage() {
  const next = state.nextAction;
  if (!next || pageNavBusy) return;
  clearMessages();
  pageNavBusy = true;
  const btn = $("btn-next-page");
  btn.disabled = true;
  try {
    const out = await sendToContent({ type: "CLICK_ACTION", selector: next.selector, allowSubmit: false });
    if (!out || out.error) {
      showError(out?.error || "The page didn't respond. Reload it and try again.");
      return;
    }
    toast(`Pressed “${out.text}”`);
    // Let the next step render, then read it.
    await new Promise((r) => setTimeout(r, 1500));
    await rescan();
  } finally {
    pageNavBusy = false;
    btn.disabled = false;
    schedulePageNav(0);
  }
}

// ─── Form fields ──────────────────────────────────────────────────────────────

/** The stored answer for a field and where it came from (saved answer or profile), or null. */
const answerSource = (field) =>
  TailrAnswers.explain(field, {
    profile: effectiveProfile(),
    docs: state.settings.applicationAnswerDocs,
    site: state.scraped?.site,
    url: state.scraped?.url,
    title: state.scraped?.title,
  });
const answerFor = (field) => answerSource(field)?.text ?? null;
const sameText = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

function renderFields() {
  const list = $("af-questions-list");
  const fields = state.scraped?.fields || [];
  $("btn-fill-experience").classList.toggle("hidden", !fields.length);
  // Lead with whichever action this page is actually for.
  $("btn-hero-autofill").classList.toggle("btn-primary", fields.length > 0);
  $("btn-optimize-resume-ext").classList.toggle("btn-primary", !fields.length && Boolean(currentJd()));

  if (!fields.length) {
    list.innerHTML = `<div class="rows-empty">No form fields on this page yet. They appear here when you open the application form.</div>`;
    setText("af-autofill-status-title", "");
    return;
  }

  const todo = [];
  const ready = [];
  for (const field of fields) {
    const status = state.fillState.get(field.selector);
    const filled = Boolean(field.currentValue || status?.filled);
    const value = field.currentValue || answerFor(field);
    (filled || (value && !status?.reason) ? ready : todo).push({ field, value, filled, reason: status?.reason });
  }

  const filled = ready.filter((r) => r.filled).length;
  setText(
    "af-autofill-status-title",
    [filled ? `${filled} filled` : ready.length ? `${ready.length} ready` : "", todo.length ? `${todo.length} to answer` : ""]
      .filter(Boolean)
      .join(", "),
  );

  // Required questions first (stable, so the form's own order holds within each group).
  const requiredFirst = (rows) => [...rows.filter((r) => r.field.required), ...rows.filter((r) => !r.field.required)];
  const todoSorted = requiredFirst(todo);
  const readySorted = requiredFirst(ready);
  const readyHtml = readySorted.map((r, i) => readyRow(r, todoSorted.length + i)).join("");
  const editing = ready.some((r) => state.openDrawers.has(r.field.selector));
  const required = todoSorted.filter((r) => r.field.required).length;
  const grouped = required > 0 && required < todoSorted.length;
  const todoHtml = todoSorted
    .map((r, i) => `${grouped && i === 0 ? `<div class="rows-group">Required</div>` : ""}${grouped && i === required ? `<div class="rows-group">Optional</div>` : ""}${fieldRow(r, i)}`)
    .join("");

  list.innerHTML =
    todoHtml +
    (ready.length
      ? `<details ${todo.length && !editing ? "" : "open"}><summary>${filled === ready.length ? `${filled} filled` : `${ready.length} ready to fill`}</summary>${readyHtml}</details>`
      : "");
}

/** Where an answer came from, so a wrong one can be fixed at its source. */
function sourceNote(source, field) {
  if (source.from === "profile") return "From your profile";
  const asked = TailrAnswers.normalize(fieldLabel(field.label));
  const savedQ = source.doc.question || source.doc.title || "";
  return TailrAnswers.normalize(savedQ) === asked ? "Saved answer" : `Saved answer to “${savedQ.length > 70 ? `${savedQ.slice(0, 70)}…` : savedQ}”`;
}

/** A field that has (or will get) an answer, with a way to change that answer. */
function readyRow({ field, value, filled: done }, index) {
  const source = answerSource(field);
  // Only credit a source when the form shows its answer, not something typed by hand.
  const shown = source && (!field.currentValue || sameText(field.currentValue, source.text)) ? source : null;
  const open = state.openDrawers.has(field.selector);
  const action = !shown
    ? ""
    : shown.from === "saved"
      ? `<button class="btn btn-quiet btn-sm" type="button" data-act="toggle" data-idle="Edit" aria-expanded="${open}" aria-controls="drawer-${index}">${open ? "Cancel" : "Edit"}</button>`
      : `<button class="btn btn-quiet btn-sm" type="button" data-act="edit-profile" title="Edit in Tailr">Edit ${icon("external")}</button>`;
  const draft = state.drafts.get(field.selector) ?? value ?? "";
  return `
    <div class="field-item" data-selector="${esc(field.selector)}">
      <div class="row">
        <div class="row-text">
          <div class="row-label">${esc(fieldLabel(field.label))}</div>
          ${value ? `<div class="row-value">${esc(value)}</div>` : ""}
          ${shown ? `<div class="row-source">${esc(sourceNote(shown, field))}</div>` : ""}
        </div>
        ${done && !open ? `<span class="row-state filled">${icon("check")}Filled</span>` : ""}
        ${action}
      </div>
      ${shown?.from === "saved" ? `
      <div class="drawer ${open ? "" : "hidden"}" id="drawer-${index}">
        ${open ? answerInput(field, draft) : ""}
        <div class="actions">
          <button class="btn btn-quiet btn-sm danger" type="button" data-act="delete-saved">Delete saved answer</button>
          <button class="btn btn-primary btn-sm" type="button" data-act="save">Save and fill</button>
        </div>
      </div>` : ""}
    </div>`;
}

function fieldRow({ field, value, reason }, index) {
  const open = state.openDrawers.has(field.selector);
  const draft = state.drafts.get(field.selector) ?? (reason ? value || "" : "");
  return `
    <div class="field-item" data-selector="${esc(field.selector)}">
      <div class="row">
        <div class="row-text">
          <div class="row-label">${esc(fieldLabel(field.label))}</div>
          ${reason ? `<div class="row-reason">${esc(reason)}</div>` : ""}
        </div>
        <button class="btn btn-sm" type="button" data-act="toggle" aria-expanded="${open}" aria-controls="drawer-${index}">${open ? "Cancel" : "Answer"}</button>
      </div>
      <div class="drawer ${open ? "" : "hidden"}" id="drawer-${index}">
        ${answerInput(field, draft)}
        <div class="actions"><button class="btn btn-primary btn-sm" type="button" data-act="save">Save and fill</button></div>
      </div>
    </div>`;
}

const SEARCHABLE_OPTIONS = 12; // beyond this, show a box to narrow the list

/** The choices a question offers, or null when it takes free text. */
function choicesFor(field) {
  if (field.kind === "checkbox") return { options: ["Yes", "No"], multi: false };
  const known = state.choices.get(field.selector);
  if (known) return known;
  if (field.options?.length) return { options: field.options, multi: field.kind === "multi" };
  return field.kind === "dropdown" ? "loading" : null;
}

const pickedIn = (draft, { options, multi }) => (multi ? draft.split("\n") : [draft]).filter((d) => options.includes(d));

function answerInput(field, draft) {
  const choices = choicesFor(field);
  if (choices === "loading") return `<p class="hint" role="status">Reading the choices from the page…</p>`;
  if (!choices?.options.length) {
    return `<textarea class="input" rows="${field.tagName === "textarea" ? 4 : 2}" aria-label="Answer for ${esc(field.label)}" placeholder="Your answer">${esc(draft)}</textarea>`;
  }
  const { options, multi } = choices;
  const picked = pickedIn(draft, choices);
  return `
    ${options.length > SEARCHABLE_OPTIONS ? `<input class="input option-search" type="search" aria-label="Search choices" placeholder="Search ${options.length} choices">` : ""}
    ${multi ? `<p class="hint">Pick all that apply.</p>` : ""}
    <div class="options" role="group" aria-label="Choices for ${esc(field.label)}">${options
      .map((o) => `<button type="button" class="option ${picked.includes(o) ? "active" : ""}" aria-pressed="${picked.includes(o)}" data-act="option" data-value="${esc(o)}">${esc(o)}</button>`)
      .join("")}</div>
    <p class="hint no-match hidden">Not in this list. Save to try it on the page anyway.</p>`;
}

/** Custom dropdowns only reveal their choices when opened, so ask the page. */
async function loadChoices(field) {
  const { selector, label } = field;
  const response = await sendToContent({ type: "GET_OPTIONS", selector, label });
  // Nothing to show means the list only appears as you type: take free text.
  state.choices.set(selector, { options: response?.options || [], multi: Boolean(response?.multi) });
  window.focus(); // opening the dropdown moved focus to the page
  renderFields();
  focusAnswer(selector);
}

function focusAnswer(selector) {
  const item = [...document.querySelectorAll(".field-item")].find((i) => i.dataset.selector === selector);
  item?.querySelector(".drawer:not(.hidden) :is(textarea, .option-search, .option.active, .option)")?.focus();
}

function handleFieldInput(event) {
  const item = event.target.closest(".field-item");
  if (!item) return;
  if (event.target.matches("textarea")) state.drafts.set(item.dataset.selector, event.target.value);
  if (event.target.matches(".option-search")) {
    const query = event.target.value.trim().toLowerCase();
    let matches = 0;
    for (const o of item.querySelectorAll(".option")) {
      const match = o.dataset.value.toLowerCase().includes(query);
      o.classList.toggle("hidden", !match);
      matches += match;
    }
    item.querySelector(".no-match").classList.toggle("hidden", matches > 0);
  }
}

function handleFieldClick(event) {
  const btn = event.target.closest("[data-act]");
  const item = btn?.closest(".field-item");
  if (!item) return;
  const { selector } = item.dataset;
  const field = state.scraped?.fields.find((f) => f.selector === selector);
  if (!field) return;

  if (btn.dataset.act === "toggle") {
    const open = !state.openDrawers.has(selector);
    state.openDrawers[open ? "add" : "delete"](selector);
    if (open && !state.drafts.has(selector) && btn.dataset.idle) state.drafts.set(selector, answerFor(field) || field.currentValue || "");
    if (!open && btn.dataset.idle) state.drafts.delete(selector);
    if (btn.dataset.idle) {
      // Edit rows build their input only while open.
      renderFields();
      if (open && choicesFor(field) === "loading") safeAsync(loadChoices)(field);
      else if (open) focusAnswer(selector);
      if (!open) state.choices.delete(selector);
      return;
    }
    item.querySelector(".drawer").classList.toggle("hidden", !open);
    btn.textContent = open ? "Cancel" : "Answer";
    btn.setAttribute("aria-expanded", String(open));
    if (open && choicesFor(field) === "loading") {
      renderFields();
      safeAsync(loadChoices)(field);
    } else if (open) focusAnswer(selector);
    // A dropdown's choices can depend on other answers, so read them afresh next time.
    else state.choices.delete(selector);
  } else if (btn.dataset.act === "option") {
    const choices = choicesFor(field);
    if (!choices?.options) return;
    const { value } = btn.dataset;
    let picked = pickedIn(state.drafts.get(selector) || "", choices);
    if (!choices.multi) picked = [value];
    else picked = picked.includes(value) ? picked.filter((p) => p !== value) : [...picked, value];
    state.drafts.set(selector, picked.join("\n"));
    for (const o of item.querySelectorAll(".option")) {
      const on = picked.includes(o.dataset.value);
      o.classList.toggle("active", on);
      o.setAttribute("aria-pressed", String(on));
    }
  } else if (btn.dataset.act === "save") {
    safeAsync(saveAndFill)(field, item, btn);
  } else if (btn.dataset.act === "delete-saved") {
    const source = answerSource(field);
    if (source?.from === "saved") safeAsync(deleteSavedAnswer)(source.doc, btn, selector);
  } else if (btn.dataset.act === "edit-profile") {
    openAppPath("/profile");
  }
}

/** Fill the field now, and remember the answer for the next application. */
async function saveAndFill(field, item, btn) {
  const { selector } = field;
  const choices = choicesFor(field);
  const draft = state.drafts.get(selector) || "";
  const search = item.querySelector(".option-search");
  // Some lists (schools, cities) only hold a first page until you search them.
  const typed = search && !item.querySelector(".option:not(.hidden)") ? search.value : "";
  const text = (choices?.options?.length ? typed || pickedIn(draft, choices).join("\n") : item.querySelector("textarea")?.value || "").trim();
  if (!text) {
    focusAnswer(selector);
    return;
  }
  clearMessages();
  btn.disabled = true;
  btn.textContent = "Saving…";

  // Editing an answer that came from a saved one changes that saved answer.
  const source = answerSource(field);
  const savedId = source?.from === "saved" ? source.doc.id : undefined;
  const { filled, error } = await fillOnPage([{ selector, label: field.label, text }]);
  if (filled) field.currentValue = text;
  const saveError = await saveAnswer(field.label, text, savedId);

  state.drafts.delete(selector);
  if (filled) state.openDrawers.delete(selector);
  else state.drafts.set(selector, text);
  renderFields();

  if (error) showError(error);
  else if (!filled) showError(`Couldn't fill "${fieldLabel(field.label)}". ${state.fillState.get(selector)?.reason || "Copy your answer in by hand"}.`);
  if (saveError) showError(`${filled ? "Filled, but the" : "The"} answer wasn't saved to Tailr: ${saveError}`);
  else if (filled) toast("Filled and saved");
}

/**
 * Save an answer in Tailr: update the saved answer `id`, or this board's answer
 * to the same question, or add a new one.
 * @returns {Promise<string|null>} an error message, or null when saved
 */
function saveAnswer(question, templateAnswer, id) {
  return editSavedAnswers([{ type: "upsert", id, question, templateAnswer, source: state.scraped?.site || "" }]);
}

/**
 * Change saved answers in the app (not just this sidebar's copy). The app's
 * list comes back and replaces the local one, which also clears answers that
 * were deleted in the app since the last sync.
 * @returns {Promise<string|null>} an error message, or null when saved
 */
async function editSavedAnswers(ops) {
  const response = await sendToBackground({ type: "EDIT_SAVED_ANSWERS", payload: { appUrl: state.settings.appUrl, ops } });
  if (!response || response.error) return response?.error || "Tailr didn't respond.";
  const docs = Array.isArray(response.applicationAnswerDocs) ? response.applicationAnswerDocs : [];
  state.settings.applicationAnswerDocs = docs;
  await chrome.storage.local.set({ applicationAnswerDocs: docs }).catch(() => {});
  renderFields();
  return null;
}

async function deleteSavedAnswer(doc, btn, selector) {
  clearMessages();
  btn.disabled = true;
  btn.textContent = "Deleting…";
  const error = await editSavedAnswers([{ type: "delete", id: doc.id }]);
  if (error) {
    btn.disabled = false;
    btn.textContent = "Delete";
    showError(`The answer wasn't deleted: ${error}`);
    return;
  }
  if (selector) {
    state.openDrawers.delete(selector);
    state.drafts.delete(selector);
    renderFields();
  }
  toast(selector ? "Deleted. The form keeps what's in it." : "Deleted");
}

// ─── Autofill ─────────────────────────────────────────────────────────────────

const MAX_FILL_PASSES = 4;
const SYNC_WAIT_MS = 2000;
/** Autofill re-syncs first when the last sync is older than this so new uploads take effect right away. */
const AUTOFILL_FRESH_SYNC_MS = 3_000;

/** Fill answers on the page and record what actually happened to each one. */
async function fillOnPage(answers) {
  if (!answers.length) return { filled: 0, error: null };
  const response = await sendToContent({ type: "AUTOFILL", answers });
  if (!response || response.error) return { filled: 0, error: response?.error || "The page didn't respond. Reload it and try again." };
  const done = new Set(response.filledSelectors || []);
  for (const { selector } of answers) {
    state.fillState.set(selector, done.has(selector) ? { filled: true } : { filled: false, reason: response.reasons?.[selector] || "Couldn't fill this field" });
  }
  return { filled: done.size, error: null, tracker: response.tracker };
}

async function handleHeroAutofill() {
  if (state.busy) return;
  clearMessages();

  if (!hasProfile() && !state.settings.applicationAnswerDocs.length) {
    askToConnect();
    return;
  }

  setAutofillBusy(true, "Reading the form…");
  const tried = new Set();
  let filled = 0;
  let failure = null;
  let found = false;
  let attach = null;
  let workEntries = 0;
  let sectionEntries = null;
  let tracker = null;
  try {
    // Sync first so a newly uploaded Word PDF or primary-resume switch takes effect immediately.
    if (Date.now() - state.lastSyncAt > AUTOFILL_FRESH_SYNC_MS) {
      await Promise.race([connectAndSync({ silent: true }).catch(() => {}), new Promise((r) => setTimeout(r, SYNC_WAIT_MS))]);
    }
    // Start the primary résumé PDF after sync; usually ready (or stored) before it's needed.
    if ((state.scraped?.resumeFileInputs || []).some((i) => !i.attached)) savedResumePdf(primaryResume());
    // Answers can reveal more questions, so look again until nothing new appears.
    for (let pass = 0; pass < MAX_FILL_PASSES && !failure && !state.stopRequested; pass++) {
      if (!(await rescan())) return;
      found ||= state.scraped.fields.length > 0;
      // The résumé first: some boards read it and fill fields from it.
      if (!attach && !state.stopRequested) {
        attach = await attachResumeIfNeeded();
        if (attach) found = true;
      }
      // Work history goes in as whole entries (company, title, dates, "current"),
      // adding one per job, the way the applicant would type it.
      if (pass === 0 && !state.stopRequested && experiencesNewestFirst().length) {
        setText("autofill-progress-text", "Filling work experience…");
        const work = await sendToContent({ type: "FILL_WORK_EXPERIENCE", experiences: experiencesNewestFirst(), auto: true }).catch(() => null);
        if (work?.filled) {
          workEntries = work.filled;
          if (!(await rescan())) return;
        }
      }
      // Then education, websites and skills, entry by entry from the active primary résumé.
      const sectionProfile = effectiveProfile();
      if (pass === 0 && !state.stopRequested && sectionProfile) {
        setText("autofill-progress-text", "Filling education, websites and skills…");
        const more = await sendToContent({ type: "FILL_PROFILE_SECTIONS", profile: sectionProfile }).catch(() => null);
        if (more && (more.education || more.websites || more.skills)) {
          sectionEntries = more;
          if (!(await rescan())) return;
        }
      }
      const todo = state.scraped.fields.flatMap((f) => {
        // Never overwrite what's already in the form, or retry what it refused.
        if (f.currentValue || tried.has(`${f.selector}|${f.label}`)) return [];
        const text = answerFor(f);
        return text ? [{ selector: f.selector, label: f.label, text }] : [];
      });
      if (!todo.length) break;

      for (const [i, answer] of todo.entries()) {
        if (state.stopRequested) break;
        setText("autofill-progress-text", `Filling ${i + 1} of ${todo.length}: ${fieldLabel(answer.label)}`);
        tried.add(`${answer.selector}|${answer.label}`);
        const result = await fillOnPage([answer]);
        if (result.error) { failure = result.error; break; }
        filled += result.filled;
        if (result.tracker?.applicationId) tracker = result.tracker;
      }
      await new Promise((r) => setTimeout(r, 400)); // let the form react
    }
    if (!failure && tried.size) await rescan();
  } finally {
    const stopped = state.stopRequested;
    setAutofillBusy(false);
    renderFields();
    const fields = state.scraped?.fields || [];
    const left = fields.filter((f) => !f.currentValue && !state.fillState.get(f.selector)?.filled).length;
    const skipped = left ? ` Skipped ${left} with no stored answer or no match.` : "";
    if (failure) showError(failure);
    if (attach?.error) showError(attach.error);
    const attached = attach?.attached ? ` Attached ${attach.attached}.` : "";
    const work = workEntries ? ` Added ${workEntries} job${workEntries === 1 ? "" : "s"} to work experience.` : "";
    const n = (count, one) => (count ? `${count} ${one}${count === 1 ? "" : "s"}` : "");
    const extra = [n(sectionEntries?.education, "school"), n(sectionEntries?.websites, "website"), n(sectionEntries?.skills, "skill")].filter(Boolean);
    const more = extra.length ? ` Added ${extra.join(", ")}.` : "";
    const logged = tracker?.applicationId ? " Logged to Applications." : "";
    if (filled || attached || work || more) showSuccess(`${stopped ? "Stopped. " : ""}${filled ? `Filled ${filled} field${filled === 1 ? "" : "s"}.` : ""}${work}${more}${attached}${logged}${skipped} Check everything before you submit.`.replace(/^ /, ""));
    else if (stopped) setScanStatus("Stopped.");
    else if (found && !failure) setScanStatus(left ? `Nothing new to fill.${skipped}` : "Every field here already has an answer.");
  }
  if (!found && !failure && $("af-error").classList.contains("hidden")) {
    showError("No form fields found on this page. Open the application form, then try again.");
  }
}

function setAutofillBusy(busy, message = "") {
  state.busy = busy;
  state.stopRequested = false;
  $("btn-hero-autofill").disabled = busy;
  $("btn-hero-autofill").classList.toggle("hidden", busy);
  $("btn-stop-autofill").classList.toggle("hidden", !busy);
  $("btn-stop-autofill").disabled = false;
  $("autofill-progress").classList.toggle("hidden", !busy);
  setText("autofill-progress-text", message);
  setText("btn-hero-text", state.fillState.size ? "Autofill again" : "Autofill this page");
}

function handleStop() {
  state.stopRequested = true;
  $("btn-stop-autofill").disabled = true;
  setText("autofill-progress-text", "Stopping…");
}

/** Active résumé jobs as an application lists them: newest first. */
function experiencesNewestFirst() {
  return [...(effectiveProfile()?.experience || [])].sort((a, b) => entryRecency(b) - entryRecency(a));
}

async function handleFillWorkExperience() {
  clearMessages();
  const experiences = experiencesNewestFirst();
  if (!experiences.length) {
    showError("Your profile has no work experience yet. Add it in Tailr, then refresh your profile.");
    return;
  }
  const btn = $("btn-fill-experience");
  btn.disabled = true;
  btn.textContent = "Filling work experience…";
  try {
    const response = await sendToContent({ type: "FILL_WORK_EXPERIENCE", experiences });
    if (!response || response.error) {
      showError(response?.error || "The page didn't respond. Reload it and try again.");
    } else if (response.filled > 0) {
      showSuccess(`Filled ${response.filled} work experience entr${response.filled === 1 ? "y" : "ies"}. Check dates and dropdowns before you submit.`);
    } else {
      showError("This page has no work experience section Tailr can fill.");
    }
  } finally {
    btn.disabled = false;
    btn.textContent = "Fill work experience from profile";
  }
}

// ─── Keywords ─────────────────────────────────────────────────────────────────

/** Résumé entries keep at most this many bullets (matches the app's tailoring). */
const RESUME_BULLETS_PER_ENTRY = 3;
const UNTAILORED_EXPERIENCES = 4;
const UNTAILORED_PROJECTS = 2;

/** Newest first: "Present" beats any date, then the end (or start) date. */
function entryRecency(entry) {
  const end = String(entry.end || "").trim();
  if (/^(present|current|now)$/i.test(end)) return Number.MAX_SAFE_INTEGER;
  for (const raw of [end, entry.start]) {
    const t = Date.parse(raw || "") || Date.parse(`1 ${raw}`);
    if (Number.isFinite(t)) return t;
    const year = String(raw || "").match(/\b(19|20)\d{2}\b/)?.[0];
    if (year) return Date.UTC(Number(year), 0);
  }
  return 0;
}

/** A profile cut down to what one résumé shows: chosen entries, their bullets, no summary. */
function resumeView(profile, experience, projects) {
  return { ...profile, summary: "", experience, projects };
}

/** What an untailored résumé would show: newest roles and projects, as written. */
function untailoredResume(profile) {
  const newest = (list, n) => [...(list || [])].sort((a, b) => entryRecency(b) - entryRecency(a)).slice(0, n)
    .map((e) => ({ ...e, bullets: (e.bullets || []).slice(0, RESUME_BULLETS_PER_ENTRY) }));
  return resumeView(profile, newest(profile.experience, UNTAILORED_EXPERIENCES), newest(profile.projects, UNTAILORED_PROJECTS));
}

/** Exactly what the tailored PDF contains, when there is one. */
function tailoredResume() {
  const r = state.lastResumeOptimize;
  const profile = r?.profile || effectiveProfile();
  if (!r || !profile) return null;
  const pick = (entries, ids, kind, rewritten) => (ids || [])
    .map((id) => (entries || []).find((e) => e.id === id))
    .filter(Boolean)
    .map((e) => ({ ...e, bullets: r.keptBullets?.[kind]?.[e.id] ?? rewritten?.[e.id] ?? e.bullets }));
  return resumeView(profile,
    pick(profile.experience, r.selectedExperienceIds, "experience", r.experienceBulletsById),
    pick(profile.projects, r.selectedProjectIds, "projects", r.projectBulletsById));
}

/** Scores for this job: the active primary résumé/profile, an untailored version and the tailored one. */
function keywordScores(jd) {
  const profile = effectiveProfile();
  const match = (p) => TailrKeywords.matchJdKeywords(jd, p);
  const full = match(profile);
  if (!profile || full.score === null) return { full };
  const tailored = tailoredResume();
  return { full, before: match(untailoredResume(profile)), after: tailored ? match(tailored) : null };
}

const pct = (n) => (n === null || n === undefined ? "–" : `${n}%`);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const verdict = (score) => (score >= 70 ? "Strong match" : score >= 40 ? "Partial match" : "Low match");

function renderKeywords() {
  const jd = currentJd();
  const connected = hasProfile();
  const { full, before, after } = keywordScores(jd);
  const { keywords } = full;
  const scored = full.score !== null && connected;
  // The résumé is what an employer sees, so it leads once one exists.
  const source = after && state.kwSource !== "profile" ? "resume" : "profile";
  const shown = source === "resume" ? after : full;

  $("kw-ring").style.setProperty("--value", scored ? shown.score : 0);
  setText("kw-gauge-score", scored ? pct(shown.score) : "–");
  setText("tab-score", scored ? pct(after ? after.score : full.score) : "");
  $("tab-score").classList.toggle("hidden", !scored);

  setText("kw-eyebrow", !scored ? "Keyword match" : source === "resume" ? "Tailored résumé" : "Your whole profile");
  setText("kw-headline", !jd.trim()
    ? "No job description yet"
    : !keywords.length
      ? "No known keywords in this posting"
      : !connected ? plural(keywords.length, "keyword") + " in this posting" : verdict(shown.score));
  setText("kw-tip-text", !jd.trim()
    ? "Open a job posting to compare it with your profile."
    : !keywords.length
      ? "The page may not have loaded fully. Try scanning it again."
      : !connected
        ? "Connect your profile to see which ones you cover."
        : source === "resume"
          ? `The tailored PDF shows ${shown.matched.length} of ${plural(keywords.length, "keyword")}.`
          : `Your profile shows ${shown.matched.length} of ${plural(keywords.length, "keyword")}, the most any résumé from it can reach.`);

  // Switch between the tailored résumé and the whole profile, once there is a résumé.
  $("kw-compare").classList.toggle("hidden", !scored || !after);
  for (const [id, src] of [["kw-src-resume", "resume"], ["kw-src-profile", "profile"]]) {
    $(id).classList.toggle("hidden", !after);
    $(id).setAttribute("aria-pressed", String(source === src));
  }

  const group = (heading, terms, cls, hint = "") =>
    terms.length
      ? `<div class="group"><div class="group-head"><h2>${heading}</h2><span class="count">${terms.length}</span></div>${hint ? `<p class="hint">${hint}</p>` : ""}<div class="kw-list">${terms.map((t) => `<span class="kw ${cls}">${esc(t)}</span>`).join("")}</div></div>`
      : "";
  if (!connected) {
    $("kw-grid").innerHTML = group("In this posting", keywords, "kw-missing");
  } else if (source === "resume") {
    const onPage = new Set(after.matched);
    $("kw-grid").innerHTML =
      group("On your résumé", after.matched, "kw-matched") +
      group("In your profile, not on this résumé", full.matched.filter((t) => !onPage.has(t)), "kw-left",
        "Your profile shows these, but the entries chosen for this job don't. Swap an entry in the résumé editor if one fits better.") +
      group("Missing from your profile", full.missing, "kw-missing", "Add the ones you have real experience with.");
  } else {
    $("kw-grid").innerHTML =
      group("Missing from your profile", full.missing, "kw-missing", "Add the ones you have real experience with.") +
      group("In your profile", full.matched, "kw-matched");
  }

  renderResumeScore(scored ? { before, after, full } : null);
}

/** The Autofill tab's résumé card: one line for the job, then the tailored result. */
function renderResumeScore(scores) {
  const value = scores ? (scores.after ?? scores.full).score : null;
  $("af-ring").style.setProperty("--value", value ?? 0);
  setText("score-donut-text", pct(value));
  const jd = currentJd();
  setText("score-widget-label", !jd.trim() ? "No job description yet" : !scores ? "Keyword match" : scores.after ? `Tailored résumé: ${verdict(value).toLowerCase()}` : `Profile: ${verdict(value).toLowerCase()}`);
  setText("score-widget-sub", !jd.trim()
    ? "Open the job posting to compare it"
    : !scores ? "Connect your profile to compare it"
      : scores.after ? `Up from ${pct(scores.before.score)} before tailoring. See keywords`
        : `An untailored résumé would score ${pct(scores.before.score)}. See keywords`);
  const tailored = Boolean(scores?.after);
  $("ro-match").classList.toggle("hidden", !tailored);
  if (tailored) {
    const gain = scores.after.score - scores.before.score;
    setText("ro-match-text", `Keyword match ${pct(scores.before.score)} → ${pct(scores.after.score)}`);
    setText("ro-match-delta", gain > 0 ? `+${gain}` : gain < 0 ? String(gain) : "±0");
    $("ro-match-delta").classList.toggle("up", gain > 0);
    $("ro-match").classList.toggle("down", gain < 0);
  }
}

// ─── Settings ─────────────────────────────────────────────────────────────────

// Fresh installs start empty; never autofill an unrelated sample identity.
const DEFAULT_STANDALONE_PROFILE = {
  name: "", email: "", phone: "", location: "", links: [], summary: "",
  education: [], experience: [], projects: [], skills: [], skillCategories: [],
};

const effectiveProfile = () => TailrResumeProfile.effectiveProfileForResume(state.settings.profile, primaryResume());

const hasProfile = () => Boolean(effectiveProfile()?.name?.trim());

function normalizeOllamaBaseUrl(url) {
  return (url || "http://127.0.0.1:11434").trim().replace(/\/$/, "").replace(/^http:\/\/localhost/i, "http://127.0.0.1");
}

// Copy of AI_PROVIDER_IDS in app/lib/ai-providers.ts.
const AI_PROVIDER_IDS = ["gemini", "anthropic", "openai", "xai", "mistral", "deepseek", "groq", "openrouter",
  "together", "fireworks", "cerebras", "huggingface", "openai-compatible", "ollama"];

function aiSettings(from) {
  const record = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
  return {
    aiProvider: AI_PROVIDER_IDS.includes(from?.aiProvider) ? from.aiProvider : "gemini",
    aiProviderKeys: record(from?.aiProviderKeys),
    aiProviderModels: record(from?.aiProviderModels),
    openAiCompatibleBaseUrl: (from?.openAiCompatibleBaseUrl || "").trim(),
    groqApiKey: (from?.groqApiKey || "").trim(),
    groqModel: (from?.groqModel || "openai/gpt-oss-120b").trim(),
    anthropicApiKey: (from?.anthropicApiKey || "").trim(),
    anthropicModel: (from?.anthropicModel || "claude-opus-5-5").trim(),
    geminiApiKey: (from?.geminiApiKey || "").trim(),
    ollamaBaseUrl: normalizeOllamaBaseUrl(from?.ollamaBaseUrl),
    ollamaModel: (from?.ollamaModel || "llama3.2").trim(),
  };
}

async function loadSettings() {
  const stored = await chrome.storage.local.get([
    "appUrl", "aiProvider", "geminiApiKey", "groqApiKey", "groqModel", "anthropicApiKey", "anthropicModel", "ollamaBaseUrl", "ollamaModel",
    "aiProviderKeys", "aiProviderModels", "openAiCompatibleBaseUrl",
    "skillsMd", "personalContext", "profile", "applicationAnswerDocs", "resumes", "primaryResumeId", "coverLetterTemplate",
    "autoLogApplications",
  ]);
  state.settings = {
    ...aiSettings(stored),
    appUrl: stored.appUrl || DEFAULT_APP_URL,
    skillsMd: stored.skillsMd || "",
    personalContext: stored.personalContext || "",
    profile: stored.profile || DEFAULT_STANDALONE_PROFILE,
    applicationAnswerDocs: Array.isArray(stored.applicationAnswerDocs) ? stored.applicationAnswerDocs : [],
    resumes: Array.isArray(stored.resumes) ? stored.resumes : [],
    primaryResumeId: stored.primaryResumeId || "",
    coverLetterTemplate: stored.coverLetterTemplate || "",
  };
  // Self-ID answers used to be kept here as well; they're saved answers now.
  chrome.storage.local.remove("demographics").catch(() => {});
  $("inp-app-url").value = state.settings.appUrl;
  $("inp-app-url").placeholder = DEFAULT_APP_URL;

  const autoLogChk = $("chk-auto-log-applications");
  if (autoLogChk) autoLogChk.checked = stored.autoLogApplications !== false;

  renderAiAppSites().catch(() => {});
}

function askToConnect() {
  showView("settings");
  showError("No profile synced yet. Connect to Tailr first.");
}

function setConnectStatus(text, kind = "") {
  const el = $("connect-status");
  el.textContent = text;
  el.className = `status-line ${kind}`;
}

function renderConnectionNotice() {
  const signedOut = state.session.status === "signed-out";
  $("signed-out").classList.toggle("hidden", !signedOut);
  $("signed-out-sub").textContent = hasProfile()
    ? `Autofill keeps using the profile from your last sync (${effectiveProfile()?.name || state.settings.profile?.name}). Sign in to refresh it and save answers.`
    : "Sign in to Tailr to sync your profile, then autofill can use it.";
  $("not-connected").classList.toggle("hidden", signedOut || hasProfile() || state.view === "settings");
}

// ─── App sign-in ──────────────────────────────────────────────────────────────

const initials = (name, email) => {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  const letters = words.length ? words[0][0] + (words.length > 1 ? words[words.length - 1][0] : "") : String(email || "?")[0];
  return letters.toUpperCase();
};

/** Ask the app (through background.js) who is signed in; resync when that changes. */
async function checkSession({ sync = true } = {}) {
  const previous = state.session;
  const response = await sendToBackground({ type: "APP_SESSION", appUrl: state.settings.appUrl });
  state.session = response?.status ? response : { status: "offline" };
  renderAccount();
  renderConnectionNotice();
  const now = state.session;
  const cameIn = now.status === "signed-in" && (previous.status !== "signed-in" || previous.user?.id !== now.user.id);
  if (sync && cameIn && previous.status !== "unknown") {
    if (await connectAndSync({ silent: true }).catch(() => false)) toast(`Signed in as ${now.user.name || now.user.email}`);
  }
  return now;
}

let sessionTimer = null;
function watchSession() {
  const recheck = () => { if (document.visibilityState === "visible") checkSession().catch(() => {}); };
  window.addEventListener("focus", recheck);
  document.addEventListener("visibilitychange", recheck);
  clearInterval(sessionTimer);
  sessionTimer = setInterval(() => {
    if (state.session.status !== "signed-in" && document.visibilityState === "visible") checkSession().catch(() => {});
  }, SESSION_RECHECK_MS);
}

function renderAccount() {
  const { status, user } = state.session;
  const chip = $("account");
  chip.classList.toggle("hidden", status === "unknown");
  chip.dataset.status = status;
  const label = $("account-label");
  const avatar = $("account-avatar");
  if (status === "signed-in") {
    avatar.textContent = initials(user.name, user.email);
    label.textContent = "";
    chip.title = `Signed in as ${user.name || user.email}${user.name && user.email ? ` (${user.email})` : ""}`;
  } else {
    avatar.textContent = "";
    label.textContent = status === "signed-out" ? "Sign in" : "Offline";
    chip.title = status === "signed-out" ? "Sign in to Tailr" : `Can't reach Tailr at ${state.settings.appUrl}`;
  }
  chip.setAttribute("aria-label", chip.title);

  const line = $("account-line");
  line.className = `account-line ${status}`;
  line.innerHTML = status === "signed-in"
    ? `<span class="account-dot"></span><span>Signed in as <strong>${esc(user.name || user.email)}</strong>${user.name && user.email ? ` <span class="muted">${esc(user.email)}</span>` : ""}</span>`
    : status === "signed-out"
      ? `<span class="account-dot"></span><span>Not signed in to Tailr in this browser.</span>`
      : status === "offline"
        ? `<span class="account-dot"></span><span>Can't reach Tailr right now.</span>`
        : "";
}

function openSignIn() {
  openAppPath("/login");
}

/** Accepts "localhost:3000" as well as a full URL. */
function parseAppUrl(raw) {
  const value = raw.trim() || DEFAULT_APP_URL;
  const withScheme = /^https?:\/\//i.test(value) ? value : `${/^(localhost|127\.)/i.test(value) ? "http" : "https"}://${value}`;
  try {
    const url = new URL(withScheme);
    // Your profile and session cookie would travel unencrypted over plain http.
    if (url.protocol === "http:" && !["localhost", "127.0.0.1"].includes(url.hostname)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

async function connectAndSync({ silent }) {
  const appUrl = silent ? state.settings.appUrl : parseAppUrl($("inp-app-url").value);
  if (!appUrl) {
    setConnectStatus(`Use the app's https:// address, for example ${DEFAULT_APP_URL}.`, "bad");
    return false;
  }
  state.lastSyncAt = Date.now();
  const buttons = [$("btn-connect"), $("btn-refresh-profile")];
  if (!silent) {
    setConnectStatus("Connecting…");
    buttons.forEach((b) => { b.disabled = true; });
  }

  const response = await sendToBackground({ type: "SYNC_PROFILE", appUrl });
  if (!silent) buttons.forEach((b) => { b.disabled = false; });

  if (!response || response.error) {
    if (/sign in|not logged in/i.test(response?.error || "")) checkSession({ sync: false }).catch(() => {});
    const reason = /failed to fetch|networkerror/i.test(response?.error || "")
      ? `Can't reach Tailr at ${appUrl}. Check that the app is running.`
      : response?.error || "Tailr didn't respond.";
    setConnectStatus(hasProfile() ? `${reason} Using the profile from your last sync.` : reason, "bad");
    if (!silent && state.view !== "settings") showError(reason);
    return false;
  }

  const { profile, settings, applicationAnswerDocs, resumes, coverLetterTemplate } = response;
  const synced = {
    ...aiSettings(settings),
    appUrl,
    skillsMd: settings?.skillsMd || "",
    personalContext: settings?.personalContext || "",
    aiPrompts: settings?.aiPrompts && typeof settings.aiPrompts === "object" ? settings.aiPrompts : {},
    profile: profile || DEFAULT_STANDALONE_PROFILE,
    applicationAnswerDocs: Array.isArray(applicationAnswerDocs) ? applicationAnswerDocs : [],
    resumes: Array.isArray(resumes) ? resumes : [],
    primaryResumeId: settings?.primaryResumeId || "",
    coverLetterTemplate: coverLetterTemplate || "",
  };
  // Built PDFs are keyed by the profile they show, so a changed profile simply misses.
  state.settings = synced;
  await chrome.storage.local.set(synced).catch(() => {});
  if (!silent) $("inp-app-url").value = appUrl;

  if (!silent) clearMessages();
  renderConnectionNotice();
  renderFields();
  renderKeywords();
  renderProfile();
  renderAttachChoice();
  if (!silent || state.session.status !== "signed-in") checkSession({ sync: false }).catch(() => {});
  setConnectStatus(hasProfile() ? `Connected as ${effectiveProfile()?.name || state.settings.profile?.name}.` : "Connected, but your Tailr profile has no name yet. Fill it in, then refresh.", hasProfile() ? "ok" : "bad");
  return true;
}

async function handleRefreshProfile() {
  clearMessages();
  if (await connectAndSync({ silent: false })) toast("Profile refreshed");
}

// ─── Views and events ─────────────────────────────────────────────────────────

function showView(view) {
  state.view = view;
  if (view !== "settings") state.lastTab = view;
  for (const name of VIEWS) {
    $(`view-${name}`).classList.toggle("hidden", name !== view);
    const tab = $(`tab-${name}`);
    tab?.classList.toggle("active", name === view);
    tab?.setAttribute("aria-selected", String(name === view));
  }
  $("job-bar").classList.toggle("hidden", view !== "autofill" && view !== "keywords");
  $("btn-toggle-view").classList.toggle("active", view === "settings");
  $("btn-toggle-view").setAttribute("aria-pressed", String(view === "settings"));
  renderConnectionNotice();
  $("scroller").scrollTop = 0;
}

function bindEvents() {
  on("btn-close-overlay", "click", () => window.parent.postMessage({ type: "RO_CLOSE" }, "*"));
  on("btn-toggle-view", "click", () => {
    const next = state.view === "settings" ? state.lastTab : "settings";
    showView(next);
    if (next === "settings") renderBridgeStatus().catch(() => {});
  });
  on("btn-open-settings", "click", () => showView("settings"));
  on("btn-sign-in", "click", openSignIn);
  on("account", "click", () => (state.session.status === "signed-out" ? openSignIn() : showView("settings")));
  for (const name of ["autofill", "keywords", "profile"]) {
    on(`tab-${name}`, "click", () => { clearMessages(); showView(name); });
  }

  // Settings tab: job tracker link and off-switch for auto-logging applications.
  on("btn-job-tracker", "click", () => openAppPath("/applications"));
  on("chk-auto-log-applications", "change", (e) => {
    chrome.storage.local.set({ autoLogApplications: e.target.checked }).catch(() => {});
  });

  on("btn-questions-rescan", "click", safeAsync(handleRescan));
  on("btn-hero-autofill", "click", safeAsync(handleHeroAutofill));
  on("btn-next-page", "click", safeAsync(handleNextPage));
  on("btn-stop-autofill", "click", handleStop);
  on("btn-fill-experience", "click", safeAsync(handleFillWorkExperience));
  on("af-questions-list", "click", handleFieldClick);
  on("af-questions-list", "input", handleFieldInput);

  on("score-widget", "click", () => showView("keywords"));
  on("ro-match", "click", () => { state.kwSource = "resume"; renderKeywords(); showView("keywords"); });
  on("kw-src-resume", "click", () => { state.kwSource = "resume"; renderKeywords(); });
  on("kw-src-profile", "click", () => { state.kwSource = "profile"; renderKeywords(); });
  on("btn-optimize-resume-ext", "click", safeAsync(handleTailorResume));
  on("btn-tailor-resume-big", "click", safeAsync(handleTailorResume));
  on("btn-attach-tailored-resume", "click", safeAsync(handleAttachTailoredResume));
  on("btn-view-pdf-tab", "click", () => {
    if (state.resumePdfObjectUrl) chrome.tabs.create({ url: state.resumePdfObjectUrl });
  });

  on("af-resume-selector", "click", () => openAppPath("/resume-builder"));
  on("btn-cl-generate", "click", safeAsync(handleWriteCoverLetter));
  on("btn-cl-attach", "click", safeAsync(handleAttachCoverLetter));
  on("btn-cl-copy", "click", () => navigator.clipboard.writeText($("cl-text").value).then(() => toast("Copied")).catch(() => {}));
  on("cl-text", "input", (e) => { if (state.coverLetter) state.coverLetter.text = e.target.value; });

  on("btn-open-app-resume", "click", () => openAppPath("/optimize/resume"));
  // The job goes in the URL fragment, which the browser never sends to a server.
  on("btn-cover-letter", "click", () => {
    const jd = currentJd().trim();
    openAppPath("/optimize/cover-letter" + (jd ? `#jd=${encodeURIComponent(jd)}` : ""));
  });
  on("btn-answers", "click", () => openAppPath("/application-questions"));
  on("btn-edit-profile", "click", () => openAppPath("/profile"));
  on("btn-open-app", "click", () => openAppPath("/"));

  on("btn-refresh-profile", "click", safeAsync(handleRefreshProfile));
  on("btn-connect", "click", safeAsync(() => connectAndSync({ silent: false })));
  on("inp-app-url", "keydown", (e) => {
    if (e.key === "Enter") $("btn-connect").click();
  });
  on("profile-body", "click", safeAsync(handleCopy));
  on("btn-mcp-allow", "click", safeAsync(toggleThisSiteForAiApps));
  on("mcp-sites", "click", safeAsync(handleAiAppSiteClick));
  on("btn-mcp-copy", "click", safeAsync(async () => {
    await navigator.clipboard.writeText(bridgeSetupCommand());
    toast("Copied");
  }));
  on("mcp-allow-submit", "change", safeAsync(async (e) => {
    await chrome.storage.local.set({ mcpAllowSubmit: e.target.checked });
    toast(e.target.checked ? "AI apps can now submit applications" : "AI apps will stop at a filled form");
    await renderApplying();
  }));
  on("mcp-submit-limit", "change", safeAsync(async (e) => {
    const value = Math.min(100, Math.max(1, Math.round(Number(e.target.value)) || SUBMIT_LIMIT_DEFAULT));
    await chrome.storage.local.set({ mcpSubmitDailyLimit: value });
    e.target.value = String(value);
    toast(`Limit: ${value} a day`);
  }));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes.mcpApplications || changes.mcpAllowSubmit)) renderApplying().catch(() => {});
    if (area === "local" && changes.mcpBatchRun) renderBatchBoard().catch(() => {});
  });
  on("btn-batch-clear", "click", safeAsync(async () => {
    await chrome.storage.local.remove("mcpBatchRun");
    await renderBatchBoard();
  }));
  on("batch-list", "click", safeAsync(async (e) => {
    const row = e.target.closest("[data-tab-id]");
    const tabId = Number(row?.dataset.tabId);
    if (Number.isInteger(tabId) && tabId > 0) {
      await chrome.tabs.update(tabId, { active: true }).catch(() => {});
    }
  }));
  on("mcp-any-tab", "change", safeAsync(async (e) => {
    await chrome.storage.local.set({ mcpAnyTab: e.target.checked });
    toast(e.target.checked ? "AI apps can use any tab" : "AI apps can use job pages only");
  }));
}

// ─── AI apps (MCP bridge) ─────────────────────────────────────────────────────

/** The page this sidebar sits on (it's a frame inside that page). */
function pageHost() {
  try { return new URL(location.ancestorOrigins?.[0] || document.referrer).hostname; } catch { return ""; }
}

async function renderAiAppSites() {
  const { mcpAllowedSites, mcpAnyTab } = await chrome.storage.local.get(["mcpAllowedSites", "mcpAnyTab"]);
  const sites = Array.isArray(mcpAllowedSites) ? mcpAllowedSites : [];
  const host = pageHost();
  const here = $("mcp-this-site");
  const btn = $("btn-mcp-allow");
  if (here) here.textContent = host ? `This site: ${host}` : "";
  if (btn) {
    btn.hidden = !host;
    btn.textContent = sites.includes(host) ? "Remove this site" : "Allow this site";
  }
  const list = $("mcp-sites");
  if (list) {
    list.innerHTML = sites.map((site) =>
      `<li class="input-row"><span class="hint wrap">${esc(site)}</span><button type="button" class="link-btn" data-remove-site="${esc(site)}">Remove</button></li>`).join("");
  }
  const any = $("mcp-any-tab");
  if (any) any.checked = mcpAnyTab === true;
  const cmd = $("mcp-setup-cmd");
  if (cmd) cmd.value = bridgeSetupCommand();
  await Promise.all([renderApplying(), renderBridgeStatus()]);
}

const BATCH_STAGE_LABEL = {
  queued: "Queued",
  opening: "Opening",
  applying: "Clicking Apply",
  autofilling: "Autofilling",
  tailoring: "Tailoring",
  building_pdf: "Building PDF",
  attaching: "Attaching",
  ready: "Ready",
  already_applied: "Already applied",
  failed: "Failed",
};
const BATCH_ACTIVE_STAGES = new Set(["queued", "opening", "applying", "autofilling", "tailoring", "building_pdf", "attaching"]);

async function renderBatchBoard() {
  const board = $("batch-board");
  const list = $("batch-list");
  if (!board || !list) return;
  const { mcpBatchRun } = await chrome.storage.local.get("mcpBatchRun");
  const items = Array.isArray(mcpBatchRun?.items) ? mcpBatchRun.items : [];
  board.classList.toggle("hidden", !items.length);
  if (!items.length) return;

  const ready = items.filter((i) => i.stage === "ready" || i.stage === "already_applied").length;
  const active = items.some((i) => BATCH_ACTIVE_STAGES.has(i.stage));
  const secs = mcpBatchRun.finishedAt && mcpBatchRun.startedAt
    ? `${Math.max(1, Math.round((mcpBatchRun.finishedAt - mcpBatchRun.startedAt) / 1000))}s`
    : "";
  setText("batch-summary", active ? `${ready} of ${items.length} ready…` : `${ready} of ${items.length} ready${secs ? ` · ${secs}` : ""}`);

  list.innerHTML = items.map((item) => {
    const isActive = BATCH_ACTIVE_STAGES.has(item.stage);
    const pillClass = item.stage === "ready" ? "ready" : item.stage === "failed" ? "failed" : isActive ? "active" : "";
    const pillBody = isActive
      ? `<span class="spinner" aria-hidden="true"></span>${esc(BATCH_STAGE_LABEL[item.stage] || item.stage)}`
      : item.stage === "ready"
        ? `${icon("check")}${esc(BATCH_STAGE_LABEL.ready)}`
        : esc(BATCH_STAGE_LABEL[item.stage] || item.stage);
    const details = item.stage === "failed"
      ? item.error || "Could not prepare"
      : [
          item.company || "",
          item.fieldsFilled ? `${item.fieldsFilled} filled` : "",
          item.resumeTailored ? "tailored PDF" : item.resumeAttached ? "primary PDF" : "",
          item.openCount ? `${item.openCount} open` : "",
        ].filter(Boolean).join(" · ");
    const tabAttr = item.tabId ? ` data-tab-id="${esc(item.tabId)}" title="Switch to tab"` : ` data-tab-id=""`;
    return `<li><button type="button" class="row batch-row"${tabAttr}>` +
      `<div class="row-text"><div class="row-label">${esc(item.title || item.url)}</div>` +
      `${details ? `<div class="row-value">${esc(details)}</div>` : ""}</div>` +
      `<span class="batch-pill ${pillClass}">${pillBody}</span></button></li>`;
  }).join("");
}

async function renderBridgeStatus() {
  const box = $("mcp-bridge-status");
  if (!box) return;
  const info = await sendToBackground({ type: "MCP_BRIDGE_STATUS" }).catch(() => null);
  const extVer = info?.extensionVersion || chrome.runtime.getManifest().version;
  if (info?.connected) {
    if (info.hostVersion) {
      box.dataset.state = "connected";
      setText("mcp-bridge-line", `Claude bridge connected · v${info.hostVersion}`);
      const apps = info.configuredApps?.length ? `Configured: ${info.configuredApps.join(", ")}. ` : "";
      setText("mcp-bridge-sub", `${apps}Extension v${extVer}. Ready for /apply.`);
    } else {
      box.dataset.state = "outdated";
      setText("mcp-bridge-line", `Bridge connected (update available)`);
      setText("mcp-bridge-sub", `Extension is v${extVer}. Re-run the setup command below to get the latest bridge tools & /apply prompt.`);
    }
  } else {
    box.dataset.state = "disconnected";
    setText("mcp-bridge-line", `Claude bridge not connected · Extension v${extVer}`);
    setText("mcp-bridge-sub", info?.lastError
      ? `Not connected (${info.lastError}). Run the one-step command below in Terminal, then reload this extension.`
      : "Open Set up the bridge below and run the command once in Terminal to connect Claude Desktop or Claude Code.");
  }
}

const SUBMIT_LIMIT_DEFAULT = 15;
const APP_STATUS_LABEL = { submitted: "Sent", unconfirmed: "Sent, not confirmed", not_submitted: "Didn't go through" };

/** Settings → Applying for you: the submit switch, the daily limit and what AI apps sent. */
async function renderApplying() {
  const { mcpAllowSubmit, mcpSubmitDailyLimit, mcpApplications } = await chrome.storage.local.get(["mcpAllowSubmit", "mcpSubmitDailyLimit", "mcpApplications"]);
  const allowed = mcpAllowSubmit === true;
  $("mcp-allow-submit").checked = allowed;
  $("mcp-submit-limit").value = String(Math.max(1, Number(mcpSubmitDailyLimit) || SUBMIT_LIMIT_DEFAULT));
  $("mcp-limit-row").classList.toggle("hidden", !allowed);
  const log = Array.isArray(mcpApplications) ? mcpApplications : [];
  const today = new Date().toISOString().slice(0, 10);
  const sentToday = log.filter((a) => a.status !== "not_submitted" && String(a.submittedAt).startsWith(today)).length;
  $("mcp-sent-count").textContent = log.length ? `${sentToday} today · ${log.filter((a) => a.status !== "not_submitted").length} total` : "";
  const list = $("mcp-applications");
  list.classList.toggle("hidden", !log.length);
  list.innerHTML = log.slice(0, 20).map((a) => {
    let host = "";
    try { host = new URL(a.url).hostname.replace(/^www\./, ""); } catch { /* keep blank */ }
    const when = new Date(a.submittedAt);
    const date = Number.isFinite(when.getTime()) ? when.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";
    const resume = a.resume?.kind === "tailored" ? " · tailored résumé" : "";
    return `<li class="row app-row"><div class="row-text"><a class="row-label app-link" href="${/^https?:\/\//i.test(a.url || "") ? esc(a.url) : "#"}" target="_blank" rel="noopener">${esc(a.title || host)}</a>` +
      `<div class="row-value">${esc([a.company, host].filter(Boolean).join(" · "))}${esc(resume)}</div></div>` +
      `<span class="app-status ${esc(a.status)}">${esc(APP_STATUS_LABEL[a.status] || a.status)}</span><span class="row-value app-date">${esc(date)}</span></li>`;
  }).join("");
}

/** The bridge's one-line install, for this copy of the extension and its app. */
function bridgeSetupCommand() {
  const app = String(state.settings?.appUrl || DEFAULT_APP_URL).replace(/\/$/, "");
  return `curl -fsSL ${app}/tailr-mcp.mjs -o tailr-mcp.mjs && node tailr-mcp.mjs install --extension-id=${chrome.runtime.id}`;
}

async function setAiAppSites(change) {
  const { mcpAllowedSites } = await chrome.storage.local.get("mcpAllowedSites");
  const next = change(Array.isArray(mcpAllowedSites) ? mcpAllowedSites : []);
  await chrome.storage.local.set({ mcpAllowedSites: [...new Set(next)].sort() });
  await renderAiAppSites();
}

async function toggleThisSiteForAiApps() {
  const host = pageHost();
  if (!host) return;
  let added = false;
  await setAiAppSites((sites) => {
    added = !sites.includes(host);
    return added ? [...sites, host] : sites.filter((s) => s !== host);
  });
  toast(added ? `AI apps can use ${host}` : `Removed ${host}`);
}

async function handleAiAppSiteClick(e) {
  const site = e.target.closest("[data-remove-site]")?.dataset.removeSite;
  if (!site) return;
  await setAiAppSites((sites) => sites.filter((s) => s !== site));
  toast(`Removed ${site}`);
}

function openAppPath(path) {
  chrome.tabs.create({ url: `${state.settings.appUrl.replace(/\/$/, "")}${path}` }).catch(() => {});
}

window.addEventListener("unhandledrejection", (event) => {
  if (isContextInvalidatedError(event.reason)) event.preventDefault();
});

// ─── Profile ──────────────────────────────────────────────────────────────────

const copyBtn = (cls, html, text) =>
  `<button type="button" class="copy ${cls}" data-copy="${esc(String(text).replace(/\*\*/g, ""))}" title="Copy">${html}${icon("copy")}</button>`;

function renderProfile() {
  const p = effectiveProfile();
  const connected = hasProfile();
  setText("prof-name", connected ? p.name : "No profile yet");
  if (!connected) {
    $("profile-body").innerHTML = "";
    return;
  }

  const section = (title, html) =>
    html ? `<div class="group"><div class="group-head"><h2>${title}</h2></div>${html}</div>` : "";

  const contact = [
    ["Email", p.email],
    ["Phone", p.phone],
    ["Location", p.location],
    ...(p.links || []).map((l) => [l.label || "Link", l.url]),
  ].filter(([, value]) => value?.trim());
  const contactHtml = contact.length
    ? `<div class="card rows">${contact.map(([label, value]) => copyBtn("contact", `<span class="muted">${esc(label)}</span><span>${esc(value)}</span>`, value)).join("")}</div>`
    : "";

  const groups = p.skillCategories?.length ? p.skillCategories : p.skills?.length ? [{ label: "", items: p.skills }] : [];
  const skillsHtml = groups.some((g) => g.items?.length)
    ? `<div class="card rows">${groups.filter((g) => g.items?.length).map((g) => copyBtn("skill-copy", `${g.label ? `<span class="entry-meta">${esc(g.label)}</span>` : ""}<span>${esc(g.items.join(", "))}</span>`, g.items.join(", "))).join("")}</div>`
    : "";

  const entry = (title, meta, bullets) => `
    <div class="card rows entry">
      ${copyBtn("entry-head", `<span class="entry-title">${esc(title || "Untitled")}</span>${meta.filter(Boolean).map((m) => `<span class="entry-meta">${esc(m)}</span>`).join("")}`, title || "")}
      <div>${(bullets || []).filter(Boolean).map((b) => copyBtn("entry-bullet", `<span>${bulletHtml(b)}</span>`, b)).join("")}</div>
    </div>`;
  const line = (...parts) => parts.filter(Boolean).join(", ");

  $("profile-body").innerHTML =
    section("Contact", contactHtml) +
    section("Experience", (p.experience || []).map((e) => entry(e.title, [line(e.company, e.location), formatYears(e.start, e.end)], e.bullets)).join("")) +
    section("Projects", (p.projects || []).map((x) => entry(x.name, [x.role, (x.tech || []).join(", "), formatYears(x.start, x.end)], x.bullets)).join("")) +
    section("Education", (p.education || []).map((e) => entry(e.school, [e.degree, formatYears(e.start, e.end)], e.details)).join("")) +
    section("Skills", skillsHtml);
}

function formatYears(start, end) {
  const s = (start || "").trim();
  const e = (end || "").trim();
  if (!s) return e;
  return `${s} – ${e || "Present"}`;
}

async function handleCopy(event) {
  const btn = event.target.closest("[data-copy]");
  if (!btn) return;
  const ok = await copyText(btn.dataset.copy);
  toast(ok ? "Copied" : "Copy was blocked by this page");
  if (!ok) return;
  btn.classList.add("copied");
  const use = btn.querySelector(":scope > .icon use");
  use?.setAttribute("href", "#i-check");
  setTimeout(() => {
    btn.classList.remove("copied");
    use?.setAttribute("href", "#i-copy");
  }, 1200);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Some sites' permission policy blocks the async clipboard in frames.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;opacity:0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

// ─── Tailored résumé ──────────────────────────────────────────────────────────

function disposeResumePdfObjectUrl() {
  if (state.resumePdfObjectUrl) {
    try {
      URL.revokeObjectURL(state.resumePdfObjectUrl);
    } catch {
      // ignore
    }
    state.resumePdfObjectUrl = null;
  }
}

function base64ToBlob(b64, mime) {
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

function clearTailoredResume() {
  disposeResumePdfObjectUrl();
  state.resumePdfBase64 = null;
  state.lastResumeOptimize = null;
  state.kwSource = "resume";
  $("ro-resume-pdf-iframe").src = "about:blank";
  $("ro-resume-panel").classList.add("hidden");
  for (const id of ["btn-optimize-resume-ext", "btn-tailor-resume-big"]) $(id).innerHTML = `<span>${tailorLabel()}</span>`;
  renderKeywords();
  renderAttachChoice();
}

// ─── Cover letter ─────────────────────────────────────────────────────────────

/** Where a letter can go on this page: a cover-letter upload, else a cover-letter text box. */
function coverLetterTarget() {
  const upload = (state.scraped?.coverLetterFileInputs || [])[0];
  if (upload) return { upload };
  const field = (state.scraped?.fields || []).find((f) => /cover\s*letter/i.test(f.label || "") && !/upload|attach|file/i.test(f.label || ""));
  return field ? { field } : null;
}

function renderCoverLetter() {
  const letter = state.coverLetter;
  $("cl-panel").classList.toggle("hidden", !letter);
  $("btn-cl-generate").innerHTML = `<span>${letter ? "Write it again" : "Write a cover letter for this job"}</span>`;
  if (!letter) return;
  if ($("cl-text").value !== letter.text) $("cl-text").value = letter.text;
  const cut = letter.removed || [];
  setText("cl-removed", cut.length
    ? `Left out ${cut.length === 1 ? "a sentence" : `${cut.length} sentences`} claiming things your profile doesn't show (${[...new Set(cut.flatMap((c) => c.unsupported))].join(", ")}).`
    : "");
  const target = coverLetterTarget();
  $("btn-cl-attach").disabled = !target;
  $("btn-cl-attach").textContent = target?.field ? "Paste into the form" : "Attach to application";
  setText("cl-attach-hint", !target
    ? "This page has no cover letter field. Copy it, or open the step that asks for one."
    : target.upload ? `Uploads a PDF to "${target.upload.label}".` : `Fills "${fieldLabel(target.field.label)}".`);
}

async function handleWriteCoverLetter() {
  clearMessages();
  if (!hasProfile()) { askToConnect(); return; }
  const jd = currentJd();
  if (!jd.trim()) { showError("No job description yet. Open the posting and re-scan."); return; }
  const jobKey = state.scraped?.jobKey;
  const button = $("btn-cl-generate");
  button.disabled = true;
  button.innerHTML = `<span class="spinner"></span><span>Writing your cover letter…</span>`;
  try {
    const response = await sendToBackground({
      type: "GENERATE_COVER_LETTER",
      payload: { jd, profile: effectiveProfile(), settings: state.settings, coverLetterTemplate: state.settings.coverLetterTemplate },
    });
    if (!response || response.error || !response.outputMarkdown) {
      showError(response?.error || "Couldn't write the cover letter. Try again.");
      return;
    }
    if (state.scraped?.jobKey !== jobKey) return; // moved to another job meanwhile
    state.coverLetter = { text: response.outputMarkdown, removed: response.removedClaims || [] };
    state.coverLetterPdf = null;
  } finally {
    button.disabled = false;
    renderCoverLetter();
  }
}

async function handleAttachCoverLetter() {
  clearMessages();
  const text = $("cl-text").value.trim();
  const target = coverLetterTarget();
  if (!text || !target) return;
  if (target.field) {
    const result = await fillOnPage([{ selector: target.field.selector, label: target.field.label, text }]);
    if (result.error || !result.filled) showError(result.error || `Couldn't fill "${fieldLabel(target.field.label)}". Copy the letter in by hand.`);
    else toast("Cover letter added");
    return;
  }
  const button = $("btn-cl-attach");
  button.disabled = true;
  button.textContent = "Making the PDF…";
  try {
    // Edits to the letter make a new PDF; otherwise reuse the last one.
    if (state.coverLetterPdf?.text !== text) {
      const built = await sendToBackground({
        type: "BUILD_COVER_LETTER_PDF",
        payload: { appUrl: state.settings.appUrl, profile: effectiveProfile(), letter: text },
      });
      if (!built?.pdfBase64) { showError(built?.error || "Couldn't make the cover letter PDF."); return; }
      state.coverLetterPdf = { text, ...built };
    }
    const response = await sendToContent({
      type: "ATTACH_RESUME_PDF", // attaches any PDF to the given file input
      selector: target.upload.selector,
      base64Pdf: state.coverLetterPdf.pdfBase64,
      filename: state.coverLetterPdf.filename,
    });
    if (response?.ok) toast("Cover letter attached");
    else showError(`Couldn't attach the cover letter. ${response?.error || "Upload it by hand."}`);
  } finally {
    button.disabled = false;
    renderCoverLetter();
  }
}

// ─── Attaching a résumé on autofill ───────────────────────────────────────────

/**
 * The résumé autofill attaches: the one marked primary in the app, else the
 * most recently edited. Shared with the service worker via TailrResumeProfile.
 */
function primaryResume() {
  return TailrResumeProfile.primaryResume(state.settings.resumes, state.settings.primaryResumeId);
}

function renderAttachChoice() {
  const primary = primaryResume();
  $("af-primary-note").innerHTML = primary
    ? `Autofill attaches your primary résumé, <strong>${esc(primary.title)}</strong>.${state.resumePdfBase64 ? " Use <em>Attach to application</em> below for the tailored one." : ""}`
    : "No saved résumé in Tailr yet, so autofill won't attach one.";
}

/** Where the last built primary résumé is kept, so a new page doesn't rebuild it. */
const RESUME_PDF_STORE = "primaryResumePdf";

/** A short, stable fingerprint of a string (FNV-1a). */
function textHash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

/**
 * The saved résumé as a PDF, built once per edit of it or of the profile.
 * Building takes several seconds (LaTeX, fitted to one page), so the result is
 * kept in extension storage and reused on every later page and application.
 */
function savedResumePdf(doc) {
  if (!doc) return Promise.resolve({ error: "No saved résumé." });
  const eff = effectiveProfile();
  const key = `${doc.id}:${doc.updatedAt}:${doc.uploadedPdf?.uploadedAt || 0}:${textHash(JSON.stringify(eff || {}))}`;
  if (!state.savedResumePdfs.has(key)) {
    const build = chrome.storage.local.get(RESUME_PDF_STORE).catch(() => ({})).then((stored) => {
      const kept = stored?.[RESUME_PDF_STORE];
      if (kept?.key === key && kept.pdfBase64) return { pdfBase64: kept.pdfBase64, filename: kept.filename };
      return sendToBackground({
        type: "BUILD_RESUME_PDF",
        payload: { appUrl: state.settings.appUrl, profile: eff, resumeDoc: doc },
      }).then((built) => {
        if (built?.pdfBase64) {
          chrome.storage.local.set({ [RESUME_PDF_STORE]: { key, pdfBase64: built.pdfBase64, filename: built.filename } }).catch(() => {});
          return built;
        }
        state.savedResumePdfs.delete(key); // let the next autofill try again
        return { error: built?.error || "Couldn't build your résumé PDF." };
      });
    });
    state.savedResumePdfs.set(key, build);
  }
  return state.savedResumePdfs.get(key);
}

/**
 * Puts the primary résumé in the page's upload field, skipping uploads that
 * already hold a file. A tailored résumé is only attached by its own button.
 * @returns {Promise<{attached?: string, error?: string} | null>} null when there was nothing to do
 */
async function attachResumeIfNeeded() {
  const input = (state.scraped?.resumeFileInputs || []).find((i) => !i.attached);
  const doc = primaryResume();
  if (!input || !doc) return null;
  setText("autofill-progress-text", `Building "${doc.title}"…`);
  const pdf = await savedResumePdf(doc);
  if (pdf.error) return { error: pdf.error };
  setText("autofill-progress-text", "Attaching your résumé…");
  const response = await sendToContent({ type: "ATTACH_RESUME_PDF", selector: input.selector, base64Pdf: pdf.pdfBase64, filename: pdf.filename });
  return response?.ok ? { attached: pdf.filename } : { error: `Couldn't attach your résumé. ${response?.error || "Upload it by hand."}` };
}

function updateResumeAttachHint() {
  const inputs = state.scraped?.resumeFileInputs || [];
  $("btn-attach-tailored-resume").disabled = !inputs.length;
  setText(
    "ro-attach-hint",
    inputs.length
      ? `Attaches to "${inputs[0].label}".`
      : "No résumé upload on this page. Go to the step that asks for one, then re-scan.",
  );
}

function renderTailoredResume() {
  $("ro-resume-pdf-iframe").src = state.resumePdfObjectUrl || "about:blank";
  const { bulletChanges: changes = [], exportStats, metricWarnings } = state.lastResumeOptimize || {};
  const omitted = exportStats?.bulletsDropped || 0;
  const reverted = metricWarnings?.length || 0;
  setText(
    "ro-resume-badge",
    [
      changes.length ? `${changes.length} bullet${changes.length === 1 ? "" : "s"} rewritten` : "no rewrites",
      omitted ? `${omitted} bullet${omitted === 1 ? "" : "s"} omitted to fit one page` : "",
      reverted ? `${reverted} unsupported rewrite${reverted === 1 ? "" : "s"} reverted` : "",
    ].filter(Boolean).join(", "),
  );
  $("ro-bullet-changes").innerHTML = changes.length
    ? changes.map((c) => `
        <div class="change">
          <div class="change-label">${esc(c.label)}</div>
          <del>${esc(c.before)}</del>
          <ins>${bulletHtml(c.after)}</ins>
          ${c.rationale?.trim() ? `<div class="muted">${esc(c.rationale)}</div>` : ""}
        </div>`).join("")
    : `<p class="hint">The wording matches your profile. The PDF shows the entries that fit this job best.</p>`;
  $("ro-resume-panel").classList.remove("hidden");
}

const tailorLabel = () => (state.lastResumeOptimize ? "Tailor again" : "Tailor résumé to this job");

/**
 * What tailoring starts from: the primary résumé's template and its own edits
 * (Customize tab). A file can't be rewritten, so an uploaded PDF isn't sent;
 * the app reads the PDF's wording for each profile entry when it's uploaded
 * (`uploadedPdf.wording`) and that goes on top, so tailoring starts from what
 * the PDF says. Mirrors resumeOverridesFor() in app/lib/resume-upload.ts.
 */
function tailoringBase() {
  const doc = primaryResume();
  if (!doc) return null;
  const upload = doc.uploadedPdf && doc.uploadedPdf.active !== false ? doc.uploadedPdf : null;
  const wording = upload?.wording;
  const custom = doc.latexMode === "custom" && /\{\{(?:NAME|CONTACT|SUMMARY|EDUCATION|EXPERIENCE|EXPERIENCE_ITEMS|PROJECTS|PROJECTS_ITEMS|SKILLS|ACHIEVEMENTS)\}\}/.test(doc.customLatex || "")
    ? { latexMode: "custom", customLatex: doc.customLatex }
    : {};
  if (!wording) return { template: doc.template || "jake", overrides: doc.overrides || undefined, ...custom };
  const own = doc.overrides || {};
  const merge = (a = {}, b = {}) => {
    const out = { ...a };
    for (const [id, entry] of Object.entries(b)) out[id] = { ...(a[id] || {}), ...entry };
    return out;
  };
  return {
    template: doc.template || "jake",
    ...custom,
    overrides: {
      profileHeader: wording.profileHeader ? { ...own.profileHeader, ...wording.profileHeader } : own.profileHeader,
      experience: merge(own.experience, wording.experience),
      projects: merge(own.projects, wording.projects),
      education: merge(own.education, wording.education),
    },
  };
}

async function handleTailorResume() {
  clearMessages();
  if (!hasProfile()) {
    askToConnect();
    return;
  }
  const jd = currentJd();
  if (!jd.trim()) {
    showError("No job description yet. Open the posting and re-scan.");
    return;
  }

  const jobKey = state.scraped?.jobKey;
  const buttons = [$("btn-optimize-resume-ext"), $("btn-tailor-resume-big")];
  const setBusy = (busy) => buttons.forEach((b) => {
    b.disabled = busy;
    b.innerHTML = busy ? `<span class="spinner"></span><span>Tailoring résumé… about a minute</span>` : `<span>${tailorLabel()}</span>`;
  });
  setBusy(true);
  try {
    const response = await sendToBackground({
      type: "OPTIMIZE_RESUME",
      payload: { jd, profile: effectiveProfile(), settings: state.settings, base: tailoringBase() },
    });
    if (!response || response.error) {
      showError(response?.error || "Tailoring failed. Try again.");
      return;
    }
    if (state.scraped?.jobKey !== jobKey) return; // moved to another job meanwhile

    state.lastResumeOptimize = {
      ...response.resume,
      selectedExperienceIds: response.selectedExperienceIds ?? response.resume?.selectedExperienceIds,
      selectedProjectIds: response.selectedProjectIds ?? response.resume?.selectedProjectIds,
      keptBullets: response.keptBullets,
      profile: response.profile,
      exportStats: { pages: response.pages, bulletsDropped: response.bulletsDropped },
    };
    state.kwSource = "resume";
    state.resumePdfBase64 = response.pdfBase64;
    state.resumeFilename = response.filename || "Resume.pdf";
    disposeResumePdfObjectUrl();
    state.resumePdfObjectUrl = URL.createObjectURL(base64ToBlob(response.pdfBase64, "application/pdf"));
    renderTailoredResume();
    renderKeywords();
    updateResumeAttachHint();
    renderAttachChoice();
    showView("autofill");
    $("ro-resume-panel").scrollIntoView({ block: "start" });
  } finally {
    setBusy(false);
  }
}

async function handleAttachTailoredResume() {
  clearMessages();
  const input = state.scraped?.resumeFileInputs?.[0];
  if (!input || !state.resumePdfBase64) return;
  const response = await sendToContent({
    type: "ATTACH_RESUME_PDF",
    selector: input.selector,
    base64Pdf: state.resumePdfBase64,
    filename: state.resumeFilename,
  });
  if (response?.ok) toast("Résumé attached");
  else showError(`Couldn't attach the résumé. ${response?.error || "Open the PDF and upload it by hand."}`);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function setText(id, text) {
  const el = $(id);
  if (el) el.textContent = text;
}

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Escapes `text` then wraps metrics/numbers in <strong class="bullet-metric">.
// Highlights: **markdown bold**, currency ($2M), percentages (50%), multipliers (3x),
// K/M/B-suffixed numbers, time values (50ms, 2s), comma-formatted numbers,
// and numbers followed by impact nouns (10 engineers, 3 teams).
function bulletHtml(text) {
  const METRIC_RE = /\*\*(.+?)\*\*|\$[\d,.]+[KMBkm]?\b|\b\d+(?:[,.]\d+)*(?:\+?%|[xX]\b|\+(?!\d)|\+?[KMBkm]\b|\s*ms\b|\s*s\b|\s*min\b|\s*hrs?\b|\s*hours?\b|\s*days?\b|\s*weeks?\b|\s*months?\b|\s*years?\b|\s+(?:users?|customers?|clients?|engineers?|developers?|teams?|services?|microservices?|features?|requests?|repos?|endpoints?|deployments?|countries?|markets?|applications?)\b)|(?:\d{1,3})(?:,\d{3})+(?:\.\d+)?\b/g;
  const s = String(text ?? "");
  let html = "";
  let last = 0;
  let m;
  while ((m = METRIC_RE.exec(s)) !== null) {
    html += esc(s.slice(last, m.index));
    const display = m[1] ?? m[0]; // m[1] = inner text of **bold**, otherwise full match
    html += `<strong class="bullet-metric">${esc(display)}</strong>`;
    last = m.index + m[0].length;
  }
  html += esc(s.slice(last));
  return html;
}

function showMessage(id, msg) {
  const el = $(id);
  el.textContent = msg;
  el.classList.remove("hidden");
  $("scroller").scrollTop = 0;
}
const showError = (msg) => showMessage("af-error", msg);
const showSuccess = (msg) => showMessage("autofill-result", msg);
const setScanStatus = (msg) => showMessage("af-scan-status", msg);

function clearMessages() {
  for (const id of ["af-error", "autofill-result", "af-scan-status"]) $(id).classList.add("hidden");
}

let toastTimer;
function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 1600);
}

const sendToContent = (payload) => sendToBackground({ type: "RELAY_TO_CONTENT", payload });

function sendToBackground(message) {
  return new Promise((resolve) => {
    try {
      if (!chrome?.runtime?.id) {
        resolve({ error: "Extension reloaded. Close the overlay and open it again." });
        return;
      }
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ error: chrome.runtime.lastError.message });
        } else {
          resolve(response);
        }
      });
    } catch (e) {
      const msg = String(e?.message || e || "");
      resolve({
        error: msg.includes("Extension context invalidated")
          ? "Extension reloaded. Close the overlay and open it again."
          : msg || "Failed to reach extension background.",
      });
    }
  });
}

// ─── Boot ────────────────────────────────────────────────────────────────────

init().catch(console.error);
