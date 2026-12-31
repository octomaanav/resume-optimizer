import { test, expect, request, chromium } from "@playwright/test";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import path from "node:path";

/** A tiny but real PDF header, for invalid-vs-valid file checks. */
const pdf = (marker: string) => Buffer.from(`%PDF-1.4\n% ${marker}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`);

/** Builds a realistic Word-exported PDF with right-aligned dates/locations, hanging bullets, and distinct sections. */
async function buildWordStyleResumePdf(): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([612, 792]);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  let y = 748;
  const draw = (text: string, x: number, size = 10, f = font) => {
    page.drawText(text, { x, y, size, font: f, color: rgb(0.1, 0.1, 0.1) });
  };
  const nextLine = (step = 14) => { y -= step; };

  draw("Maya Lin", 54, 18, bold);
  nextLine(18);
  draw("Boston, MA  |  maya.lin@example.com  |  (617) 555-0192  |  linkedin.com/in/maya-lin  |  github.com/maya-lin", 54, 9.5);
  nextLine(20);

  draw("WORK EXPERIENCE", 54, 11, bold);
  nextLine(15);
  draw("CloudScale Inc.", 54, 10.5, bold);
  draw("Boston, MA", 480, 10, font);
  nextLine(13);
  draw("Senior Backend Engineer", 54, 10, bold);
  draw("Jan 2024 - Present", 455, 10, font);
  nextLine(14);
  draw("•", 56, 10);
  draw("Built high-throughput Go and Python microservices handling 40,000 requests per second on Kubernetes.", 68, 9.5);
  nextLine(13);
  draw("•", 56, 10);
  draw("Cut PostgreSQL query p95 latency by 45% using read replicas and Redis caching across 12 services.", 68, 9.5);
  nextLine(16);

  draw("Vertex Data", 54, 10.5, bold);
  draw("Remote", 495, 10, font);
  nextLine(13);
  draw("Software Engineer", 54, 10, bold);
  draw("Jun 2022 - Dec 2023", 452, 10, font);
  nextLine(14);
  draw("•", 56, 10);
  draw("Automated Docker CI/CD pipelines with TypeScript integration suites, cutting release time from 2 hours to 18 minutes.", 68, 9.5);
  nextLine(18);

  draw("PROJECTS", 54, 11, bold);
  nextLine(15);
  draw("TraceFlow | Go, OpenTelemetry, PostgreSQL | github.com/maya-lin/traceflow", 54, 10, bold);
  draw("2023", 495, 10, font);
  nextLine(14);
  draw("•", 56, 10);
  draw("Engineered a distributed tracing collector ingesting 100M spans daily into partitioned PostgreSQL tables.", 68, 9.5);
  nextLine(18);

  draw("EDUCATION", 54, 11, bold);
  nextLine(15);
  draw("Northeastern University", 54, 10.5, bold);
  draw("Boston, MA", 480, 10, font);
  nextLine(13);
  draw("Bachelor of Science in Computer Science", 54, 10, font);
  draw("May 2022", 482, 10, font);
  nextLine(18);

  draw("TECHNICAL SKILLS", 54, 11, bold);
  nextLine(15);
  draw("Languages: Go, Python, TypeScript, SQL", 54, 9.5);
  nextLine(13);
  draw("Infrastructure: Kubernetes, Docker, PostgreSQL, Redis", 54, 9.5);

  return pdfDoc.save();
}

