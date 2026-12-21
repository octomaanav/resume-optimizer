import { test, expect, chromium, type BrowserContext, type Page, type Worker } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

/*
 * Runs the unpacked extension against routed pages. Nothing here needs the app,
 * a database or an AI provider: requests to the app are answered below.
 */
const expectSoon = expect.configure({ timeout: 20_000 }); // the panel talks to three processes

const APP = "http://localhost:3999";
const SITE = "http://localhost:3998";
const SHOTS = process.env.SIDEBAR_SHOTS; // set to a folder to save screenshots

const profile = JSON.parse(fs.readFileSync("tests/fixtures/cs-candidate.json", "utf8"));

const posting = (title: string, skills: string[]) => `<!doctype html><meta charset="utf-8"><title>${title}</title>
  <h1>${title}</h1><div class="job-description">
  <h3>About Acme</h3><p>Acme runs Solidity smart contracts for wallets.</p>
  <h3>What you’ll do</h3><ul>${skills.map((s) => `<li>${s}</li>`).join("")}</ul>
  <p>${"You will partner with design, support and product teams across the whole delivery cycle. ".repeat(4)}</p>
  <h3>Benefits</h3><p>Docker conference stipend.</p></div>`;

const form = `<!doctype html><meta charset="utf-8"><title>Backend Engineer application</title><form id="application_form" onsubmit="event.preventDefault()">
  <label for="first">First name *</label><input id="first">
  <label for="last">Last name *</label><input id="last">
  <label for="email">Email *</label><input id="email" type="email">
  <label for="li">LinkedIn</label><input id="li" type="url">
  <label for="notice">What is your notice period?</label><input id="notice">
  <label for="why">Why do you want to work here?</label><textarea id="why"></textarea></form>`;

type Session = { context: BrowserContext; worker: Worker; workspace: { docs: Record<string, unknown>[] }; aiCalls: () => number };

