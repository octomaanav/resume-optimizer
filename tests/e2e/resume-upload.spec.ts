import { test, expect, request } from "@playwright/test";

/** A tiny but real PDF header, which is all the upload checks. */
const pdf = (marker: string) => Buffer.from(`%PDF-1.4\n% ${marker}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`);

test("a résumé can be uploaded as a PDF, replaced, and is what the extension attaches", async ({ page, context }) => {
  const api = await request.newContext({ baseURL: test.info().project.use.baseURL });
  try {
    const email = `upload-${Date.now()}@example.com`, password = "AuditPassword123!";
    expect((await api.post("/api/auth/register", { data: { email, password } })).ok()).toBeTruthy();
    const { csrfToken } = await (await api.get("/api/auth/csrf")).json();
    await api.post("/api/auth/callback/credentials", { form: { csrfToken, email, password } });
    await api.put("/api/database/profiles/me", { data: { name: "Alex Doe", skills: [], experience: [], projects: [], education: [] } });
    await context.addCookies((await api.storageState()).cookies);

    await page.goto("/resume-builder");
    const input = page.getByLabel("Résumé PDF");

    // Not a PDF: refused with a reason.
    await input.setInputFiles({ name: "notes.txt", mimeType: "application/pdf", buffer: Buffer.from("hello") });
    await expect(page.getByText("That isn't a PDF")).toBeVisible();

    // A PDF becomes a new résumé, titled from its file name.
    await page.getByRole("button", { name: "Upload résumé" }).click();
    await input.setInputFiles({ name: "Alex_Doe_Resume.pdf", mimeType: "application/pdf", buffer: pdf("first") });
    await expect(page.getByText('Added "Alex Doe Resume"')).toBeVisible();
    const row = page.getByRole("listitem").filter({ hasText: "Alex Doe Resume" });
    await expect(row).toContainText("Uploaded PDF");

    // Saved: still there after a reload.
    await page.reload();
    await expect(page.getByRole("listitem").filter({ hasText: "Alex Doe Resume" })).toContainText("Uploaded PDF");

    // Its editor keeps every way to edit it; uploading is one more tab.
    await page.getByRole("listitem").filter({ hasText: "Alex Doe Resume" }).getByRole("link", { name: "Edit" }).click();
    for (const tab of ["Preview", "Customize", "LaTeX", "Upload PDF"]) await expect(page.getByRole("button", { name: tab, exact: true })).toBeVisible();
    await expect(page.getByText("This résumé uses your uploaded PDF")).toContainText("Alex_Doe_Resume.pdf");
    await page.getByRole("button", { name: "Customize", exact: true }).click();
    await expect(page.getByText("Customize this resume")).toBeVisible();

    await page.getByRole("button", { name: "Upload PDF", exact: true }).click();
    await expect(page.getByTitle("Uploaded résumé")).toBeVisible();
    await page.getByLabel("Upload résumé PDF").setInputFiles({ name: "Alex_Doe_Resume_v2.pdf", mimeType: "application/pdf", buffer: pdf("second") });
    await expect(page.getByText("Alex_Doe_Resume_v2.pdf")).toBeVisible();

    // The extension gets exactly the uploaded file, named for the candidate.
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

    // Switching back to the built version keeps the upload but stops using it.
    await page.getByLabel("The version built from your profile (Customize and LaTeX)").check();
    await expect.poll(async () => ((await saved()) as { uploadedPdf?: { active?: boolean } })?.uploadedPdf?.active, { timeout: 10_000 }).toBe(false);
    await page.goto("/resume-builder");
    const builtRow = page.getByRole("listitem").filter({ hasText: "Alex Doe Resume" });
    await expect(builtRow).not.toContainText("Uploaded PDF");
    await expect(builtRow.getByRole("button", { name: "Upload PDF" })).toBeVisible();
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
      projects: [{ id: "proj_queue", name: "Queue Pal", tech: ["TypeScript", "Redis"], start: "2023", end: "2024", bullets: project }],
    });
    // The résumé as the person edited it elsewhere, exported to PDF by TailR's own builder.
    const edited = profileWith(
      { title: "Platform Engineer", bullets: ["Rebuilt the billing service in Go, cutting p99 latency by 35% for 2,000 merchants.", "Ran the on-call rotation for a team of six engineers."] },
      ["Built a queue for office hours that serves 200 students each week with live wait times."],
    );
    const editedDoc = { id: "res_tmp", title: "Tmp", createdAt: 1, updatedAt: 1, template: "jake", subsetEnabled: false, manualOrder: false, latexMode: "generated", customLatex: "", defaults: { experienceIds: [], projectIds: [] } };
    const built = await api.post("/api/extension/resume-pdf", { data: { profile: edited, resumeDoc: editedDoc } });
    expect(built.status()).toBe(200);
    const pdfBytes = Buffer.from(await built.body());

    // The profile still has the older wording.
    const older = profileWith(
      { title: "Software Engineer", bullets: ["Worked on billing.", "Helped with on-call."] },
      ["Made a queue app."],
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
    expect(doc.uploadedPdf!.wording!.projects.proj_queue.bullets).toEqual(edited.projects[0].bullets);

    // What the app's Optimize page, the extension and MCP tailor from.
    const merged = mergeProfileForResume(ProfileSchema.parse(older), doc as never);
    expect(merged.experience.find((e) => e.id === "exp_acme")!.bullets).toEqual(edited.experience[0].bullets);
    expect(merged.projects[0].bullets).toEqual(edited.projects[0].bullets);
  } finally {
    await api.dispose();
  }
});
