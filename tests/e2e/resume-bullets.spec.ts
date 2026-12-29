import { test, expect } from "@playwright/test";
import { aiOutputJsonSchema, restoreMissingBullets } from "../../app/lib/ai-output-schema";
import { guardResumeBulletFacts } from "../../app/lib/resume-fact-guard";
import { rankEntriesForJd } from "../../app/lib/resume-selection";
import { ProfileSchema } from "../../app/lib/profile-model";

const entries = [
  { id: "a", bullets: ["a1", "a2", "a3"] },
  { id: "b", bullets: ["b1"] },
  { id: "c", bullets: ["c1", "c2", "c3", "c4", "c5"] },
];

test("a model that returns too few bullets doesn't delete the rest", () => {
  const out = { a: ["A1 rewritten"], b: ["B1", "extra"], c: [], unknown: ["x"] };
  restoreMissingBullets(entries, out);
  expect(out).toEqual({ a: ["A1 rewritten", "a2", "a3"], b: ["B1"], c: ["c1", "c2", "c3", "c4"], unknown: [] });
});

test("the output format fixes the bullet count for each entry", () => {
  const schema = aiOutputJsonSchema({ kind: "resume", mode: "bullets", selectBest: true, profile: { experience: entries, projects: [] } });
  expect(schema).toMatchObject({ properties: { experienceBulletsById: { properties: {
    a: { minItems: 3, maxItems: 3 }, b: { minItems: 1, maxItems: 1 }, c: { minItems: 4, maxItems: 4 },
  } } } });
});

test("the output format asks only for the chosen entries, and requires each", () => {
  const schema = aiOutputJsonSchema({ kind: "resume", mode: "bullets", selectBest: false,
    profile: { experience: entries, projects: [] }, selectedExperienceIds: ["a", "c"], selectedProjectIds: [] });
  const exp = (schema.properties as Record<string, { properties: object; required: string[] }>).experienceBulletsById;
  expect(Object.keys(exp.properties)).toEqual(["a", "c"]);
  expect(exp.required).toEqual(["a", "c"]);
});

const profile = ProfileSchema.parse({
  experience: [
    { id: "web", company: "Club", title: "Web Lead", start: "Jan 2025", end: "Present", bullets: [
      "Built a CMS using TypeScript, React and PostgreSQL for 700+ hackers, saving 100+ developer hours annually.",
      "Developed a check-in system, cutting costs by $1,000+ and removing 100+ hours of manual check-ins.",
    ] },
    { id: "ta", company: "University", title: "Teaching Assistant", start: "Jan 2024", end: "Present", bullets: [
      "Mentored 50+ students weekly in Java and Python.",
    ] },
    { id: "it", company: "University", title: "IT Consultant", start: "Jan 2023", end: "Dec 2023", bullets: [
      "Removed malware and patched OS vulnerabilities on 200+ Windows and Linux devices.",
    ] },
  ],
  projects: [
    { id: "api", name: "Queue", tech: ["Node.js", "Redis", "Docker"], bullets: ["Cached hot PostgreSQL queries in Redis, cutting response time by 60%."] },
    { id: "app", name: "Mesh", tech: ["React Native"], bullets: ["Built a React Native SOS app."] },
    { id: "ml", name: "Proxy", tech: ["Python"], bullets: ["Routed prompts to smaller models with Python."] },
  ],
});

test("ranking prefers entries whose own text shows the job's skills", () => {
  const jd = "Backend Engineer\n\nRequirements\n- Node.js\n- Redis\n- PostgreSQL\n- Linux";
  const ranked = rankEntriesForJd(profile, jd, [], [], { experience: 2, projects: 1 });
  expect([...ranked.experienceIds].sort()).toEqual(["it", "web"]);
  expect(ranked.projectIds).toEqual(["api"]);
  expect(ranked.supportedTerms.api).toEqual(expect.arrayContaining(["Node.js", "Redis", "PostgreSQL"]));
});

test("ranking uses plain word overlap when the job lists no skills", () => {
  const jd = "Program Coordinator\n\nResponsibilities\n- Mentor students every week and run weekly sessions for students";
  expect(rankEntriesForJd(profile, jd, [], [], { experience: 1, projects: 1 }).experienceIds).toEqual(["ta"]);
});