async function launch(opts: { appUp?: boolean; colorScheme?: "light" | "dark" } = {}): Promise<Session> {
  const extension = path.resolve("chrome-extension");
  const context = await chromium.launchPersistentContext(test.info().outputPath("profile"), {
    channel: "chromium",
    headless: true,
    viewport: { width: 1100, height: 860 },
    colorScheme: opts.colorScheme ?? "light",
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
  const workspace = { docs: [] as Record<string, unknown>[] };
  let aiCalls = 0;
  await context.route(`${APP}/**`, async (route) => {
    if (opts.appUp === false) return route.abort();
    const url = route.request().url();
    if (url.endsWith("/profiles/me")) return route.fulfill({ json: { profile } });
    if (url.endsWith("/workspace/me")) {
      if (route.request().method() === "PUT") workspace.docs = route.request().postDataJSON().applicationAnswerDocs;
      return route.fulfill({ json: { workspace: { settings: { aiProvider: "groq" }, applicationAnswerDocs: workspace.docs } } });
    }
    aiCalls++;
    return route.fulfill({ status: 503, body: "AI provider is not configured" });
  });
  await worker.evaluate((appUrl) => (globalThis as any).chrome.storage.local.set({ appUrl }), APP); // eslint-disable-line @typescript-eslint/no-explicit-any
  return { context, worker, workspace, aiCalls: () => aiCalls };
}

async function openOn(session: Session, url: string, html: string) {
  await session.context.route(url, (route) => route.fulfill({ contentType: "text/html", body: html }));
  const page = await session.context.newPage();
  await page.goto(url);
  await togglePanel(session, page);
  return { page, panel: page.frameLocator('iframe[title="Tailr"]') };
}

async function togglePanel({ worker }: Session, page: Page) {
  await page.bringToFront();
  await worker.evaluate(async () => {
    const { tabs } = (globalThis as any).chrome; // eslint-disable-line @typescript-eslint/no-explicit-any
    const [tab] = await tabs.query({ active: true, currentWindow: true });
    await tabs.sendMessage(tab.id, { type: "TOGGLE_OVERLAY" });
  });
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.locator("#resume-optimizer-overlay").screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

test("keywords come from this posting only, with its sections intact", async () => {
  const session = await launch();
  try {
    const { page, panel } = await openOn(session, `${SITE}/jobs/1`, posting("Backend Engineer", ["TypeScript", "PostgreSQL", "Elixir", "Kubernetes"]));
    await panel.getByRole("tab", { name: /Keywords/ }).click();
    const matched = panel.locator(".kw-matched"), missing = panel.locator(".kw-missing");
    await expectSoon(matched).toHaveText(["PostgreSQL", "TypeScript"]);
    await expectSoon(missing).toHaveText(["Kubernetes", "Elixir"]);
    await expectSoon(panel.locator("#kw-gauge-score")).toHaveText("50%");
    await shot(page, "keywords");

    // Same origin, different job: nothing may carry over.
    await session.context.route(`${SITE}/jobs/2`, (route) =>
      route.fulfill({ contentType: "text/html", body: posting("iOS Engineer", ["Swift", "iOS"]) }));
    await page.goto(`${SITE}/jobs/2`);
    await togglePanel(session, page);
    await panel.getByRole("tab", { name: /Keywords/ }).click();
    await expectSoon(missing).toHaveText(["Swift", "iOS"]);
    await expectSoon(panel.locator("#job-card-title")).toHaveText("iOS Engineer");

    // A job opened in another tab must not replace this one.
    const other = await session.context.newPage();
    await other.goto(`${SITE}/jobs/1`);
    await other.waitForTimeout(1500);
    await expectSoon(panel.locator("#job-card-title")).toHaveText("iOS Engineer");
  } finally { await session.context.close(); }
});

test("JSON-LD postings keep their line structure", async () => {
  const session = await launch();
  try {
    const description = `<h3>About us</h3><p>Solidity shop.</p><h3>Requirements</h3><ul><li>Python</li><li>React</li></ul><p>${"Plain prose about the work. ".repeat(12)}</p>`;
    const escaped = description.replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const html = `<!doctype html><meta charset="utf-8"><title>Data Engineer</title><h1>Data Engineer</h1><script type="application/ld+json">${JSON.stringify({ "@graph": [{ "@type": "JobPosting", description: escaped }] })}</script>`;
    const { panel } = await openOn(session, `${SITE}/jobs/3`, html);
    await panel.getByRole("tab", { name: /Keywords/ }).click();
    await expectSoon(panel.locator(".kw")).toHaveText(["Python", "React"]);
  } finally { await session.context.close(); }
});

test("autofill fills stored answers, skips the rest without AI, and saves answers once", async () => {
  const session = await launch();
  try {
    const { page, panel } = await openOn(session, `${SITE}/jobs/1/apply`, form);
    await expectSoon(panel.locator("#af-autofill-status-title")).toHaveText("4 ready, 2 to answer");
    await expectSoon(panel.getByText("Filled", { exact: true })).toHaveCount(0); // nothing is filled yet
    await shot(page, "autofill-before");

    await panel.locator("#btn-hero-autofill").click();
    await expectSoon(page.locator("#first")).toHaveValue(profile.name.split(" ")[0]);
    await expectSoon(page.locator("#email")).toHaveValue(profile.email);
    await expectSoon(panel.locator("#autofill-result")).toContainText("Filled 4 fields. Skipped 2");
    await expectSoon(panel.locator("#af-error")).toBeHidden();
    await expectSoon(page.locator("#why")).toHaveValue("");
    expect(session.aiCalls()).toBe(0);

    // An answer added in the app since the last sync must survive the save.
    session.workspace.docs = [{ id: "app-1", question: "Other question", title: "Other", templateAnswer: "Kept", source: "", createdAt: 1, updatedAt: 1 }];
    const notice = panel.locator(".field-item").filter({ hasText: "notice period" });
    await notice.getByRole("button", { name: "Answer" }).click();
    await notice.locator("textarea").fill("Two weeks");
    await shot(page, "autofill-after");
    await notice.getByRole("button", { name: "Save and fill" }).click();
    await expectSoon(page.locator("#notice")).toHaveValue("Two weeks");
    await expectSoon(panel.locator("#af-autofill-status-title")).toHaveText("5 filled, 1 to answer");
    expect(session.workspace.docs.map((d) => d.templateAnswer)).toEqual(["Kept", "Two weeks"]);
  } finally { await session.context.close(); }
});

const saved = (question: string, templateAnswer: string) => ({ id: question, title: question, question, templateAnswer, source: "", createdAt: 1, updatedAt: 1 });

// Markup copied in shape from Greenhouse (react-select), Workday (button +
// portal list), Ashby (yes/no buttons, option-named boxes) and Lever (radios).
const boardForm = `<!doctype html><meta charset="utf-8"><title>Apply</title><form id="application_form" onsubmit="event.preventDefault();window.submitted=true">
  <label for="email">Email</label><input id="email" value="mine@example.com">
  <div class="select__container"><label id="sp-label" for="sp">Do you require visa sponsorship?*</label>
    <div class="select__control"><div class="select__value-container"><div class="select__placeholder">Select...</div>
    <input id="sp" class="select__input" role="combobox" aria-haspopup="true" aria-labelledby="sp-label" style="width:4px"></div></div></div>
  <div data-automation-id="formField-source"><label>How did you hear about us?</label><button id="wd" type="button" aria-haspopup="listbox" aria-label="How did you hear Select One">Select One</button></div>
  <div class="_fieldEntry_1" data-field-path="a"><label class="ashby-application-form-question-title" for="a">Are you open to relocation?</label>
    <div class="_yesno_1"><button aria-pressed="false">Yes</button><button aria-pressed="false">No</button><input type="checkbox" name="a" style="opacity:0"></div></div>
  <div class="application-question"><div class="application-label"><div class="text">Have you worked for Acme before?<span>✱</span></div></div>
    <ul><li><label><input type="radio" name="w" value="Yes"><span>Yes</span></label></li><li><label><input type="radio" name="w" value="No"><span>No</span></label></li></ul></div>
  <label for="school">School</label><select id="school"><option>Select a school</option><option>Eastern University</option><option>Northeastern University</option></select>
  <label for="bio">Tell us about a project you built</label><textarea id="bio" maxlength="20"></textarea>
  <label for="other">(Optional) If you selected other, how did you hear about us?</label><textarea id="other"></textarea>
  <label><input type="checkbox" id="terms">I agree to the privacy policy and terms</label>
  <button id="submit">Submit</button></form>
<script>
  const list = (items, pick) => { document.querySelector('#menu')?.remove(); const m = document.createElement('div'); m.id = 'menu'; m.setAttribute('role', 'listbox');
    for (const t of items) { const o = document.createElement('div'); o.setAttribute('role', 'option'); o.textContent = t; o.onclick = () => { pick(t); m.remove(); }; m.append(o); } document.body.append(m); };
  document.querySelector('.select__control').onmousedown = () => list(['Yes', 'No'], (t) => { document.querySelector('.select__placeholder').outerHTML = '<div class="select__single-value">' + t + '</div>'; });
  wd.onclick = () => list(['Company website', 'LinkedIn', 'Other'], (t) => { wd.textContent = t; });
  for (const b of document.querySelectorAll('._yesno_1 button')) b.onclick = () => { for (const x of b.parentElement.querySelectorAll('button')) x.setAttribute('aria-pressed', x === b);
    if (!document.querySelector('#notice')) document.querySelector('form').insertAdjacentHTML('beforeend', '<label for="notice">What is your notice period?</label><input id="notice">'); };
</script>`;

const boardAnswers = [
  saved("Will you require sponsorship?", "No"), saved("How did you hear about this job?", "LinkedIn"), saved("Are you willing to relocate?", "Yes"),
  saved("Have you worked for Acme before?", "No"), saved("What is your notice period?", "Two weeks"),
  saved("Tell us about a project you built", "This answer is longer than twenty characters."),
];

test("autofill handles every widget the big boards use, and never submits", async () => {
  const session = await launch();
  session.workspace.docs = boardAnswers;
  try {
    const { page, panel } = await openOn(session, `${SITE}/jobs/9/apply`, boardForm);
    await panel.locator("#btn-hero-autofill").click();
    await expectSoon(panel.locator("#autofill-result")).toContainText("Filled 6 fields. Skipped 3");
    await expect(page.locator(".select__single-value")).toHaveText("No");
    await expect(page.locator("#wd")).toHaveText("LinkedIn");
    await expect(page.locator("._yesno_1 button").first()).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('input[name="w"][value="No"]')).toBeChecked();
    await expect(page.locator("#school")).toHaveValue("Northeastern University");
    await expect(page.locator("#notice")).toHaveValue("Two weeks"); // only appeared once relocation was answered
    await expect(page.locator("#email")).toHaveValue("mine@example.com"); // already typed by the user
    await expect(page.locator("#bio")).toHaveValue("");
    await expect(panel.getByText("this field allows 20")).toBeVisible();
    await expect(page.locator("#other")).toHaveValue("");
    await expect(page.locator("#terms")).not.toBeChecked();
    expect(await page.evaluate(() => (window as unknown as { submitted?: boolean }).submitted)).toBeUndefined();
    expect(session.aiCalls()).toBe(0);
  } finally { await session.context.close(); }
});

// The react-select menu exists only while open, like the real boards.
const choiceForm = `<!doctype html><meta charset="utf-8"><title>Apply</title><form id="application_form" onsubmit="event.preventDefault()">
  ${[["race", "How do you identify? (race/ethnicity)", false], ["langs", "Which languages do you speak?", true]].map(([id, label, multi]) => `
  <div class="select__container"><label for="${id}">${label}</label><div class="select__control" id="${id}-c"><div class="select__value-container ${multi ? "select__value-container--is-multi" : ""}">
  <input id="${id}" class="select__input" role="combobox" aria-haspopup="true" style="width:4px"></div></div></div>`).join("")}
  <label for="country">Which country are you applying from?</label><select id="country"><option value="">Select...</option>${Array.from({ length: 60 }, (_, i) => `<option>Country ${i + 1}</option>`).join("")}</select>
  <label><input type="checkbox" id="terms">I agree to the privacy policy and terms</label></form>
<script>
  const items = { race: ['Black/African American', 'East Asian', 'Indigenous/Aboriginal (First Nations, Metis, Inuit)', 'South Asian'], langs: ['English', 'Hindi', 'Other (Arabic, Thai, or another)'] };
  window.opened = 0;
  for (const id in items) { const control = document.getElementById(id + '-c'), input = document.getElementById(id);
    const shut = () => document.getElementById(id + '-menu')?.remove();
    control.onmousedown = () => { if (document.getElementById(id + '-menu')) return shut(); window.opened++; const m = document.createElement('div'); m.id = id + '-menu'; m.setAttribute('role', 'listbox');
      for (const t of items[id]) { const o = document.createElement('div'); o.setAttribute('role', 'option'); o.textContent = t;
        o.onclick = () => { const v = document.createElement('div'); v.className = id === 'langs' ? 'select__multi-value__label' : 'select__single-value'; v.textContent = t; control.prepend(v); shut(); }; m.append(o); } control.after(m); };
    input.onkeydown = (e) => { if (e.key === 'Escape') shut(); }; }
</script>`;

test("questions with fixed choices offer those choices instead of a text box", async () => {
  const session = await launch();
  try {
    const { page, panel } = await openOn(session, `${SITE}/jobs/12/apply`, choiceForm);
    const row = (text: string) => panel.locator(".field-item").filter({ hasText: text });
    const answer = async (text: string, ...picks: string[]) => {
      await row(text).getByRole("button", { name: "Answer", exact: true }).click();
      for (const p of picks) await row(text).getByRole("button", { name: p, exact: true }).click();
      await expect(row(text).locator("textarea")).toHaveCount(0);
    };
    const save = (text: string) => row(text).getByRole("button", { name: "Save and fill" }).click();
    await expectSoon(row("race/ethnicity")).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { opened: number }).opened)).toBe(0); // only opened on request

    await answer("race/ethnicity", "South Asian", "Indigenous/Aboriginal (First Nations, Metis, Inuit)");
    await expect(row("race/ethnicity").locator(".option")).toHaveCount(4);
    await expect(row("race/ethnicity").locator(".option.active")).toHaveCount(1); // pick one
    await expect(page.locator('[role="listbox"]')).toHaveCount(0); // page left as it was
    await expect(page.locator(".select__single-value")).toHaveCount(0);
    await shot(page, "choices");
    await save("race/ethnicity");
    await expectSoon(page.locator(".select__single-value")).toHaveText("Indigenous/Aboriginal (First Nations, Metis, Inuit)");

    await answer("languages", "Hindi", "Other (Arabic, Thai, or another)");
    await save("languages");
    await expectSoon(page.locator(".select__multi-value__label")).toHaveCount(2);

    await answer("country");
    await row("country").getByRole("searchbox").fill("country 57");
    await row("country").getByRole("button", { name: "Country 57" }).click();
    await save("country");
    await expectSoon(page.locator("#country")).toHaveValue("Country 57");

    await answer("privacy policy", "Yes");
    await save("privacy policy");
    await expectSoon(page.locator("#terms")).toBeChecked();
    await expectSoon.poll(() => session.workspace.docs.length).toBe(4);
  } finally { await session.context.close(); }
});