test("uploaded PDF resumes are separated from built LaTeX resumes on /resume-builder and /resumes/[id]", async ({ page, context }) => {
  const api = await request.newContext({ baseURL: test.info().project.use.baseURL });
  try {
    const email = `upload-sep-${Date.now()}@example.com`, password = "AuditPassword123!";
    expect((await api.post("/api/auth/register", { data: { email, password } })).ok()).toBeTruthy();
    const { csrfToken } = await (await api.get("/api/auth/csrf")).json();
    await api.post("/api/auth/callback/credentials", { form: { csrfToken, email, password } });
    await api.put("/api/database/profiles/me", { data: { name: "Alex Doe", skills: [], experience: [], projects: [], education: [] } });
    await context.addCookies((await api.storageState()).cookies);

    await page.goto("/resume-builder");
    const input = page.getByLabel("Résumé PDF");

    // Non-PDF (or Word .docx) is rejected with an actionable hint.
    await input.setInputFiles({ name: "MyResume.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("hello") });
    await expect(page.getByText(/Export your Word document as a PDF first/i)).toBeVisible();

    // Create a LaTeX resume from scratch: it appears under Built resumes and has NO Upload PDF tab/button.
    await page.getByRole("link", { name: "New resume" }).click();
    await page.getByPlaceholder(/cyber_security_resume/i).fill("Built LaTeX Resume");
    await page.getByRole("button", { name: "Create resume" }).click();
    await page.waitForURL(/\/resumes\/res_/);
    for (const tab of ["Preview", "Customize", "LaTeX"]) await expect(page.getByRole("button", { name: tab, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Upload PDF", exact: true })).toHaveCount(0);

    // Return to /resume-builder: Upload PDF puts it in the separate Uploaded resumes section.
    await page.goto("/resume-builder");
    await page.getByRole("button", { name: "Upload résumé" }).click();
    await input.setInputFiles({ name: "Alex_Doe_Resume.pdf", mimeType: "application/pdf", buffer: pdf("first") });
    await expect(page.getByText('Added "Alex Doe Resume"')).toBeVisible();

    const uploadedRow = page.getByRole("listitem").filter({ hasText: "Alex Doe Resume" });
    await expect(uploadedRow).toContainText("Uploaded PDF");
    const builtRow = page.getByRole("listitem").filter({ hasText: "Built LaTeX Resume" });
    await expect(builtRow).toContainText("Jake");
    await expect(builtRow.getByRole("button", { name: "Upload PDF" })).toHaveCount(0);

    // Opening an uploaded resume renders the dedicated UploadedResumeView (NOT mixed Customize/LaTeX tabs).
    await uploadedRow.getByRole("link", { name: /View & details/i }).click();
    await expect(page.getByTitle("Uploaded résumé")).toBeVisible();
    await expect(page.getByRole("button", { name: "LaTeX", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save extracted details" })).toBeVisible();

    // Replacing the uploaded PDF keeps serving the uploaded PDF bytes untouched.
    await page.getByLabel("Upload résumé PDF").setInputFiles({ name: "Alex_Doe_Resume_v2.pdf", mimeType: "application/pdf", buffer: pdf("second") });
    await expect(page.getByText("Alex_Doe_Resume_v2.pdf")).toBeVisible();

    const saved = async () => ((await (await api.get("/api/database/workspace/me")).json()).workspace.resumes as { title: string; uploadedPdf?: { filename: string } }[])
      .find((r) => r.title === "Alex Doe Resume");
    await expect.poll(async () => (await saved())?.uploadedPdf?.filename, { timeout: 10_000 }).toBe("Alex_Doe_Resume_v2.pdf");
    const doc = await saved();
    const res = await api.post("/api/extension/resume-pdf", {
      data: { profile: { name: "Alex Doe", skills: [], experience: [], projects: [], education: [] }, resumeDoc: doc },
    });
    expect(res.status()).toBe(200);
    expect(res.headers()["x-resume-filename"]).toBe("Alex_Doe_Resume.pdf");
    expect(Buffer.from(await res.body()).toString()).toContain("% second");
  } finally {
    await api.dispose();
  }
});

test("tailoring starts from an uploaded PDF's wording, not older profile text", async ({ page, context }) => {
  const { mergeProfileForResume } = await import("../../app/lib/merge-profile-for-resume");
  const { ProfileSchema } = await import("../../app/lib/profile-model");
  const api = await request.newContext({ baseURL: test.info().project.use.baseURL });
  try {
    const email = `upload-wording-${Date.now()}@example.com`, password = "AuditPassword123!";
    expect((await api.post("/api/auth/register", { data: { email, password } })).ok()).toBeTruthy();
    const { csrfToken } = await (await api.get("/api/auth/csrf")).json();
    await api.post("/api/auth/callback/credentials", { form: { csrfToken, email, password } });

    const profileWith = (job: { title: string; bullets: string[] }, project: string[]) => ({
      name: "Alex Doe", email: "alex@example.com", skills: [], education: [],
      experience: [
        { id: "exp_acme", company: "Acme Corp", title: job.title, location: "Remote", start: "Jan 2024", end: "Present", bullets: job.bullets },
        { id: "exp_old", company: "Initech", title: "Intern", start: "Jun 2022", end: "Aug 2022", bullets: ["Fixed printer drivers for 30 office machines."] },
      ],
      projects: [{ id: "proj_alert", name: "Alert Desk", tech: ["TypeScript", "Redis"], start: "2023", end: "2024", bullets: project }],
    });
    const edited = profileWith(
      { title: "Platform Engineer", bullets: ["Rebuilt the billing service in Go, cutting p99 latency by 35% for 2,000 merchants.", "Ran the on-call rotation for a team of six engineers."] },
      ["Built an incident dashboard that tracks 200+ webhook alerts per day with live filtering."],
    );
    const editedDoc = { id: "res_tmp", title: "Tmp", createdAt: 1, updatedAt: 1, template: "jake", subsetEnabled: false, manualOrder: false, latexMode: "generated", customLatex: "", defaults: { experienceIds: [], projectIds: [] } };
    const built = await api.post("/api/extension/resume-pdf", { data: { profile: edited, resumeDoc: editedDoc } });
    expect(built.status()).toBe(200);
    const pdfBytes = Buffer.from(await built.body());

    const older = profileWith(
      { title: "Software Engineer", bullets: ["Worked on billing.", "Helped with on-call."] },
      ["Made an alerts app."],
    );
    expect((await api.put("/api/database/profiles/me", { data: older })).ok()).toBeTruthy();
    await context.addCookies((await api.storageState()).cookies);

    await page.goto("/resume-builder");
    await page.getByRole("button", { name: "Upload résumé" }).click();
    await page.getByLabel("Résumé PDF").setInputFiles({ name: "Alex_Doe_Resume.pdf", mimeType: "application/pdf", buffer: pdfBytes });
    await expect(page.getByText('Added "Alex Doe Resume"')).toBeVisible();

    type Doc = { title: string; uploadedPdf?: { wording?: { experience: Record<string, { title?: string; bullets?: string[] }>; projects: Record<string, { bullets?: string[] }> } } };
    const saved = async () => ((await (await api.get("/api/database/workspace/me")).json()).workspace.resumes as Doc[]).find((r) => r.title === "Alex Doe Resume");
    await expect.poll(async () => (await saved())?.uploadedPdf?.wording?.experience?.exp_acme?.bullets, { timeout: 15_000 }).toEqual(edited.experience[0].bullets);
    const doc = (await saved())!;
    expect(doc.uploadedPdf!.wording!.experience.exp_acme.title).toBe("Platform Engineer");
    expect(doc.uploadedPdf!.wording!.experience.exp_old.bullets).toEqual(["Fixed printer drivers for 30 office machines."]);
    expect(doc.uploadedPdf!.wording!.projects.proj_alert.bullets).toEqual(edited.projects[0].bullets);

    const merged = mergeProfileForResume(ProfileSchema.parse(older), doc as never);
    expect(merged.experience.find((e) => e.id === "exp_acme")!.bullets).toEqual(edited.experience[0].bullets);
    expect(merged.projects[0].bullets).toEqual(edited.projects[0].bullets);
  } finally {
    await api.dispose();
  }
});

test("Word-made PDF primary resume drives extension autofill and 1-page tailoring without leaking old profile entries or returning 422", async ({ page, context }) => {
  test.setTimeout(120_000);
  const { mergeProfileForResume } = await import("../../app/lib/merge-profile-for-resume");
  const { ProfileSchema } = await import("../../app/lib/profile-model");

  const api = await request.newContext({ baseURL: test.info().project.use.baseURL });
  let extContext: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | null = null;
  try {
    const email = `word-e2e-${Date.now()}@example.com`, password = "AuditPassword123!";
    expect((await api.post("/api/auth/register", { data: { email, password } })).ok()).toBeTruthy();
    const { csrfToken } = await (await api.get("/api/auth/csrf")).json();
    await api.post("/api/auth/callback/credentials", { form: { csrfToken, email, password } });

    // Older global profile with completely different, oversized old entries (6 crowded jobs) that caused 422 before.
    const oldJobs = Array.from({ length: 6 }, (_, i) => ({
      id: `old_exp_${i}`,
      company: `LegacyBank Corp ${i + 1}`,
      title: `COBOL Analyst ${i + 1}`,
      location: "Chicago, IL",
      start: `201${i}-01`,
      end: `201${i}-12`,
      bullets: Array.from({ length: 4 }, (_, b) => `Maintained mainframe batch job ${b + 1} processing legacy financial ledgers for 500 regional branches.`),
    }));
    const legacyProfile = {
      name: "Old Profile Name",
      email: "old@example.com",
      phone: "312-555-0100",
      location: "Chicago, IL",
      skills: ["COBOL", "Mainframe"],
      experience: oldJobs,
      projects: [{ id: "old_proj", name: "Old Calculator", tech: ["BASIC"], start: "2015", end: "2015", bullets: ["Calculated payroll taxes offline."] }],
      education: [{ id: "old_edu", school: "Old State College", degree: "B.A. Accounting", start: "2012", end: "2016", details: [] }],
    };
    expect((await api.put("/api/database/profiles/me", { data: legacyProfile })).ok()).toBeTruthy();

    // Seed an older primary built LaTeX resume + Groq setting so AI route request captures the exact sent profile.
    const oldBuilt = {
      id: "res_old_built",
      title: "Old Legacy Resume",
      createdAt: 1000,
      updatedAt: 1000,
      sourceType: "built",
      template: "jake",
      subsetEnabled: false,
      manualOrder: false,
      latexMode: "generated",
      customLatex: "",
      defaults: { experienceIds: [], projectIds: [] },
    };
    expect((await api.put("/api/database/workspace/me", { data: { resumes: [oldBuilt], settings: { primaryResumeId: "res_old_built", aiProvider: "groq" } } })).ok()).toBeTruthy();
    await context.addCookies((await api.storageState()).cookies);

    // Upload a real Word-made PDF with completely different jobs, skills, education, and name.
    const wordPdfBytes = Buffer.from(await buildWordStyleResumePdf());
    await page.goto("/resume-builder");
    await page.getByRole("button", { name: "Upload résumé" }).click();
    await page.getByLabel("Résumé PDF").setInputFiles({
      name: "Maya_Lin_Word_Resume.pdf",
      mimeType: "application/pdf",
      buffer: wordPdfBytes,
    });

    await expect(page.getByText('Added "Maya Lin Word Resume"')).toBeVisible();
    await page.getByRole("button", { name: "Make primary now" }).click();
    const wordRow = page.getByRole("listitem").filter({ hasText: "Maya Lin Word Resume" });
    await expect(wordRow).toContainText("Primary");
    await expect(wordRow).toContainText("2 jobs · 1 project");

    // Verify stored workspace document has extractedProfile with ONLY the Word resume's entries.
    const fetchWordDoc = async () => {
      const ws = (await (await api.get("/api/database/workspace/me")).json()).workspace;
      return ws.resumes.find((r: { title: string }) => r.title === "Maya Lin Word Resume");
    };
    const wordDoc = await fetchWordDoc();
    expect(wordDoc.uploadedPdf.extractedProfile.name).toBe("Maya Lin");
    expect(wordDoc.uploadedPdf.extractedProfile.experience.map((e: { company: string }) => e.company)).toEqual(["CloudScale Inc.", "Vertex Data"]);
    expect(wordDoc.uploadedPdf.extractedProfile.education[0].school).toContain("Northeastern");

    // Verify mergeProfileForResume isolates the Word PDF from the 6 legacy entries.
    const merged = mergeProfileForResume(ProfileSchema.parse(legacyProfile), wordDoc);
    expect(merged.name).toBe("Maya Lin");
    expect(merged.experience.map((e) => e.company)).toEqual(["CloudScale Inc.", "Vertex Data"]);
    expect(merged.experience.some((e) => e.company.includes("LegacyBank"))).toBe(false);

    // Even tailoring the oversized 6-job legacy profile via /api/extension/resume-pdf fits 1 page without 422.
    const crowdedRes = await api.post("/api/extension/resume-pdf", {
      data: {
        profile: legacyProfile,
        selectedExperienceIds: oldJobs.map((j) => j.id),
        selectedProjectIds: ["old_proj"],
        subsetEnabled: true,
        jd: "COBOL mainframe ledger systems",
        base: { template: "jake" },
      },
    });
    expect(crowdedRes.status()).toBe(200);
    expect(Buffer.from(await crowdedRes.body()).subarray(0, 4).toString()).toBe("%PDF");

    // Now drive the real Chrome extension sidebar overlay on a job page:
    // Autofill and Tailor must use Maya Lin's Word PDF entries & PDF file (never LegacyBank).
    const extension = path.resolve("chrome-extension");
    const baseUrl = test.info().project.use.baseURL!;
    const userDataDir = test.info().outputPath("ext-word-profile");
    extContext = await chromium.launchPersistentContext(userDataDir, {
      channel: "chromium",
      headless: true,
      viewport: { width: 1200, height: 860 },
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    const worker = extContext.serviceWorkers()[0] || (await extContext.waitForEvent("serviceworker"));
    const session = await (await api.get("/api/auth/session")).json() as { user?: { id?: string } };
    await worker.evaluate(
      ({ u, owner }) => (globalThis as any).chrome.storage.local.set({ appUrl: u, groqApiKey: "gsk_test", workspaceOwner: owner }), // eslint-disable-line @typescript-eslint/no-explicit-any
      { u: baseUrl, owner: session.user?.id || "" },
    );
    await extContext.addCookies((await api.storageState()).cookies);

    // Intercept only /api/ai/generate to record the exact profile sent by extension Tailoring (real PDF compilation runs unmocked!).
    const aiSentProfiles: Array<{ name?: string; experience?: Array<{ id: string; company: string }> }> = [];
    await extContext.route(`${baseUrl}/api/ai/generate`, async (route) => {
      const reqBody = route.request().postDataJSON() as { profile: typeof merged };
      aiSentProfiles.push(reqBody.profile);
      const exp = reqBody.profile.experience ?? [];
      const proj = reqBody.profile.projects ?? [];
      await route.fulfill({
        json: {
          selectedExperienceIds: exp.map((e) => e.id),
          selectedProjectIds: proj.map((p) => p.id),
          experienceBulletsById: Object.fromEntries(exp.map((e) => [e.id, e.bullets])),
          projectBulletsById: Object.fromEntries(proj.map((p) => [p.id, p.bullets])),
          bulletChanges: [],
          metricWarnings: [],
        },
      });
    });

    const jobSite = "https://boards.greenhouse.io/acme/jobs/word-e2e";
    await extContext.route(jobSite, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><meta charset="utf-8"><title>Backend Engineer at Acme</title>
          <div class="job-description"><h1>Backend Engineer</h1><p>Go, Kubernetes, PostgreSQL, Python microservices on Redis. ${"Scale distributed systems. ".repeat(10)}</p></div>
          <form id="application_form">
            <label for="full_name">Full Name</label><input id="full_name">
            <label for="email">Email</label><input id="email" type="email">
            <label for="resume">Resume/CV</label><input id="resume" type="file" accept=".pdf">
            <div data-automation-id="workExperienceSection"><h2>Work Experience</h2>
              <div data-automation-id="workExperience-1">
                <label for="exp_company">Company</label><input id="exp_company" data-automation-id="company">
                <label for="exp_title">Job Title</label><input id="exp_title" data-automation-id="jobTitle">
              </div>
            </div>
          </form>`,
      }),
    );

    const jobPage = await extContext.newPage();
    await jobPage.goto(jobSite);
    await jobPage.bringToFront();
    await worker.evaluate(async () => {
      const { tabs, scripting } = (globalThis as any).chrome; // eslint-disable-line @typescript-eslint/no-explicit-any
      const [tab] = await tabs.query({ active: true, currentWindow: true });
      await scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
      await tabs.sendMessage(tab.id, { type: "TOGGLE_OVERLAY" });
    });

    const panel = jobPage.frameLocator('iframe[title="Tailr"]');
    await expect(panel.locator("#af-primary-note")).toContainText("Maya Lin Word Resume", { timeout: 15_000 });

    // Autofill fills Maya Lin + CloudScale Inc. + attaches Maya_Lin_Resume.pdf (ZERO LegacyBank).
    await panel.getByRole("button", { name: /Autofill this page/i }).click();
    await expect(jobPage.locator("#full_name")).toHaveValue("Maya Lin", { timeout: 15_000 });
    await expect(jobPage.locator("#email")).toHaveValue("maya.lin@example.com");
    await expect(jobPage.locator("#exp_company")).toHaveValue("CloudScale Inc.");
    await expect(jobPage.locator("#exp_title")).toHaveValue("Senior Backend Engineer");
    expect(await jobPage.locator("#resume").evaluate((el: HTMLInputElement) => el.files?.[0]?.name)).toBe("Maya_Lin_Resume.pdf");

    // Profile tab shows Word PDF entries only.
    await panel.getByRole("tab", { name: "Profile" }).click();
    await expect(panel.locator("#prof-name")).toHaveText("Maya Lin");
    await expect(panel.locator("#profile-body")).toContainText("CloudScale Inc.");
    await expect(panel.locator("#profile-body")).not.toContainText("LegacyBank");

    // Tailor sends ONLY the Word PDF's entries and builds a real 1-page PDF (200 OK, zero 422).
    await panel.getByRole("tab", { name: "Autofill" }).click();
    await panel.locator("#btn-optimize-resume-ext").click();
    await expect(panel.locator("#ro-resume-panel")).toBeVisible({ timeout: 30_000 });
    const aiRequestedProfile = aiSentProfiles.at(-1);
    expect(aiRequestedProfile?.name).toBe("Maya Lin");
    expect(aiRequestedProfile?.experience?.map((e) => e.company)).toEqual(["CloudScale Inc.", "Vertex Data"]);
    await panel.locator("#btn-attach-tailored-resume").click();
    await expect(panel.locator("#toast")).toContainText("attached", { timeout: 10_000 });
  } finally {
    await extContext?.close().catch(() => {});
    await api.dispose();
  }
});
