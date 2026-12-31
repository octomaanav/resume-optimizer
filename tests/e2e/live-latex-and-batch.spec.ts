import { test, expect, request, type APIRequestContext, type BrowserContext } from "@playwright/test";
import fs from "node:fs";
import { ProfileSchema } from "../../app/lib/profile-model";
import { createResumeDraft } from "../../app/lib/document-schemas";
import {
  hasTemplateTokens,
  renderResumeTex,
  renderTokenizedTemplate,
  resolveCustomLatex,
  RESUME_TEMPLATE_IDS,
} from "../../app/lib/resume-templates";

const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const profile = ProfileSchema.parse(JSON.parse(fs.readFileSync("tests/fixtures/cs-candidate.json", "utf8")));

test("tokenized custom LaTeX keeps spacing edits and plugs profile experiences in across all templates", async () => {
  for (const template of RESUME_TEMPLATE_IDS) {
    const tokenized = renderTokenizedTemplate(template, profile);
    expect(hasTemplateTokens(tokenized)).toBe(true);
    expect(tokenized).toContain("{{EXPERIENCE}}");

    // Add manual section spacing and verify resolved TeX keeps it AND injects the experiences.
    const withExtraSpace = tokenized.replace(
      "\\section{Experience}",
      "\\vspace{12pt}\n\\section{Experience}",
    );
    const resolved = resolveCustomLatex(withExtraSpace, template, {
      profile,
      highlightMetrics: true,
    });
    expect(resolved).toContain("\\vspace{12pt}");
    expect(resolved).toContain(profile.experience[0].company);
    expect(hasTemplateTokens(resolved)).toBe(false);

    // Non-tokenized render still produces a valid document without placeholders.
    const plain = renderResumeTex(template, { profile, highlightMetrics: true });
    expect(plain).toContain(profile.experience[0].company);
  }
});