test("a form embedded in another site's frame fills too", async () => {
  const session = await launch();
  try {
    await session.context.route("http://127.0.0.1:3997/embed/apply", (route) => route.fulfill({ contentType: "text/html", body: form }));
    const { page, panel } = await openOn(session, `${SITE}/careers/7`, `<!doctype html><title>Careers</title><h1>Backend Engineer</h1><iframe src="http://127.0.0.1:3997/embed/apply" width="700" height="600"></iframe>`);
    await panel.locator("#btn-hero-autofill").click();
    await expectSoon(panel.locator("#autofill-result")).toContainText("Filled 4 fields. Skipped 2");
    await expect(page.frameLocator('iframe[src*="embed"]').locator("#email")).toHaveValue(profile.email);
  } finally { await session.context.close(); }
});

test("work experience fills the blank entry first and never duplicates", async () => {
  const session = await launch();
  try {
    const html = `<!doctype html><meta charset="utf-8"><title>Apply</title><form onsubmit="event.preventDefault();window.submitted=true"><div data-automation-id="workExperienceSection"><h3>Work Experience</h3><div id="list"></div><button id="add">Add Another</button></div></form>
      <script>let n = 0; const add = () => { n++; list.insertAdjacentHTML('beforeend', '<div data-automation-id="workExperience-' + n + '"><label>Job Title<input data-automation-id="jobTitle"></label><label>Company<input data-automation-id="company"></label><label>Description<textarea data-automation-id="description"></textarea></label></div>'); };
      add(); document.querySelector('#add').onclick = add;</script>`;
    const { page, panel } = await openOn(session, `${SITE}/jobs/11/apply`, html);
    const companies = () => page.locator('[data-automation-id="company"]').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
    const expected = profile.experience.map((e: { company: string }) => e.company);
    for (let run = 0; run < 2; run++) {
      await panel.locator("#btn-fill-experience").click();
      await expectSoon(panel.locator("#autofill-result")).toContainText(`Filled ${expected.length} work experience`);
      expect(await companies()).toEqual(expected);
    }
    expect(await page.evaluate(() => (window as unknown as { submitted?: boolean }).submitted)).toBeUndefined();
  } finally { await session.context.close(); }
});

