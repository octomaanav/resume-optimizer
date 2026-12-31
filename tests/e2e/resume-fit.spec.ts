import { test, expect } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { compile } from "node-latex-compiler";
import { fitResumeToPageLimit } from "../../app/lib/resume-pdf-fit";
import { renderJakeResumeTex } from "../../app/lib/jake-latex";
import { ProfileSchema } from "../../app/lib/profile-model";

// Synthetic: four jobs and two projects, three two-line bullets each, the
// shape of a typical student résumé that fits one page when typeset tightly.
const bullet = (n: number) =>
  `Built and shipped feature ${n} for a production web service using TypeScript, React, PostgreSQL and Redis, cutting p95 latency by ${20 + n}% for 1,000+ users.`;
const entry = (i: number) => ({ id: `e${i}`, company: `Company ${i}`, title: "Software Engineer Intern", location: "Remote", start: `202${i}-01`, end: `202${i}-06`, bullets: [1, 2, 3].map((n) => bullet(i * 10 + n)) });
const project = (i: number) => ({ id: `p${i}`, name: `Project ${i}`, tech: ["TypeScript", "Next.js", "PostgreSQL"], start: `202${i}-01`, end: "", bullets: [1, 2, 3].map((n) => bullet(i * 10 + n + 5)) });
const profile = ProfileSchema.parse({
  name: "Sam Example", email: "sam@example.com", phone: "555-0100", location: "Springfield, IL",
  links: [{ label: "linkedin.com/in/sam-example", url: "https://linkedin.com/in/sam-example" }, { label: "github.com/sam-example", url: "https://github.com/sam-example" }],
  skillCategories: [{ id: "s", label: "Languages", items: ["TypeScript", "Python", "SQL", "Java"] }],
  experience: [1, 2, 3, 4].map(entry),
  projects: [1, 2].map(project),
  education: [{ id: "u", school: "Example University", degree: "Bachelor of Science in Computer Science", start: "2022-09", end: "2026-05", details: ["GPA: 3.9", "Relevant Coursework: Data Structures, Algorithms, Operating Systems, Databases"] }],
});

const pdf = async (tex: string) => {
  const out = await compile({ tex, returnBuffer: true });
  if (out.status !== "success" || !out.pdfBuffer) throw new Error(out.error || "Compilation failed");
  return new Uint8Array(out.pdfBuffer);
};

test("four jobs and two projects keep all three bullets each on one page", async () => {
  test.setTimeout(180_000);
  const result = await fitResumeToPageLimit({
    profile, experienceIds: ["e1", "e2", "e3", "e4"], projectIds: ["p1", "p2"], subsetEnabled: true,
    highlightMetrics: true, template: "jake", compile: pdf, maxPages: 1,
  });
  expect(result.pages).toBe(1);
  expect(result.bulletsDropped).toBe(0);
  for (const bullets of [...Object.values(result.keptBullets.experience), ...Object.values(result.keptBullets.projects)]) expect(bullets).toHaveLength(3);
});

test("a page that's still too full after smaller type loses bullets, not the page limit", async () => {
  test.setTimeout(240_000);
  const crowded = ProfileSchema.parse({ ...profile, experience: [1, 2, 3, 4, 5, 6].map(entry) });
  const result = await fitResumeToPageLimit({
    profile: crowded, experienceIds: ["e1", "e2", "e3", "e4", "e5", "e6"], projectIds: ["p1", "p2"], subsetEnabled: true,
    template: "jake", compile: pdf, maxPages: 1, maxIterations: 20,
  });
  expect(result.pages).toBe(1);
  expect(result.bulletsDropped).toBeGreaterThan(0);
});

test("resumes that exceed one page preserve all bullets cleanly across multiple pages", async () => {
  test.setTimeout(180_000);
  const education = Array.from({ length: 30 }, (_, i) => ({
    id: `u${i}`, school: `Example University ${i}`, degree: "Bachelor of Science in Computer Science",
    start: "2022-09", end: "2026-05", details: ["Relevant Coursework: Data Structures, Algorithms"],
  }));
  const result = await fitResumeToPageLimit({
    profile: ProfileSchema.parse({ ...profile, education }),
    experienceIds: ["e1", "e2"], projectIds: ["p1"], subsetEnabled: true,
    template: "jake", compile: pdf, maxPages: 1,
  });
  expect(result.fits).toBe(false);
  expect(result.pages).toBeGreaterThan(1);
  expect(result.bulletsDropped).toBe(0);
  expect(result.keptBullets.experience.e1).toHaveLength(3);
  expect(result.keptBullets.experience.e2).toHaveLength(3);
  expect(result.keptBullets.projects.p1).toHaveLength(3);
});

async function makeBlankPdf(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage();
  return new Uint8Array(await doc.save());
}

test("binary searches bullet drops in O(log N) compiles and aborts cleanly on signal", async () => {
  const onePage = await makeBlankPdf(1);
  const twoPages = await makeBlankPdf(2);

  // 4 experiences * 3 bullets + 2 projects * 3 bullets = 18 bullets.
  // Require keeping at most 8 bullets (so exact minimum dropped = 10).
  let compileCount = 0;
  const mockCompile = async (tex: string) => {
    compileCount++;
    const renderedBullets = (tex.match(/\\resumeItem\{/g) ?? []).length;
    return renderedBullets <= 8 ? onePage : twoPages;
  };

  const result = await fitResumeToPageLimit({
    profile,
    experienceIds: ["e1", "e2", "e3", "e4"],
    projectIds: ["p1", "p2"],
    subsetEnabled: true,
    template: "jake",
    compile: mockCompile,
    maxPages: 1,
    parallelProbe: false,
  });

  expect(result.fits).toBe(true);
  expect(result.pages).toBe(1);
  expect(result.bulletsDropped).toBe(10);
  // 1 (density 0) + 1 (maxDensity jump) + 1 (0-bullet probe) + ceil(log2(17)) (<= 5) = <= 8 compiles.
  expect(compileCount).toBeLessThanOrEqual(8);

  const ac = new AbortController();
  let abortedCompileCount = 0;
  await expect(
    fitResumeToPageLimit({
      profile,
      experienceIds: ["e1", "e2", "e3", "e4"],
      projectIds: ["p1", "p2"],
      subsetEnabled: true,
      template: "jake",
      signal: ac.signal,
      compile: async () => {
        abortedCompileCount++;
        ac.abort();
        return twoPages;
      },
      maxPages: 1,
    }),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(abortedCompileCount).toBe(1);
});

test("the city stays in the header only while the contact line fits on one line", () => {
  const short = renderJakeResumeTex({ profile });
  expect(short).toContain("Springfield, IL");
  const many = ProfileSchema.parse({ ...profile, links: [...profile.links, { label: "sam-example-portfolio.example.com", url: "https://sam-example-portfolio.example.com" }] });
  expect(renderJakeResumeTex({ profile: many })).not.toContain("Springfield, IL");
});