test("a product posting with no tool list picks shipped work and CS fundamentals over support work", () => {
  // Requirements under "What You Bring", no tools named: the signals are
  // shipping to real users and CS fundamentals.
  const jd = [
    "Software Engineer", "", "What You'll Do:",
    "Build and ship the user-facing product that businesses use to manage payments.",
    "Own features end to end, from design conversations through shipping and iterating with real customers.",
    "", "What You Bring:",
    "Strong CS fundamentals plus a track record of building and shipping user-facing products end to end.",
    "Strong problem-solving skills and the ability to communicate technical solutions clearly.",
  ].join("\n");
  const shipped = ProfileSchema.parse({
    experience: [
      { id: "ta", company: "University", title: "Teaching Assistant", start: "Jan 2024", end: "Present", bullets: [
        "Mentored 50+ students weekly in data structures, algorithms, and Java." ] },
      { id: "it", company: "University", title: "IT Consultant", start: "Jan 2024", end: "Present", bullets: [
        "Improved system uptime for 300+ students by mitigating network threats on shared systems." ] },
    ],
    projects: [
      { id: "queue", name: "Queue", tech: ["Next.js"], start: "2024", end: "Present", bullets: [
        "Built and deployed an office-hours queue serving 200+ students weekly, cutting wait handling time by 50%." ] },
      { id: "proxy", name: "Proxy", tech: ["Python"], start: "2025", bullets: [
        "Reduced token usage by 86% with a memory system that scores context per request and routes it to smaller models." ] },
    ],
  });
  const ranked = rankEntriesForJd(shipped, jd, [], [], { experience: 1, projects: 1 });
  expect(ranked.experienceIds).toEqual(["ta"]);
  expect(ranked.projectIds).toEqual(["queue"]);
});

test("honest rewrites toward the job survive the fact check", () => {
  const jd = "Full Stack Engineer\nRequirements\n- TypeScript, React, PostgreSQL\n- Build web applications";
  const exp = { web: [
    "Saved 100+ developer hours annually by building a TypeScript, React and PostgreSQL CMS web application for 700+ hackers",
    "Cut costs by $1,000+ with a check-in system that removed 100+ hours of manual check-ins",
  ] };
  expect(guardResumeBulletFacts(profile, exp, {}, jd)).toEqual([]);
  expect(exp.web[0]).toMatch(/^Saved 100\+/);
});

test("the fact check rejects invented skills, results, changed numbers and dropped job skills", () => {
  const jd = "Engineer\nRequirements\n- Java\n- Kubernetes\n- Improve reliability";
  const exp = {
    web: [
      "Built a Kubernetes CMS using TypeScript, React and PostgreSQL for 700+ hackers, saving 100+ developer hours annually",
      "Developed a check-in system, cutting costs by $1,000+ and removing 100+ manual check-ins",
    ],
    ta: ["Mentored 50+ students weekly in Python, improving reliability"],
  };
  const warnings = guardResumeBulletFacts(profile, exp, {}, jd);
  expect(warnings.map((w) => w.reason.split(";")[0])).toEqual([
    "Technology or skill not supported by this profile entry",
    "Rewrite changed what a number measures",
    "Rewrite dropped a skill the job asks for",
  ]);
  expect(exp.web).toEqual(profile.experience[0].bullets);
  expect(exp.ta).toEqual(profile.experience[1].bullets);
});

test("rewrites returned out of order are matched to their own source bullet", () => {
  const exp = { web: [
    "Removed 100+ hours of manual check-ins with a check-in system, cutting costs by $1,000+",
    "Saved 100+ developer hours annually with a TypeScript, React and PostgreSQL CMS for 700+ hackers",
  ] };
  expect(guardResumeBulletFacts(profile, exp, {}, "")).toEqual([]);
  expect(exp.web[0]).toMatch(/^Saved/);
  expect(exp.web[1]).toMatch(/^Removed/);
});

test("rewrites must open with an action verb", () => {
  const proj = { api: ["Redis caching of hot PostgreSQL queries, cutting response time by 60%"] };
  expect(guardResumeBulletFacts(profile, {}, proj, "")[0].reason).toMatch(/action verb/);
});