test("a half-typed answer survives the page changing underneath it", async () => {
  const session = await launch();
  try {
    const { page, panel } = await openOn(session, `${SITE}/jobs/1/apply`, form);
    const notice = panel.locator(".field-item").filter({ hasText: "notice period" });
    await notice.getByRole("button", { name: "Answer" }).click();
    await notice.locator("textarea").fill("Two we");
    await page.evaluate(() => document.querySelector("form")!.insertAdjacentHTML("beforeend", '<label for="x">Favourite editor?</label><input id="x">'));
    await expectSoon(panel.getByText("Favourite editor?")).toBeVisible();
    await expectSoon(notice.locator("textarea")).toHaveValue("Two we");
  } finally { await session.context.close(); }
});

test("errors are visible and say what is wrong", async () => {
  const session = await launch({ appUp: false });
  try {
    const { page, panel } = await openOn(session, `${SITE}/jobs/1`, posting("Backend Engineer", ["TypeScript"]));
    await expectSoon(panel.locator("#not-connected")).toBeVisible();
    await shot(page, "not-connected");
    await panel.locator("#btn-optimize-resume-ext").click();
    await expectSoon(panel.locator("#af-error")).toContainText("No profile synced yet");
    await panel.locator("#btn-connect").click();
    await expectSoon(panel.locator("#connect-status")).toContainText("Can't reach Tailr");
    await shot(page, "settings");
  } finally { await session.context.close(); }
});

