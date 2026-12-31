import { test, expect, chromium, type BrowserContext, type Page, type Worker } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { applyListChanges } from "../../app/lib/database/workspace-row";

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

/** The user's own prompts, as the app's settings hold them. */
const SYNCED_PROMPTS = { answer: { prompt: "", skill: "Write like I talk." } };

type Session = { context: BrowserContext; worker: Worker; workspace: { docs: Record<string, unknown>[]; applications: Record<string, unknown>[] }; aiCalls: () => number; auth: { signedIn: boolean } };

async function launch(opts: { appUp?: boolean; colorScheme?: "light" | "dark"; signedIn?: boolean } = {}): Promise<Session> {
  const extension = path.resolve("chrome-extension");
  const context = await chromium.launchPersistentContext(test.info().outputPath("profile"), {
    channel: "chromium",
    headless: true,
    viewport: { width: 1100, height: 860 },
    colorScheme: opts.colorScheme ?? "light",
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
  const workspace = { docs: [] as Record<string, unknown>[], applications: [] as Record<string, unknown>[] };
  const auth = { signedIn: opts.signedIn ?? true };
  let aiCalls = 0;
  await context.route(`${APP}/**`, async (route) => {
    if (opts.appUp === false) return route.abort();
    const url = route.request().url();
    if (url.endsWith("/api/auth/session")) return route.fulfill({ json: auth.signedIn ? { user: { id: "u1", name: profile.name, email: "candidate@example.com" } } : {} });
    if (!auth.signedIn && url.includes("/api/database/")) return route.fulfill({ status: 401, json: { error: "Unauthorized" } });
    if (url.endsWith("/profiles/me")) return route.fulfill({ json: { profile } });
    if (url.endsWith("/workspace/me")) {
      // A PUT is a partial patch: saved answers from the sidebar, applications from the tracker.
      if (route.request().method() === "PUT") {
        const patch = route.request().postDataJSON();
        if (patch.applicationAnswerDocs) workspace.docs = patch.applicationAnswerDocs;
        if (patch.applications) workspace.applications = patch.applications;
        // Item-level changes, applied the way the server does.
        workspace.docs = applyListChanges(workspace.docs as { id: string }[], patch.changes?.applicationAnswerDocs);
        workspace.applications = applyListChanges(workspace.applications as { id: string }[], patch.changes?.applications);
      }
      return route.fulfill({ json: { workspace: { settings: { aiProvider: "groq", aiPrompts: SYNCED_PROMPTS }, applicationAnswerDocs: workspace.docs, applications: workspace.applications } } });
    }
    // Generation only; the Ollama warm-up ping (ollama-health) writes nothing.
    if (url.includes("/api/ai/") && !url.includes("/ollama-health")) aiCalls++;
    return route.fulfill({ status: 503, body: "AI provider is not configured" });
  });
  await worker.evaluate((appUrl) => (globalThis as any).chrome.storage.local.set({ appUrl }), APP); // eslint-disable-line @typescript-eslint/no-explicit-any
  return { context, worker, workspace, aiCalls: () => aiCalls, auth };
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

test("syncing with no app tab keeps the device's AI keys, and one autofill run logs the job once", async () => {
  const session = await launch();
  try {
    // Keys come only from an app tab's device storage; the cloud copy never has them.
    await session.worker.evaluate(() => (globalThis as any).chrome.storage.local.set({ geminiApiKey: "device-key", aiProviderKeys: { openai: "sk-device" }, workspaceOwner: "u1" })); // eslint-disable-line @typescript-eslint/no-explicit-any
    const { page, panel } = await openOn(session, `${SITE}/jobs/1/apply`, form);
    await expectSoon(panel.locator("#af-autofill-status-title")).toHaveText("4 ready, 2 to answer");
    const stored = () => session.worker.evaluate(() => (globalThis as any).chrome.storage.local.get(["aiProvider", "geminiApiKey", "aiProviderKeys", "workspaceOwner"])); // eslint-disable-line @typescript-eslint/no-explicit-any
    await expect.poll(async () => (await stored()).aiProvider).toBe("groq"); // the sync ran
    expect(await stored()).toMatchObject({ geminiApiKey: "device-key", aiProviderKeys: { openai: "sk-device" }, workspaceOwner: "u1" });

    await panel.locator("#btn-hero-autofill").click();
    await expectSoon(panel.locator("#autofill-result")).toContainText("Filled 4 fields");
    await expect.poll(() => session.workspace.applications.length).toBe(1);
    const events = (session.workspace.applications[0].events as { type: string }[]).filter((e) => e.type === "autofill");
    expect(events).toHaveLength(1);
    await expectSoon(panel.locator("#autofill-result")).toContainText("Logged to Applications");
    await expectSoon(page.locator("#email")).toHaveValue(profile.email);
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
    await expectSoon(panel.locator("#autofill-result")).toContainText(/Filled 4 fields\..*Skipped 2/);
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

test("a filled answer says where it came from, and saved answers can be edited or deleted from the sidebar", async () => {
  const session = await launch();
  try {
    session.workspace.docs = [
      { id: "pay-1", question: "Expected salary", title: "Expected salary", templateAnswer: "76000", source: "", createdAt: 1, updatedAt: 1 },
      { id: "other-1", question: "Other question", title: "Other", templateAnswer: "Kept", source: "", createdAt: 1, updatedAt: 2 },
    ];
    const payForm = `<!doctype html><meta charset="utf-8"><title>Apply</title><form onsubmit="event.preventDefault()">
      <label for="email">Email</label><input id="email">
      <label for="pay">What are your salary expectations? Please include the amount and currency:</label><input id="pay"></form>`;
    const { page, panel } = await openOn(session, `${SITE}/jobs/2/apply`, payForm);
    await panel.locator("#btn-hero-autofill").click();
    await expectSoon(page.locator("#pay")).toHaveValue("76000");

    const pay = panel.locator(".field-item").filter({ hasText: "salary expectations" });
    await expectSoon(pay.locator(".row-source")).toHaveText("Saved answer to “Expected salary”");
    await expectSoon(panel.locator(".field-item").filter({ hasText: "Email" }).locator(".row-source")).toHaveText("From your profile");

    await shot(page, "answer-sources");
    // Editing changes the saved answer it came from, in the app, and refills the field.
    await pay.getByRole("button", { name: "Edit" }).click();
    await shot(page, "answer-edit");
    await pay.locator("textarea").fill("90,000 USD");
    await pay.getByRole("button", { name: "Save and fill" }).click();
    await expectSoon(page.locator("#pay")).toHaveValue("90,000 USD");
    await expect.poll(() => session.workspace.docs.map((d) => `${d.id}=${d.templateAnswer}`)).toEqual(["pay-1=90,000 USD", "other-1=Kept"]);

    await expectSoon(panel.locator("#af-error")).toBeHidden();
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
    await expectSoon(panel.locator("#autofill-result")).toContainText(/Filled 6 fields\..*Skipped 3/);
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
    await expectSoon(panel.locator("#autofill-result")).toContainText(/Filled 4 fields\..*Skipped 2/);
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

test("autofill adds the first job on Workday's empty Work Experience section, and never clicks Education's Add", async () => {
  const session = await launch();
  try {
    // A fresh Workday "My Experience" page: each section has only a heading and an Add button.
    const html = `<!doctype html><meta charset="utf-8"><title>My Experience</title><form onsubmit="event.preventDefault()">
      <div role="group" aria-labelledby="we-h"><h3 id="we-h">Work Experience</h3><div id="we-list"></div>
        <button type="button" data-automation-id="add-button" id="we-add">Add</button></div>
      <div role="group" aria-labelledby="ed-h"><h3 id="ed-h">Education</h3><div id="ed-list"></div>
        <button type="button" data-automation-id="add-button" id="ed-add">Add</button></div></form>
      <script>let n = 0; window.eduAdds = 0;
        document.querySelector('#we-add').onclick = () => { n++; document.querySelector('#we-list').insertAdjacentHTML('beforeend', '<div data-automation-id="workExperience-' + n + '"><label>Job Title<input data-automation-id="jobTitle"></label><label>Company<input data-automation-id="company"></label></div>'); document.querySelector('#we-add').textContent = 'Add Another'; };
        // Education's own step may add its entry afterwards; work history must never click it.
        document.querySelector('#ed-add').onclick = () => { if (n < ${profile.experience.length}) window.eduAdds++; };</script>`;
    const { page, panel } = await openOn(session, `${SITE}/jobs/35/apply`, html);
    await expectSoon(panel.locator("#btn-hero-autofill")).toBeEnabled();
    await panel.locator("#btn-hero-autofill").click();
    const expected = profile.experience.map((e: { company: string }) => e.company);
    await expectSoon(page.locator('[data-automation-id="company"]')).toHaveCount(expected.length);
    expect(await page.locator('[data-automation-id="company"]').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))).toEqual(expected);
    expect(await page.evaluate(() => (window as unknown as { eduAdds: number }).eduAdds)).toBe(0);
  } finally { await session.context.close(); }
});

test("Workday's MM/YYYY date boxes get typed into, since they ignore values set directly", async () => {
  const session = await launch();
  try {
    // Like Workday: each part is a spinbutton that only takes key presses and
    // puts back any value written straight into it.
    const date = (label: string, id: string) => `<div class="date"><label>${label}</label><div role="group">
      <input id="${id}-m" type="text" role="spinbutton" aria-label="Month" data-automation-id="dateSectionMonth-input"><div data-automation-id="dateSectionMonth-display">MM</div>/
      <input id="${id}-y" type="text" role="spinbutton" aria-label="Year" data-automation-id="dateSectionYear-input"><div data-automation-id="dateSectionYear-display">YYYY</div></div></div>`;
    const html = `<!doctype html><meta charset="utf-8"><title>Apply</title><form onsubmit="event.preventDefault()">
      <div data-automation-id="workExperienceSection"><h3>Work Experience</h3><div data-automation-id="workExperience-1">
        <label>Job Title<input data-automation-id="jobTitle"></label><label>Company<input data-automation-id="company"></label>
        <label><input type="checkbox" data-automation-id="currentlyWorkHere"> I currently work here</label>
        ${date("From", "from")}${date("To", "to")}</div></div></form>
      <script>
        for (const el of document.querySelectorAll('[role="spinbutton"]')) {
          let digits = "";
          const max = el.getAttribute("aria-label") === "Month" ? 2 : 4;
          el.addEventListener("keydown", (e) => {
            if (!/^\\d$/.test(e.key)) return;
            e.preventDefault();
            digits = (digits + e.key).slice(-max);
            el.value = digits; el.setAttribute("aria-valuenow", digits);
            el.nextElementSibling.textContent = digits;
          });
          el.addEventListener("input", () => { el.value = digits; });
        }
      </script>`;
    const { page, panel } = await openOn(session, `${SITE}/jobs/31/apply`, html);
    await panel.locator("#btn-fill-experience").click();
    await expectSoon(panel.locator("#autofill-result")).toContainText("Filled 1 work experience");
    const job = profile.experience[0]; // 2025-05 to 2025-12
    await expect(page.locator('[data-automation-id="company"]')).toHaveValue(job.company);
    await expect(page.locator("#from-m")).toHaveAttribute("aria-valuenow", job.start.slice(5, 7));
    await expect(page.locator("#from-y")).toHaveAttribute("aria-valuenow", job.start.slice(0, 4));
    await expect(page.locator("#to-m")).toHaveAttribute("aria-valuenow", job.end.slice(5, 7));
    await expect(page.locator("#to-y")).toHaveAttribute("aria-valuenow", job.end.slice(0, 4));
  } finally { await session.context.close(); }
});

test("autofill fills a Workday 'My Experience' page: valid dates, education, websites and skills", async () => {
  const session = await launch();
  try {
    // Date parts take only key presses; leaving the date while it's incomplete
    // shows "Invalid Date" and, like Workday, that error stays.
    const date = (label: string, id: string, month = true) => `<div class="date"><label>${label}</label><div role="group" class="dgroup">
      ${month ? `<input id="${id}-m" type="text" role="spinbutton" aria-label="Month" data-automation-id="dateSectionMonth-input"><div data-automation-id="dateSectionMonth-display">MM</div>/` : ""}
      <input id="${id}-y" type="text" role="spinbutton" aria-label="Year" data-automation-id="dateSectionYear-input"><div data-automation-id="dateSectionYear-display">YYYY</div></div>
      <p class="err" id="${id}-err"></p></div>`;
    const section = (title: string, id: string) => `<div role="group" id="${id}"><h3>${title}</h3><div class="entries"></div><button type="button" class="add">Add</button></div>`;
    const html = `<!doctype html><meta charset="utf-8"><title>My Experience</title><form onsubmit="event.preventDefault()">
      <div data-automation-id="workExperienceSection"><h3>Work Experience</h3><div data-automation-id="workExperience-1">
        <label>Job Title<input data-automation-id="jobTitle"></label><label>Company<input data-automation-id="company"></label>
        <label><input type="checkbox" data-automation-id="currentlyWorkHere"> I currently work here</label>
        ${date("From", "from")}${date("To", "to")}</div></div>
      ${section("Education", "edu")}${section("Certifications", "cert")}${section("LinkedIn", "web")}
      <div role="group" id="skills"><h3>Skills</h3><label for="sk">Type to Add Skills</label><input id="sk" type="text" data-uxi-widget-type="selectinput">
        <ul id="sk-list" role="listbox"></ul><div id="sk-chosen"></div></div></form>
      <script>
        const wire = (root) => {
          for (const el of root.querySelectorAll('[role="spinbutton"]')) {
            let digits = "";
            const max = el.getAttribute("aria-label") === "Month" ? 2 : 4;
            el.addEventListener("keydown", (e) => {
              if (!/^\\d$/.test(e.key)) return;
              e.preventDefault();
              digits = (digits + e.key).slice(-max);
              el.value = digits; el.setAttribute("aria-valuenow", digits);
              el.nextElementSibling.textContent = digits;
            });
            el.addEventListener("input", () => { el.value = digits; });
          }
          for (const g of root.querySelectorAll(".dgroup")) {
            g.addEventListener("focusout", (e) => {
              if (g.contains(e.relatedTarget)) return;
              const parts = [...g.querySelectorAll("input")].map((i) => i.value);
              if (parts.some((p) => !p)) g.parentElement.querySelector(".err").textContent = "Invalid Date: " + parts.join("/");
            });
          }
          for (const btn of root.querySelectorAll('button[aria-haspopup="listbox"]')) {
            btn.addEventListener("click", () => {
              const list = btn.nextElementSibling;
              list.innerHTML = ["Associate's Degree", "Bachelor's Degree", "Master's Degree"].map((o) => '<li role="option">' + o + '</li>').join("");
              for (const li of list.children) li.addEventListener("click", () => { btn.textContent = li.textContent; list.innerHTML = ""; });
            });
          }
        };
        wire(document);
        const entry = { edu: (n) => '<label>School or University<input id="school' + n + '"></label>' +
            '<label id="deg' + n + '-l">Degree</label><button type="button" aria-haspopup="listbox" aria-labelledby="deg' + n + '-l" id="deg' + n + '">Select One</button><ul role="listbox"></ul>' +
            '<label>Field of Study<input id="field' + n + '"></label><label>Overall Result (GPA)<input id="gpa' + n + '"></label>' +
            ${JSON.stringify(date("From", "PFX-from", false) + date("To", "PFX-to", false))}.replaceAll("PFX", "edu" + n),
          web: (n) => '<label>URL<input id="url' + n + '"></label>', cert: () => '<label>Certification<input></label>' };
        for (const sec of ["edu", "web", "cert"]) {
          let n = 0;
          document.querySelector("#" + sec + " .add").onclick = () => {
            const div = document.createElement("div"); div.className = "entry"; div.innerHTML = entry[sec](n++);
            document.querySelector("#" + sec + " .entries").appendChild(div); wire(div);
          };
        }
        const catalog = ["TypeScript", "Python", "SQL", "Java", "JavaScript", "React", "Docker", "Amazon Web Services (AWS)", "Linux"];
        const sk = document.getElementById("sk");
        sk.addEventListener("keydown", (e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          const q = sk.value.toLowerCase();
          const list = document.getElementById("sk-list");
          list.innerHTML = catalog.filter((c) => q && c.toLowerCase().includes(q)).map((c) => '<li role="option">' + c + '</li>').join("");
          for (const li of list.children) li.addEventListener("click", () => {
            document.getElementById("sk-chosen").insertAdjacentHTML("beforeend", "<span>" + li.textContent + "</span>\\n");
            list.innerHTML = ""; sk.value = "";
          });
        });
      </script>`;
    const { page, panel } = await openOn(session, `${SITE}/jobs/32/apply`, html);
    await expectSoon(panel.locator("#btn-hero-autofill")).toBeEnabled();
    await panel.locator("#btn-hero-autofill").click();
    await expect(panel.locator("#autofill-result")).toContainText("Added 1 school, 3 websites, 8 skills", { timeout: 60_000 });

    // Work dates are whole and Workday has nothing to complain about.
    const job = [...profile.experience].sort((a: { start: string }, b: { start: string }) => b.start.localeCompare(a.start))[0];
    await expect(page.locator("#from-m")).toHaveAttribute("aria-valuenow", job.start.slice(5, 7));
    await expect(page.locator("#from-y")).toHaveAttribute("aria-valuenow", job.start.slice(0, 4));
    await expect(page.locator("#to-y")).toHaveAttribute("aria-valuenow", job.end.slice(0, 4));
    await expect(page.locator("#from-err")).toHaveText("");
    await expect(page.locator("#to-err")).toHaveText("");

    // Education: one entry, the degree picked from the dropdown, field and GPA split out.
    const edu = profile.education[0];
    await expect(page.locator("#edu .entry")).toHaveCount(1);
    await expect(page.locator("#school0")).toHaveValue(edu.school);
    await expect(page.locator("#deg0")).toHaveText("Bachelor's Degree");
    await expect(page.locator("#field0")).toHaveValue("Computer Science");
    await expect(page.locator("#gpa0")).toHaveValue("3.80");
    await expect(page.locator("#edu0-from-y")).toHaveAttribute("aria-valuenow", "2022");
    await expect(page.locator("#edu0-to-y")).toHaveAttribute("aria-valuenow", "2026");
    await expect(page.locator("#edu0-from-err")).toHaveText("");

    // Every profile link gets its own entry; certifications are left alone.
    const urls = page.locator("#web input");
    await expect(urls).toHaveCount(profile.links.length);
    expect(await urls.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))).toEqual(profile.links.map((l: { url: string }) => l.url));
    await expect(page.locator("#cert .entry")).toHaveCount(0);

    // Skills: only those the list offers, each picked from it.
    const chosen = (await page.locator("#sk-chosen span").allTextContents()).sort();
    expect(chosen).toEqual(["Amazon Web Services (AWS)", "Docker", "Java", "Linux", "Python", "React", "SQL", "TypeScript"].sort());
    await expect(page.locator("#sk")).toHaveValue("");

    // A second run adds nothing.
    await panel.locator("#btn-hero-autofill").click();
    await expectSoon(panel.locator("#btn-hero-autofill")).toBeEnabled();
    await expect(page.locator("#edu .entry")).toHaveCount(1);
    await expect(urls).toHaveCount(profile.links.length);
    expect((await page.locator("#sk-chosen span").allTextContents()).length).toBe(chosen.length);
  } finally { await session.context.close(); }
});

test("links go into the box named for their site, never another site's", async () => {
  const session = await launch();
  try {
    // Lever-style: a "Links" section with one box per site.
    const html = `<!doctype html><meta charset="utf-8"><title>Apply</title><form id="application_form" onsubmit="event.preventDefault()">
      <div class="section"><h4>Links</h4>
        <label for="tw">Twitter URL</label><input id="tw" type="text">
        <label for="li">LinkedIn URL</label><input id="li" type="text">
        <label for="gh">GitHub URL</label><input id="gh" type="text">
        <label for="pf">Portfolio URL</label><input id="pf" type="text"></div></form>`;
    const { page, panel } = await openOn(session, `${SITE}/jobs/33/apply`, html);
    await expectSoon(panel.locator("#btn-hero-autofill")).toBeEnabled();
    await panel.locator("#btn-hero-autofill").click();
    const url = (label: string) => profile.links.find((l: { label: string }) => l.label === label).url;
    await expectSoon(page.locator("#li")).toHaveValue(url("LinkedIn"));
    await expect(page.locator("#gh")).toHaveValue(url("GitHub"));
    await expect(page.locator("#pf")).toHaveValue(url("Portfolio"));
    await expect(page.locator("#tw")).toHaveValue("");
  } finally { await session.context.close(); }
});

test("a phone box with its own country-code picker gets the number without the code", async () => {
  const session = await launch();
  try {
    // Workday: "Country Phone Code" dropdown, then a digits-only number box. A plain form keeps the saved format.
    const html = `<!doctype html><meta charset="utf-8"><title>Apply</title><form id="application_form" onsubmit="event.preventDefault()">
      <div data-automation-id="phoneNumberSection">
        <div data-automation-id="formField-countryPhoneCode"><label for="cc">Country Phone Code</label>
          <input id="cc" data-automation-id="countryPhoneCode" value="United States of America (+1)" readonly></div>
        <div data-automation-id="formField-phoneNumber"><label for="wd">Phone Number</label>
          <input id="wd" type="text" data-automation-id="phone-number"></div>
      </div>
      <div class="iti"><label for="iti">Mobile phone</label><input id="iti" type="tel"></div>
      <div><label for="plain">Phone</label><input id="plain" type="tel"></div></form>`;
    const { page, panel } = await openOn(session, `${SITE}/jobs/34/apply`, html);
    await expectSoon(panel.locator("#btn-hero-autofill")).toBeEnabled();
    await panel.locator("#btn-hero-autofill").click();
    await expectSoon(page.locator("#wd")).toHaveValue("2025550148");
    await expect(page.locator("#iti")).toHaveValue("202-555-0148");
    await expect(page.locator("#plain")).toHaveValue(profile.phone);
    await expect(page.locator("#cc")).toHaveValue("United States of America (+1)");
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
    await expect(panel.locator("#account")).toHaveAttribute("data-status", "offline");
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

test("single-line boxes that ask an open-ended question get an AI button; fact fields don't", async () => {
  const session = await launch();
  try {
    await session.context.route(`${APP}/api/ai/generate`, (route) =>
      route.fulfill({ json: { optimizedAnswer: "Our deploys kept failing.\n\nI rewrote the pipeline." } }));
    const box = "display:block;width:600px;height:40px;margin-bottom:24px";
    const html = `<!doctype html><meta charset="utf-8"><title>Application questions</title>
      <form id="application_form">
        <label for="impact">What is the most meaningful impact you've had as an engineer? Briefly describe the problem, your role, and the outcome. 3–5 sentences is plenty.</label>
        <input id="impact" type="text" style="${box}">
        <label for="hard">Describe a technically complex problem you worked on and how you approached it. Focus on what made it hard and the tradeoffs you had to make. 3–5 sentences is plenty.</label>
        <input id="hard" type="text" style="${box}">
        <label for="startup">What startup or founder experience do you have? *</label>
        <input id="startup" type="text" style="${box}">
        <label for="tools">What experience do you have using tools like Claude Code, OpenClaw, or similar AI-assisted development environments?</label>
        <input id="tools" type="text" style="${box}">
        <label for="li">What is your LinkedIn profile URL?</label><input id="li" type="text" style="${box}">
        <label for="auth">Are you legally authorized to work in the United States?</label><input id="auth" type="text" style="${box}">
        <label for="years">How many years of professional experience do you have?</label><input id="years" type="text" style="${box}">
        <label for="hear">How did you hear about this job?</label><input id="hear" type="text" style="${box}">
        <label for="city">City</label><input id="city" type="text" style="${box}">
      </form>`;
    const { page } = await openOn(session, `${SITE}/jobs/11/apply`, html);
    const btns = page.locator(".ro-ai-gen-btn");
    await expectSoon(btns).toHaveCount(4);
    // Each button sits inside its one-line box.
    for (const [i, id] of ["#impact", "#hard", "#startup", "#tools"].entries()) {
      await expectSoon(btns.nth(i)).toBeVisible();
      const [b, f] = [await btns.nth(i).boundingBox(), await page.locator(id).boundingBox()];
      expect(b && f && b.y >= f.y && b.y + b.height <= f.y + f.height && b.x + b.width <= f.x + f.width).toBe(true);
    }
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "essay-buttons.png"), clip: { x: 0, y: 0, width: 640, height: 520 } });
    // The answer lands in the one-line box with its paragraphs joined by a space.
    await btns.nth(0).click();
    await page.locator('.ro-ai-menu [data-act="generate"]').click();
    await expectSoon(page.locator("#impact")).toHaveValue("Our deploys kept failing. I rewrote the pipeline.");
  } finally { await session.context.close(); }
});

test("the generate-with-instructions box keeps what was typed, whatever the page does", async () => {
  const session = await launch();
  try {
    const sent: Record<string, unknown>[] = [];
    await session.context.route(`${APP}/api/ai/generate`, (route) => {
      sent.push(route.request().postDataJSON());
      return route.fulfill({ json: { optimizedAnswer: "I led the API migration." } });
    });
    // A page that styles every textarea and button, ticks a clock, counts the
    // keys it sees, and removes elements it didn't render.
    const html = `<!doctype html><meta charset="utf-8"><title>Apply</title>
      <style>textarea { line-height: 0.2 !important; letter-spacing: 3px !important } button { display: block !important }</style>
      <form id="application_form"><label for="why">Describe a project you led and why it mattered.</label>
        <textarea id="why" style="display:block;width:500px;height:150px"></textarea><p id="clock"></p></form>
      <script>
        let n = 0; setInterval(() => { document.getElementById("clock").textContent = "tick " + n++; }, 300);
        window.keys = 0; document.addEventListener("keydown", () => window.keys++);
        window.sweep = () => { for (const c of [...document.documentElement.children]) if (c.className.includes("menu")) c.remove(); };
      </script>`;
    const { page } = await openOn(session, `${SITE}/jobs/13/apply`, html);
    await expectSoon(page.locator(".ro-ai-gen-btn")).toHaveCount(1);
    await page.locator(".ro-ai-gen-btn").click();
    await page.locator('.ro-ai-menu [data-act="custom"]').click();
    await expect(page.locator('.ro-ai-menu [data-act="generate"]')).toBeHidden();
    const box = page.locator(".ro-ai-menu textarea");
    await box.pressSequentially("Use my backend role", { delay: 10 });
    expect(await box.evaluate((e) => [getComputedStyle(e).letterSpacing, parseFloat(getComputedStyle(e).lineHeight) > 12])).toEqual(["normal", true]);
    expect(await page.evaluate(() => (window as any).keys)).toBe(0); // eslint-disable-line @typescript-eslint/no-explicit-any
    await page.evaluate(() => (window as any).sweep()); // eslint-disable-line @typescript-eslint/no-explicit-any
    await page.waitForTimeout(2500);
    await expect(box).toHaveValue("Use my backend role");
    await page.locator('.ro-ai-menu [data-act="submit"]').click();
    await expectSoon(page.locator("#why")).toHaveValue("I led the API migration.");
    expect(sent[0].customInstructions).toBe("Use my backend role");
    await expect(page.locator(".ro-ai-menu")).toHaveCount(0);
  } finally { await session.context.close(); }
});

test("an AI answer is asked the whole question, with the form's other answers and the applicant's own draft", async () => {
  const session = await launch();
  try {
    const sent: Record<string, unknown>[] = [];
    await session.context.route(`${APP}/api/ai/generate`, (route) => {
      sent.push(route.request().postDataJSON());
      return route.fulfill({ json: { optimizedAnswer: "I haven't worked with older adults yet, but I mentor junior teammates every week." } });
    });
    const other = "Last term we built an inventory tracker that scans barcode labels and syncs warehouse stock counts.";
    // Ashby-style: a short label, the real questions in a description under it, a character counter.
    const html = `<!doctype html><meta charset="utf-8"><title>Apply</title><form id="application_form">
      <div class="question"><label for="fit">Tell us why you're a fit for this role</label>
        <p>Why are you interested in this role? What is your experience working with older adults and their families?</p>
        <textarea id="fit" style="display:block;width:420px;height:140px">I like this</textarea><span>11/1000</span></div>
      <div class="question"><label for="story">What's the most memorable thing you've done for a family?</label>
        <textarea id="story" style="display:block;width:420px;height:140px">${other}</textarea></div></form>`;
    const { page } = await openOn(session, `${SITE}/jobs/12/apply`, html);
    // Opening the panel syncs settings, including the user's own prompts and skills.
    await expect.poll(() => session.worker.evaluate(async () =>
      (await (globalThis as any).chrome.storage.local.get("aiPrompts")).aiPrompts), { timeout: 20_000 }).toEqual(SYNCED_PROMPTS); // eslint-disable-line @typescript-eslint/no-explicit-any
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
    expect(sent[0].aiPrompts).toEqual(SYNCED_PROMPTS);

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

test("autofill fills work experience like an applicant would: one entry per job, newest first, with dates", async () => {
  const session = await launch();
  try {
    // A plain form (no Workday markup): labelled inputs, year-only dates, a
    // "most recent" box and a link that adds another entry.
    const html = `<!doctype html><meta charset="utf-8"><title>Apply</title>
      <form id="application_form" onsubmit="event.preventDefault()">
      <label for="first">First name</label><input id="first">
      <section id="work"><h3>Work experience</h3><div id="entries"></div>
        <a href="#" id="add-work" onclick="event.preventDefault(); addEntry()">+ Add other work experience</a></section></form>
      <script>
        let n = 0;
        function addEntry() {
          const i = n++;
          const div = document.createElement("div");
          div.className = "entry";
          div.innerHTML = '<label for="co' + i + '">* Company</label><input id="co' + i + '" placeholder="Company">' +
            '<label for="ti' + i + '">* Job title</label><input id="ti' + i + '" placeholder="Job title">' +
            '<label for="sy' + i + '">* Start year</label><input id="sy' + i + '" placeholder="Start year">' +
            '<label for="ey' + i + '">End year</label><input id="ey' + i + '" placeholder="End year">' +
            '<label><input type="checkbox" id="recent' + i + '"> This is my most recent work experience</label>';
          document.getElementById("entries").appendChild(div);
        }
        addEntry();
      </script>`;
    const { page, panel } = await openOn(session, `${SITE}/jobs/30/apply`, html);
    await expectSoon(panel.locator("#btn-hero-autofill")).toBeEnabled();
    await panel.locator("#btn-hero-autofill").click();
    await expectSoon(panel.locator("#autofill-result")).toContainText("Added 3 jobs to work experience");

    const jobs = [...profile.experience].sort((a: { start: string }, b: { start: string }) => b.start.localeCompare(a.start));
    await expect(page.locator(".entry")).toHaveCount(3);
    for (const [i, job] of jobs.entries()) {
      await expect(page.locator(`#co${i}`)).toHaveValue(job.company);
      await expect(page.locator(`#ti${i}`)).toHaveValue(job.title);
      await expect(page.locator(`#sy${i}`)).toHaveValue(job.start.slice(0, 4));
      await expect(page.locator(`#ey${i}`)).toHaveValue(job.end.slice(0, 4));
      await expect(page.locator(`#recent${i}`)).toBeChecked({ checked: i === 0 });
    }

    // Running again changes nothing and adds no duplicates.
    await panel.locator("#btn-hero-autofill").click();
    await expectSoon(panel.locator("#btn-hero-autofill")).toBeEnabled();
    await expect(page.locator(".entry")).toHaveCount(3);
  } finally { await session.context.close(); }
});

test("Settings → AI apps: allow this site for AI apps, remove it, and copy the bridge setup", async () => {
  const session = await launch();
  const { page, panel } = await openOn(session, "https://careers.example.org/team", form);
  await panel.locator("#btn-toggle-view").click();
  await expect(panel.locator("#mcp-this-site")).toHaveText("This site: careers.example.org");
  const allowed = () => session.worker.evaluate(async () => (await (globalThis as any).chrome.storage.local.get("mcpAllowedSites")).mcpAllowedSites); // eslint-disable-line @typescript-eslint/no-explicit-any

  await panel.locator("#btn-mcp-allow").click();
  await expect(panel.locator("#btn-mcp-allow")).toHaveText("Remove this site");
  await expect(panel.locator("#mcp-sites")).toContainText("careers.example.org");
  expect(await allowed()).toEqual(["careers.example.org"]);

  await panel.locator("#mcp-sites [data-remove-site]").click();
  await expect(panel.locator("#btn-mcp-allow")).toHaveText("Allow this site");
  expect(await allowed()).toEqual([]);

  await panel.locator("#mcp-any-tab").check();
  expect(await session.worker.evaluate(async () => (await (globalThis as any).chrome.storage.local.get("mcpAnyTab")).mcpAnyTab)).toBe(true); // eslint-disable-line @typescript-eslint/no-explicit-any

  await panel.locator(".bridge-setup summary").click();
  const id = new URL(session.worker.url()).host;
  await expect(panel.locator("#mcp-setup-cmd")).toHaveValue(`curl -fsSL ${APP}/tailr-mcp.mjs -o tailr-mcp.mjs && node tailr-mcp.mjs install --extension-id=${id}`);
  await shot(page, "settings-ai-apps");

  // Applying for you: off by default; on shows the daily limit and the log of what AI apps sent.
  await expect(panel.locator("#mcp-allow-submit")).not.toBeChecked();
  await expect(panel.locator("#mcp-limit-row")).toBeHidden();
  await session.worker.evaluate(() => (globalThis as any).chrome.storage.local.set({ mcpApplications: [ // eslint-disable-line @typescript-eslint/no-explicit-any
    { url: "https://boards.greenhouse.io/acme/jobs/1", title: "Platform Engineer", company: "Acme", status: "submitted", submittedAt: new Date().toISOString(), resume: { kind: "tailored" } },
    { url: "javascript:alert(1)", title: "Odd", company: "", status: "not_submitted", submittedAt: new Date().toISOString() },
  ] }));
  await panel.locator("#mcp-allow-submit").check();
  expect(await session.worker.evaluate(async () => (await (globalThis as any).chrome.storage.local.get("mcpAllowSubmit")).mcpAllowSubmit)).toBe(true); // eslint-disable-line @typescript-eslint/no-explicit-any
  await expect(panel.locator("#mcp-limit-row")).toBeVisible();
  await panel.locator("#mcp-submit-limit").fill("5");
  await panel.locator("#mcp-submit-limit").blur();
  expect(await session.worker.evaluate(async () => (await (globalThis as any).chrome.storage.local.get("mcpSubmitDailyLimit")).mcpSubmitDailyLimit)).toBe(5); // eslint-disable-line @typescript-eslint/no-explicit-any
  await expect(panel.locator("#mcp-sent-count")).toHaveText("1 today · 1 total");
  await expect(panel.locator("#mcp-applications .app-row")).toHaveCount(2);
  await expect(panel.locator("#mcp-applications .app-row").first()).toContainText("Platform Engineer");
  await expect(panel.locator("#mcp-applications .app-row").first()).toContainText("tailored résumé");
  await expect(panel.locator("#mcp-applications a").nth(1)).toHaveAttribute("href", "#");
  await panel.locator("#mcp-applications").scrollIntoViewIfNeeded();
  await shot(page, "settings-applying");

  // Bridge status renders cleanly when disconnected, and batch progress board shows live rows.
  await expect(panel.locator("#mcp-bridge-status")).toHaveAttribute("data-state", "disconnected");
  await expect(panel.locator("#mcp-bridge-line")).toContainText("Claude bridge not connected");
  await panel.locator("#btn-toggle-view").click();
  await session.worker.evaluate(() => (globalThis as any).chrome.storage.local.set({ // eslint-disable-line @typescript-eslint/no-explicit-any
    mcpBatchRun: {
      id: "batch-1",
      startedAt: Date.now() - 4000,
      finishedAt: Date.now(),
      total: 2,
      items: [
        { index: 0, url: "https://boards.greenhouse.io/acme/jobs/1", tabId: 0, title: "Backend Engineer", company: "Acme", stage: "ready", fieldsFilled: 10, openCount: 1, resumeAttached: "Resume.pdf", resumeTailored: true, error: "" },
        { index: 1, url: "https://jobs.lever.co/beta/2", tabId: 0, title: "Platform Engineer", company: "Beta", stage: "tailoring", fieldsFilled: 8, openCount: 0, resumeAttached: "", resumeTailored: false, error: "" },
      ],
    },
  }));
  await expectSoon(panel.locator("#batch-board")).toBeVisible();
  await expect(panel.locator("#batch-list .batch-row")).toHaveCount(2);
  await expect(panel.locator("#batch-summary")).toContainText("1 of 2 ready");
  await panel.locator("#btn-batch-clear").click();
  await expect(panel.locator("#batch-board")).toBeHidden();
  await session.context.close();
});

test("the sidebar notices when the app is signed out, and picks up a sign-in made in another tab", async () => {
  const session = await launch({ signedIn: false });
  try {
    const { page, panel } = await openOn(session, `${SITE}/jobs/1`, posting("Backend Engineer", ["TypeScript"]));
    await expectSoon(panel.locator("#signed-out")).toBeVisible();
    await expect(panel.locator("#signed-out")).toContainText("You're signed out of Tailr");
    await expect(panel.locator("#not-connected")).toBeHidden();
    await expect(panel.locator("#account")).toHaveAttribute("data-status", "signed-out");
    await expect(panel.locator("#account")).toHaveText("Sign in");
    await shot(page, "signed-out");

    const [login] = await Promise.all([
      session.context.waitForEvent("request", (r) => r.url() === `${APP}/login` && r.isNavigationRequest()),
      panel.locator("#btn-sign-in").click(),
    ]);
    await login.frame().page().close();

    // Signing in elsewhere: the panel sees it on its next check and syncs.
    session.auth.signedIn = true;
    await page.bringToFront();
    await expectSoon(panel.locator("#signed-out")).toBeHidden();
    await expect(panel.locator("#account")).toHaveAttribute("data-status", "signed-in");
    await expect(panel.locator("#account-avatar")).toHaveText(/^[A-Z]{1,2}$/);
    await expectSoon(panel.locator("#prof-name")).toHaveText(profile.name);
    await panel.locator("#btn-toggle-view").click();
    await expect(panel.locator("#account-line")).toContainText(`Signed in as ${profile.name}`);
    await shot(page, "signed-in-settings");
  } finally { await session.context.close(); }
});

test("required questions are listed before optional ones", async () => {
  const session = await launch();
  try {
    // Optional questions first on the page; the sidebar puts the required ones on top.
    const html = `<!doctype html><meta charset="utf-8"><title>Apply</title><form id="application_form" onsubmit="event.preventDefault()">
      <label for="hear">How did you hear about us?</label><input id="hear">
      <label for="pronouns-x">Anything else we should know?</label><textarea id="pronouns-x"></textarea>
      <label for="start">Earliest start date *</label><input id="start">
      <label for="reloc">Are you open to relocating to Denver? *</label><input id="reloc" required></form>`;
    const { panel } = await openOn(session, `${SITE}/jobs/40/apply`, html);
    const labels = panel.locator("#af-questions-list > .field-item .row-label");
    await expectSoon(labels).toHaveText(["Earliest start date", "Are you open to relocating to Denver?", "How did you hear about us?", "Anything else we should know?"]);
    await expect(panel.locator("#af-questions-list > .rows-group")).toHaveText(["Required", "Optional"]);
  } finally { await session.context.close(); }
});

test("Workday skills are really picked: the click goes to the option inside the row", async () => {
  const session = await launch();
  try {
    // Shaped like Workday: the search box sits in a multiselect container with
    // the chosen pills; the results pop up at the end of <body>, and each
    // row (role=option) only reacts to clicks on its label or checkbox.
    const html = `<!doctype html><meta charset="utf-8"><title>My Experience</title><form onsubmit="event.preventDefault()">
      <label for="city">City</label><input id="city">
      <div role="group" id="skills"><h3>Skills</h3><label for="sk">Type to Add Skills</label>
        <div data-automation-id="multiselectInputContainer"><ul data-automation-id="selectedItemList" id="pills"></ul>
        <input id="sk" type="text" data-automation-id="searchBox"></div></div></form>
      <script>
        const catalog = ["TypeScript", "Python", "SQL", "Java", "JavaScript", "React", "Docker", "Amazon Web Services (AWS)", "Linux"];
        const sk = document.getElementById("sk");
        let popup = null;
        sk.addEventListener("keydown", (e) => {
          if (e.key === "Escape") { popup?.remove(); popup = null; return; }
          if (e.key !== "Enter") return;
          e.preventDefault();
          popup?.remove();
          popup = document.createElement("div");
          popup.setAttribute("data-automation-id", "activeListContainer");
          popup.setAttribute("role", "listbox");
          const q = sk.value.toLowerCase();
          popup.innerHTML = catalog.filter((c) => q && c.toLowerCase().includes(q)).map((c) =>
            '<div role="option" data-automation-id="menuItem" aria-selected="false"><div data-automation-id="promptLeafNode">' +
            '<div data-automation-id="checkboxPanel"><input type="checkbox" tabindex="-1"></div>' +
            '<div data-automation-id="promptOption" data-automation-label="' + c + '">' + c + '</div></div></div>').join("");
          for (const leaf of popup.querySelectorAll('[data-automation-id="promptLeafNode"]')) {
            leaf.addEventListener("click", () => {
              const name = leaf.querySelector('[data-automation-id="promptOption"]').textContent;
              const row = leaf.parentElement;
              if (row.getAttribute("aria-selected") === "true") return;
              row.setAttribute("aria-selected", "true");
              leaf.querySelector("input").checked = true;
              document.getElementById("pills").insertAdjacentHTML("beforeend",
                '<li data-automation-id="selectedItem" title="' + name + '"><div>' + name + '</div><button type="button" aria-label="Delete ' + name + '">×</button></li>');
            });
          }
          document.body.appendChild(popup);
        });
      </script>`;
    const { page, panel } = await openOn(session, `${SITE}/jobs/41/apply`, html);
    await expectSoon(panel.locator("#btn-hero-autofill")).toBeEnabled();
    await panel.locator("#btn-hero-autofill").click();
    await expect(panel.locator("#autofill-result")).toContainText("8 skills", { timeout: 60_000 });
    const pills = (await page.locator('[data-automation-id="selectedItem"]').evaluateAll((els) => els.map((e) => e.getAttribute("title")))).sort();
    expect(pills).toEqual(["Amazon Web Services (AWS)", "Docker", "Java", "Linux", "Python", "React", "SQL", "TypeScript"].sort());

    // A second run adds nothing and unticks nothing.
    await panel.locator("#btn-hero-autofill").click();
    await expectSoon(panel.locator("#btn-hero-autofill")).toBeEnabled();
    await expect(page.locator('[data-automation-id="selectedItem"]')).toHaveCount(8);
  } finally { await session.context.close(); }
});

test("the footer presses the form's Next button, and never Submit", async () => {
  const session = await launch();
  try {
    // A two-step form that swaps its content in place, like Workday.
    const html = `<!doctype html><meta charset="utf-8"><title>Application</title><form id="application_form" onsubmit="event.preventDefault(); window.submitted = true">
      <div id="step"><label for="city">Current city *</label><input id="city"></div>
      <div class="footer"><button type="button" id="back">Back</button><button type="button" id="next" data-automation-id="pageFooterNextButton">Save and Continue</button></div></form>
      <script>
        document.getElementById("next").onclick = () => {
          document.getElementById("step").innerHTML = '<label for="visa">Will you need visa sponsorship? *</label><input id="visa">';
          document.querySelector(".footer").innerHTML = '<button type="submit" id="submit">Submit</button>';
        };
      </script>`;
    const { page, panel } = await openOn(session, `${SITE}/jobs/42/apply`, html);
    const next = panel.locator("#btn-next-page");
    await expectSoon(next).toBeVisible();
    await expect(next).toHaveText("Save and Continue");
    await next.click();
    await expectSoon(panel.locator("#af-questions-list")).toContainText("Will you need visa sponsorship?");
    await expect(page.locator("#visa")).toBeVisible();

    // Last step: only Submit is left, and that's the applicant's click.
    await expectSoon(next).toBeHidden();
    await expect(panel.locator("#page-nav-note")).toContainText("press Submit on the page");
    expect(await page.evaluate(() => (window as unknown as { submitted?: boolean }).submitted)).toBeFalsy();
  } finally { await session.context.close(); }
});