test.describe("LaTeX editor read+write, parallel PDFs, and live placeholders against the app", () => {
  let api: APIRequestContext;
  let cookies: Awaited<ReturnType<BrowserContext["cookies"]>>;
  let resumeId = "";

  test.beforeAll(async () => {
    api = await request.newContext({ baseURL });
    const email = `live-latex-${Date.now()}@example.com`;
    expect((await api.post("/api/auth/register", { data: { name: "Latex Tester", email, password: "AuditPassword123!" } })).status()).toBe(201);
    const csrf = await (await api.get("/api/auth/csrf")).json();
    await api.post("/api/auth/callback/credentials", {
      form: { csrfToken: csrf.csrfToken, email, password: "AuditPassword123!" },
      headers: { "X-Auth-Return-Redirect": "1" },
    });
    cookies = (await api.storageState()).cookies;
    expect((await api.put("/api/database/profiles/me", { data: { profile } })).status()).toBe(200);
    const doc = createResumeDraft("Live LaTeX Resume");
    resumeId = doc.id;
    expect((await api.put("/api/database/workspace/me", { data: { resumes: [doc] } })).status()).toBe(200);
  });

  test.afterAll(async () => {
    await api?.dispose();
  });

  test("5 concurrent PDF builds succeed via /api/extension/resume-pdf without 429 errors", async () => {
    test.setTimeout(120_000);
    const t0 = performance.now();
    const responses = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        api.post("/api/extension/resume-pdf", {
          data: {
            profile: { ...profile, name: `${profile.name} Batch ${i + 1}` },
            selectedExperienceIds: profile.experience.map((e) => e.id),
            selectedProjectIds: profile.projects.map((p) => p.id),
            template: "jake",
          },
        }),
      ),
    );
    const elapsedMs = performance.now() - t0;
    for (const res of responses) {
      expect(res.status()).toBe(200);
      const bytes = Buffer.from(await res.body());
      expect(bytes.subarray(0, 4).toString()).toBe("%PDF");
    }
    expect(elapsedMs).toBeLessThan(30_000);
  });

  test("5 concurrent custom-LaTeX builds with {{EXPERIENCE}} tokens queue cleanly for one account (saved and tailored)", async () => {
    test.setTimeout(120_000);
    const customLatex = renderTokenizedTemplate("jake", profile).replace(
      "\\section{Projects}",
      "\\vspace{10pt}\n\\section{Projects}",
    );
    const doc = {
      ...createResumeDraft("Custom Live Resume"),
      latexMode: "custom" as const,
      customLatex,
    };
    const savedRes = await api.post("/api/extension/resume-pdf", { data: { profile, resumeDoc: doc } });
    expect(savedRes.status(), await savedRes.text()).toBe(200);
    expect(Buffer.from(await savedRes.body()).subarray(0, 4).toString()).toBe("%PDF");

    const tailoredResponses = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        api.post("/api/extension/resume-pdf", {
          data: {
            profile,
            selectedExperienceIds: [profile.experience[0].id],
            selectedProjectIds: [profile.projects[0].id],
            subsetEnabled: true,
            experienceBulletsById: {
              [profile.experience[0].id]: [`Built scalable Python backend services with PostgreSQL for team ${i + 1}.`],
            },
            base: {
              template: "jake",
              latexMode: "custom",
              customLatex,
            },
          },
        }),
      ),
    );
    for (const res of tailoredResponses) {
      expect(res.status()).toBe(200);
      expect(Buffer.from(await res.body()).subarray(0, 4).toString()).toBe("%PDF");
    }
  });

  test("Pick from profile debounces rapid toggles and reuses cached PDFs on toggle back", async ({ page, context }) => {
    test.setTimeout(120_000);
    await context.addCookies(cookies);

    let pdfRequests = 0;
    page.on("request", (req) => {
      if (req.url().includes("/api/extension/resume-pdf")) pdfRequests++;
    });

    await page.goto(`/resumes/${resumeId}`);
    await expect(page.getByTitle("Resume PDF preview")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("Updating PDF…")).toHaveCount(0, { timeout: 60_000 });

    await page.getByLabel("Pick from profile (strict selection)").check();
    await expect(page.getByText("Updating PDF…")).toHaveCount(0, { timeout: 60_000 });

    // Record baseline request count after strict selection settles, then uncheck two entries rapidly.
    const boxes = page.getByRole("button", { name: "Save profile selection", exact: true }).locator("..").locator("ul input[type='checkbox']");
    const beforeRapid = pdfRequests;
    await boxes.nth(0).uncheck();
    await boxes.nth(1).uncheck();
    await expect(page.getByText("Updating PDF…")).toBeVisible();
    await expect(page.getByText("Updating PDF…")).toHaveCount(0, { timeout: 60_000 });
    expect(pdfRequests - beforeRapid).toBe(1);

    // Re-checking both entries returns to the previously built selection via client cache (0 new compiles).
    const beforeRestore = pdfRequests;
    await boxes.nth(0).check();
    await boxes.nth(1).check();
    await page.waitForTimeout(500);
    await expect(page.getByText("Updating PDF…")).toHaveCount(0);
    expect(pdfRequests).toBe(beforeRestore);

    // Verify no abort error surfaced during rapid updates.
    await expect(page.getByText(/The PDF preview failed/i)).toHaveCount(0);
  });

  test("textarea is directly editable and live placeholders sync with Customize edits", async ({ page, context }) => {
    test.setTimeout(120_000);
    await context.addCookies(cookies);
    await page.goto(`/resumes/${resumeId}`);
    await page.getByRole("button", { name: "LaTeX", exact: true }).click();

    // Collapsed by default in template mode; expanding reveals editable textarea,
    // and Customize spacing & keep profile synced opens custom mode with {{EXPERIENCE}} tokens.
    await page.getByRole("button", { name: /LaTeX code/i }).click();
    const textarea = page.locator("textarea");
    await expect(textarea).not.toHaveAttribute("readonly", "");
    await page.getByRole("button", { name: /Customize spacing & keep profile synced/i }).click();
    await expect(textarea).toHaveValue(/\{\{EXPERIENCE\}\}/);

    const edited = (await textarea.inputValue()).replace("\\section{Experience}", "\\vspace{8pt}\n\\section{Experience}");
    await textarea.fill(edited);
    await page.getByRole("button", { name: "Save custom LaTeX", exact: true }).click();

    // Change a company name in Customize and verify the resolved .tex preview picks it up inside custom LaTeX.
    await page.getByRole("button", { name: "Customize", exact: true }).click();
    await page.getByLabel("Company", { exact: true }).first().fill("EditedLiveCompany");
    await page.getByRole("button", { name: "Save resume customizations", exact: true }).click();

    await page.getByRole("button", { name: "LaTeX", exact: true }).click();
    await page.getByText("Preview expanded .tex with profile data plugged in").click();
    await expect(page.locator("pre")).toContainText("EditedLiveCompany");
    await expect(page.locator("pre")).toContainText("\\vspace{8pt}");

    await page.getByRole("button", { name: "Compile preview (PDF)", exact: true }).click();
    await expect(page.getByTitle("LaTeX PDF preview")).toBeVisible({ timeout: 90_000 });
  });
});