test("every profile block copies, and repeat clicks keep its text", async () => {
  const session = await launch({ colorScheme: "dark" });
  try {
    const { page, panel } = await openOn(session, `${SITE}/jobs/1`, posting("Backend Engineer", ["TypeScript", "PostgreSQL", "Elixir", "Kubernetes"]));
    await expectSoon(panel.locator("#tab-score")).toHaveText("50%");
    await shot(page, "autofill-dark");
    await panel.getByRole("tab", { name: /Keywords/ }).click();
    await shot(page, "keywords-dark");
    await panel.getByRole("tab", { name: "Profile" }).click();
    await expectSoon(panel.locator("#prof-name")).toHaveText(profile.name);
    const bullet = panel.locator(".entry-bullet").first();
    const before = await bullet.innerText();
    await bullet.dblclick();
    await expectSoon(panel.locator("#toast")).toHaveText("Copied");
    await expectSoon(bullet).toHaveText(before.trim());
    await shot(page, "profile-dark");
    const overflow = await panel.locator("#scroller").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  } finally { await session.context.close(); }
});

test("the tailored résumé's keyword match shows next to the untailored one and the whole profile", async () => {
  const session = await launch();
  try {
    const harbor = profile.experience.find((e: { id: string }) => e.id === "exp-harbor");
    const northstar = profile.experience.find((e: { id: string }) => e.id === "exp-northstar");
    // The one-page fit kept only these: the caching and end-to-end bullets are gone.
    const kept = { experience: { "exp-harbor": harbor.bullets.slice(0, 1), "exp-northstar": northstar.bullets.slice(1), "exp-campus": [] }, projects: { "proj-java": [], "proj-access": [] } };
    await session.context.route(`${APP}/api/ai/generate`, (route) => route.fulfill({ json: {
      selectedExperienceIds: ["exp-harbor", "exp-northstar", "exp-campus"], selectedProjectIds: ["proj-java", "proj-access"],
      experienceBulletsById: { "exp-harbor": harbor.bullets, "exp-northstar": northstar.bullets },
      projectBulletsById: {}, bulletChanges: [], metricWarnings: [],
    } }));
    await session.context.route(`${APP}/api/extension/resume-pdf`, (route) => route.fulfill({
      contentType: "application/pdf", body: "%PDF-1.4\n%%EOF",
      headers: { "X-Resume-Pages": "1", "X-Resume-Bullets-Trimmed": "9", "X-Resume-Kept-Bullets": Buffer.from(JSON.stringify(kept)).toString("base64") },
    }));
    const { page, panel } = await openOn(session, `${SITE}/jobs/1`, posting("Backend Engineer", ["Caching", "End-to-end testing", "Kubernetes", "TypeScript"]));
    await panel.getByRole("tab", { name: /Keywords/ }).click();
    await expectSoon(panel.locator("#kw-gauge-score")).toHaveText("75%");
    await expectSoon(panel.locator("#kw-compare")).toBeHidden();

    await panel.locator("#btn-tailor-resume-big").click();
    await expectSoon(panel.locator("#ro-match-text")).toHaveText("Keyword match 75% → 25%");
    await expectSoon(panel.locator("#ro-match-delta")).toHaveText("-50");
    await expectSoon(panel.locator("#btn-optimize-resume-ext")).toHaveText("Tailor again");
    await shot(page, "tailored-autofill");

    await panel.locator("#ro-match").click();
    await expectSoon(panel.locator("#kw-eyebrow")).toHaveText("Tailored résumé");
    await expectSoon(panel.locator("#kw-gauge-score")).toHaveText("25%");
    await expectSoon(panel.locator("#tab-score")).toHaveText("25%");
    await expectSoon(panel.locator(".kw-matched")).toHaveText(["TypeScript"]);
    await expectSoon(panel.locator(".kw-left")).toHaveText(["End-to-end testing", "Caching"]);
    await shot(page, "tailored-keywords");

    await panel.locator("#kw-src-profile").click();
    await expectSoon(panel.locator("#kw-eyebrow")).toHaveText("Your whole profile");
    await expectSoon(panel.locator("#kw-gauge-score")).toHaveText("75%");
    await expectSoon(panel.locator(".kw-missing")).toHaveText(["Kubernetes"]);
  } finally { await session.context.close(); }
});

