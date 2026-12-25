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
