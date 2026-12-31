import { test, expect, request } from "@playwright/test";
import { getDocumentProxy } from "unpdf";

async function pdfText(bytes: Buffer): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  let text = "";
  for (let n = 1; n <= pdf.numPages; n++) {
    const { items } = await (await pdf.getPage(n)).getTextContent();
    for (const item of items) if ("str" in item) text += item.str + (item.hasEOL ? "\n" : "");
  }
  return text;
}

const profile = (achievements: string) => ({
  name: "Alex Doe", email: "alex@example.com", skills: [], education: [], projects: [], achievements,
  skillCategories: [{ id: "s1", label: "Languages", items: ["Go", "TypeScript"] }],
  experience: [{ id: "e1", company: "Acme Corp", title: "Engineer", start: "Jan 2024", end: "Present", bullets: ["Rebuilt billing in Go."] }],
});
const doc = (template: string) => ({ id: "res_a", title: "A", createdAt: 1, updatedAt: 1, template, subsetEnabled: false, manualOrder: false, latexMode: "generated", customLatex: "", defaults: { experienceIds: [], projectIds: [] } });

test("Achievements is an optional section in every template", async () => {
  const api = await request.newContext({ baseURL: test.info().project.use.baseURL });
  try {
    const email = `achievements-${Date.now()}@example.com`, password = "AuditPassword123!";
    expect((await api.post("/api/auth/register", { data: { email, password } })).ok()).toBeTruthy();
    const { csrfToken } = await (await api.get("/api/auth/csrf")).json();
    await api.post("/api/auth/callback/credentials", { form: { csrfToken, email, password } });

    // Saved with the profile and read back.
    const lines = "**1st Place (Systems Track)**, RiverHack | **2nd Place Overall**, Metro & Co 100%\n**Best Accessibility Tool**, OpenBuild";
    expect((await api.put("/api/database/profiles/me", { data: profile(lines) })).ok()).toBeTruthy();
    expect((await (await api.get("/api/database/profiles/me")).json()).profile.achievements).toBe(lines);

    for (const template of ["jake", "modern", "compact", "classic"]) {
      const res = await api.post("/api/extension/resume-pdf", { data: { profile: profile(lines), resumeDoc: doc(template) } });
      expect(res.status(), template).toBe(200);
      const text = await pdfText(Buffer.from(await res.body()));
      expect(text, template).toMatch(/Achievements/i);
      expect(text, template).toContain("1st Place (Systems Track), RiverHack");
      expect(text, template).toContain("Metro & Co 100%");
      expect(text, template).not.toContain("**");
      expect(text, template).toContain("Best Accessibility Tool, OpenBuild");

      const blank = await api.post("/api/extension/resume-pdf", { data: { profile: profile(""), resumeDoc: doc(template) } });
      expect(blank.status(), template).toBe(200);
      expect(await pdfText(Buffer.from(await blank.body())), template).not.toMatch(/Achievements/i);
    }
  } finally {
    await api.dispose();
  }
});