test("Write a cover letter hands this job to the app in the URL fragment", async () => {
  const session = await launch();
  try {
    const { panel } = await openOn(session, `${SITE}/jobs/1`, posting("Backend Engineer", ["TypeScript", "Kubernetes"]));
    await expectSoon(panel.locator("#job-card-title")).toHaveText("Backend Engineer");
    const opened = session.context.waitForEvent("page");
    await panel.locator("#btn-cover-letter").click();
    const tab = await opened;
    await tab.waitForURL(/\/optimize\/cover-letter/);
    const url = new URL(tab.url());
    expect(url.pathname).toBe("/optimize/cover-letter");
    expect(url.search).toBe("");
    const jd = new URLSearchParams(url.hash.slice(1)).get("jd") ?? "";
    expect(jd).toContain("Kubernetes");
    expect(jd).toContain("Solidity smart contracts");
  } finally { await session.context.close(); }
});

test("AI field buttons stay on their field and hide when it is covered, scrolled away or hidden", async () => {
  const session = await launch();
  try {
    // Workday-style: fixed header, the form scrolls inside its own panel.
    const html = `<!doctype html><meta charset="utf-8"><title>Application questions</title>
      <header style="position:fixed;top:0;left:0;right:0;height:120px;background:#fff;z-index:10">Steps</header>
      <main id="scroller" style="position:absolute;top:0;bottom:0;left:0;width:600px;overflow:auto;padding-top:140px">
        <form id="application_form"><label for="why">Why do you want to work here?</label>
        <textarea id="why" style="display:block;width:420px;height:140px"></textarea>
        <div style="height:1600px"></div></form></main>`;
    const { page } = await openOn(session, `${SITE}/jobs/9/apply`, html);
    const btn = page.locator(".ro-ai-gen-btn");
    const field = page.locator("#why");
    const inside = async () => {
      const [b, f] = [await btn.boundingBox(), await field.boundingBox()];
      return Boolean(b && f && b.x >= f.x && b.y >= f.y && b.x + b.width <= f.x + f.width && b.y + b.height <= f.y + f.height);
    };
    await expectSoon(btn).toBeVisible();
    expect(await inside()).toBe(true);

    // Scrolled up under the fixed header: the field is still "on screen" but covered.
    await page.locator("#scroller").evaluate((el) => { el.scrollTop = 180; });
    await expectSoon(btn).toBeHidden();
    await page.locator("#scroller").evaluate((el) => { el.scrollTop = 0; });
    await expectSoon(btn).toBeVisible();
    expect(await inside()).toBe(true);

    // A step change hides the field without any scroll or resize event.
    await field.evaluate((el) => { el.style.display = "none"; });
    await expectSoon(btn).toBeHidden();
  } finally { await session.context.close(); }
});

test("an AI answer is asked the whole question, with the form's other answers and the applicant's own draft", async () => {
  const session = await launch();
  try {
    const sent: Record<string, unknown>[] = [];
    await session.context.route(`${APP}/api/ai/generate`, (route) => {
      sent.push(route.request().postDataJSON());
      return route.fulfill({ json: { optimizedAnswer: "I haven't worked with older adults yet, but I tutor first-years every week." } });
    });
    const other = "At a hackathon we built a voice-driven inspection pipeline that turns spoken notes and photos into a report.";
    // Ashby-style: a short label, the real questions in a description under it, a character counter.
    const html = `<!doctype html><meta charset="utf-8"><title>Apply</title><form id="application_form">
      <div class="question"><label for="fit">Tell us why you're a fit for this role</label>
        <p>Why are you interested in this role? What is your experience working with older adults and their families?</p>
        <textarea id="fit" style="display:block;width:420px;height:140px">I like this</textarea><span>11/1000</span></div>
      <div class="question"><label for="story">What's the most memorable thing you've done for a family?</label>
        <textarea id="story" style="display:block;width:420px;height:140px">${other}</textarea></div></form>`;
    const { page } = await openOn(session, `${SITE}/jobs/12/apply`, html);
    const field = page.locator("#fit");
    await field.click();
    const fieldBox = (await field.boundingBox())!;
    let mine = null;
    await expect.poll(async () => {
      for (const b of await page.locator(".ro-ai-gen-btn").all()) {
        const box = await b.boundingBox();
        if (box && box.y >= fieldBox.y && box.y + box.height <= fieldBox.y + fieldBox.height) { mine = b; return true; }
      }
      return false;
    }, { timeout: 20_000 }).toBe(true);
    await mine!.click();
    await page.locator('.ro-ai-menu [data-act="generate"]').click();
    await expectSoon(field).toHaveValue(/older adults/);

    expect(sent).toHaveLength(1);
    expect(sent[0].applicationQuestion).toBe("Tell us why you're a fit for this role\nWhy are you interested in this role? What is your experience working with older adults and their families?");
    expect(sent[0].otherAnswers).toEqual([other]);
    expect(sent[0].draftAnswer).toBe("I like this");

    // Regenerating doesn't treat our own last answer as the applicant's draft.
    await mine!.click();
    await page.locator('.ro-ai-menu [data-act="generate"]').click();
    await expect.poll(() => sent.length, { timeout: 20_000 }).toBe(2);
    expect(sent[1].draftAnswer).toBe("");
  } finally { await session.context.close(); }
});

test("autofill attaches the primary résumé to a Workday-style upload, once, and never the tailored one", async () => {
  const session = await launch();
  try {
    const resumes = [
      { id: "res_primary", title: "Primary résumé", createdAt: 1, updatedAt: 1, template: "jake", subsetEnabled: false, manualOrder: false, latexMode: "generated", customLatex: "", defaults: { experienceIds: [], projectIds: [] } },
      { id: "res_recent", title: "Newer résumé", createdAt: 2, updatedAt: 5, template: "jake", subsetEnabled: true, manualOrder: true, latexMode: "generated", customLatex: "", defaults: { experienceIds: ["exp-harbor"], projectIds: [] } },
    ];
    await session.context.route(`${APP}/api/database/workspace/me`, (route) =>
      route.fulfill({ json: { workspace: { settings: { aiProvider: "groq", primaryResumeId: "res_primary" }, applicationAnswerDocs: [], resumes } } }));
    const builds: { resumeDoc?: { id: string } }[] = [];
    await session.context.route(`${APP}/api/extension/resume-pdf`, (route) => {
      builds.push(route.request().postDataJSON());
      return route.fulfill({ contentType: "application/pdf", body: "%PDF-1.4\n%%EOF", headers: { "X-Resume-Filename": "Alex_Chen_Resume.pdf" } });
    });
    // Workday: no name, label or accept list on the input; the section says what it is.
    const html = `<!doctype html><meta charset="utf-8"><title>My Experience</title><form id="application_form">
      <label for="first">First name *</label><input id="first">
      <section><h3>Resume/CV</h3><div data-automation-id="file-upload-drop-zone">
        <p>Drop file here</p><button type="button">Select files</button>
        <input type="file" data-automation-id="file-upload-input-ref" style="position:absolute;opacity:0;width:1px;height:1px">
      </div></section></form>`;
    const { page, panel } = await openOn(session, `${SITE}/jobs/1/apply`, html);
    await expectSoon(panel.locator("#af-primary-note")).toContainText("Primary résumé");
    await expect(panel.locator("#af-attach-resume")).toHaveCount(0); // no picker in the sidebar
    await panel.locator("#btn-hero-autofill").click();
    await expectSoon(panel.locator("#autofill-result")).toContainText("Attached Alex_Chen_Resume.pdf");
    const file = page.locator('input[type="file"]');
    expect(await file.evaluate((el: HTMLInputElement) => [el.files?.[0]?.name, el.files?.[0]?.type])).toEqual(["Alex_Chen_Resume.pdf", "application/pdf"]);
    expect(builds.map((b) => b.resumeDoc?.id)).toEqual(["res_primary"]);

    // Running autofill again doesn't attach a second copy.
    await panel.locator("#btn-hero-autofill").click();
    await expectSoon(panel.locator("#btn-hero-autofill")).toBeEnabled();
    expect(builds).toHaveLength(1);
  } finally { await session.context.close(); }
});

test("the sidebar writes a cover letter and attaches it as a PDF or pastes it into the form", async () => {
  const session = await launch();
  try {
    const letter = "Dear Acme Hiring Team,\n\nI build TypeScript services.\n\nSincerely,\nAlex Chen";
    let generated: Record<string, unknown> | null = null;
    await session.context.route(`${APP}/api/ai/generate`, (route) => {
      generated = route.request().postDataJSON();
      return route.fulfill({ json: { outputMarkdown: letter, companyName: "Acme", removedClaims: [{ sentence: "I ran Kubernetes.", unsupported: ["Kubernetes"] }] } });
    });
    const pdfs: { letter: string }[] = [];
    await session.context.route(`${APP}/api/extension/cover-letter-pdf`, (route) => {
      pdfs.push(route.request().postDataJSON());
      return route.fulfill({ contentType: "application/pdf", body: "%PDF-1.4\n%%EOF", headers: { "X-Resume-Filename": "Alex_Chen_Cover_Letter.pdf" } });
    });
    const jdHtml = `<div class="job-description"><h3>Requirements</h3><ul><li>TypeScript</li></ul><p>${"Build the product with the team. ".repeat(10)}</p></div>`;
    const greenhouse = `<!doctype html><meta charset="utf-8"><title>Apply</title>${jdHtml}<form id="application_form">
      <label for="resume">Resume/CV</label><input id="resume" type="file" accept=".pdf">
      <label for="cover_letter">Cover Letter</label><input id="cover_letter" type="file" accept=".pdf"></form>`;
    const { page, panel } = await openOn(session, `${SITE}/jobs/1/apply`, greenhouse);
    await panel.locator("#btn-cl-generate").click();
    await expectSoon(panel.locator("#cl-text")).toHaveValue(letter);
    expect(generated).toMatchObject({ kind: "coverLetter" });
    await expectSoon(panel.locator("#cl-removed")).toContainText("Kubernetes");
    await expectSoon(panel.locator("#cl-attach-hint")).toContainText("Cover Letter");

    // The user's edit is what gets attached.
    await panel.locator("#cl-text").fill(letter.replace("TypeScript services", "TypeScript and React services"));
    await panel.locator("#btn-cl-attach").click();
    await expectSoon(panel.locator("#toast")).toHaveText("Cover letter attached");
    expect(await page.locator("#cover_letter").evaluate((el: HTMLInputElement) => el.files?.[0]?.name)).toBe("Alex_Chen_Cover_Letter.pdf");
    expect(await page.locator("#resume").evaluate((el: HTMLInputElement) => el.files?.length)).toBe(0);
    expect(pdfs[0].letter).toContain("TypeScript and React services");

    // A form with a cover letter text box gets the text instead.
    const lever = `<!doctype html><meta charset="utf-8"><title>Apply</title>${jdHtml}<form id="application_form">
      <label for="cl">Cover letter</label><textarea id="cl"></textarea></form>`;
    await session.context.route(`${SITE}/jobs/2/apply`, (route) => route.fulfill({ contentType: "text/html", body: lever }));
    await page.goto(`${SITE}/jobs/2/apply`);
    await togglePanel(session, page);
    await panel.locator("#btn-cl-generate").click();
    await expectSoon(panel.locator("#btn-cl-attach")).toHaveText("Paste into the form");
    await panel.locator("#btn-cl-attach").click();
    await expect.poll(() => page.locator("#cl").inputValue()).toContain("I build TypeScript services.");
  } finally { await session.context.close(); }
});

test("a tailored résumé is attached under the candidate's name, not as 'tailored'", async () => {
  const session = await launch();
  try {
    await session.context.route(`${APP}/api/ai/generate`, (route) => route.fulfill({ json: {
      selectedExperienceIds: [], selectedProjectIds: [], experienceBulletsById: {}, projectBulletsById: {}, bulletChanges: [], metricWarnings: [],
    } }));
    // An app that doesn't name the file: the extension names it after the profile.
    await session.context.route(`${APP}/api/extension/resume-pdf`, (route) =>
      route.fulfill({ contentType: "application/pdf", body: "%PDF-1.4\n%%EOF", headers: { "X-Resume-Pages": "1" } }));
    const html = `<!doctype html><meta charset="utf-8"><title>Apply</title><div class="job-description"><h3>Requirements</h3><ul><li>TypeScript</li></ul>
      <p>${"Build the product with the team. ".repeat(10)}</p></div>
      <form id="application_form"><label for="cv">Resume/CV</label><input id="cv" type="file" accept=".pdf"></form>`;
    const { page, panel } = await openOn(session, `${SITE}/jobs/1/apply`, html);
    await panel.locator("#btn-optimize-resume-ext").click();
    await expectSoon(panel.locator("#btn-attach-tailored-resume")).toBeEnabled();
    await panel.locator("#btn-attach-tailored-resume").click();
    const name = () => page.locator("#cv").evaluate((el: HTMLInputElement) => el.files?.[0]?.name ?? "");
    await expect.poll(name).toBe(`${profile.name.replace(/\s+/g, "_")}_Resume.pdf`);
    expect(await name()).not.toMatch(/tailor/i);
  } finally { await session.context.close(); }
});
