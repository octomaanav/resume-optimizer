import { test, expect, request } from "@playwright/test";
import { createServer } from "node:http";
import { companyFromJd, dropSentences, finishLetter, unsupportedLetterClaims } from "../../app/lib/cover-letter-guard";
import { jdForLetter, letterStyleProblems } from "../../app/lib/cover-letter-prompt";

const jd = "Company: Example Labs (fictional)\nRequirements\n- Python, PostgreSQL and Kubernetes\n- CI/CD with GitHub Actions";
const sources = [
  "Built a volunteer scheduling portal with TypeScript and PostgreSQL for 450+ coordinators.",
  "Lowered AWS S3 storage costs by 42% across 30+ buckets.",
  "Cut query latency by ~55% with a Python indexing cache.",
].join("\n");
const entries = [
  { names: ["Cedar Events"], text: "Built a volunteer scheduling portal with TypeScript and PostgreSQL for 450+ coordinators." },
  { names: ["MetricPulse"], text: "Python FastAPI. Cut query latency by ~55% with a Python indexing cache." },
];
const flagged = (letter: string) => unsupportedLetterClaims(letter, jd, sources, entries);

test("a letter can't claim a job skill the candidate never showed", () => {
  const claims = flagged("I have run Kubernetes clusters in production. I built a PostgreSQL system at Cedar Events.");
  expect(claims).toHaveLength(1);
  expect(claims[0].skills).toEqual(["Kubernetes"]);
});

test("naming the job's needs, or wanting to learn, is not a claim", () => {
  expect(flagged("My PostgreSQL work at Cedar Events fits your need for Kubernetes and PostgreSQL.")).toEqual([]);
  expect(flagged("This fits the role's focus on Kubernetes.")).toEqual([]);
  expect(flagged("I'm keen to learn Kubernetes on your team.")).toEqual([]);
  expect(unsupportedLetterClaims("I admire Example Labs' work on Kubernetes tooling.", jd, sources, entries, "Example Labs")).toEqual([]);
  expect(unsupportedLetterClaims("Example Labs uses Kubernetes, and I ran Kubernetes clusters.", jd, sources, entries, "Example Labs")).toHaveLength(1);
});

test("a real skill can't be pinned on the wrong project", () => {
  const claims = flagged("At MetricPulse I stored indexes in PostgreSQL. At Cedar Events I used PostgreSQL.");
  expect(claims.map((c) => c.sentence)).toEqual(["At MetricPulse I stored indexes in PostgreSQL."]);
});

test("numbers must come from the candidate and stay with their own result", () => {
  expect(flagged("I lowered S3 storage costs by 42% across 30+ buckets.")).toEqual([]);
  expect(flagged("MetricPulse cut query latency by ~55%.")).toEqual([]);
  const moved = flagged("I cut request retries by 42% with batching.");
  expect(moved[0]?.numbers).toEqual(["42"]);
  expect(flagged("I have 5 years of backend experience.")[0]?.numbers).toEqual(["5"]);
  expect(flagged("I watched p95 latency on S3 and RP2040 boards.")).toEqual([]);
});

test("dropping a sentence keeps the rest of its paragraph and the layout", () => {
  const letter = "Dear Team,\n\nOne. Two made up. Three.\n\nOnly bad.\n\nSincerely,\nAlex Doe";
  expect(dropSentences(letter, ["Two made up.", "Only bad."])).toBe("Dear Team,\n\nOne. Three.\n\nSincerely,\nAlex Doe");
  expect(dropSentences(letter, [])).toBe(letter);
});

test("letters always end with the candidate's name and keep no placeholders", () => {
  expect(finishLetter("Dear Team,\n\nI build things.", "Alex Doe", "")).toBe("Dear Team,\n\nI build things.\n\nSincerely,\nAlex Doe");
  expect(finishLetter("Dear Team,\n\nI build things. Sincerely,\nAlex Doe", "Alex Doe", "")).toBe("Dear Team,\n\nI build things.\n\nSincerely,\nAlex Doe");
  expect(finishLetter("Dear Team,\n\nI build things.\n\nBest regards,", "Alex Doe", "")).toBe("Dear Team,\n\nI build things.\n\nBest regards,\nAlex Doe");
  expect(finishLetter("Dear [Company] team,\n\nI want to join COMPANY_NAME.\n\nSincerely,\n[Your Name]\n[Your Email]", "Alex Doe", "Acme"))
    .toBe("Dear Acme team,\n\nI want to join Acme.\n\nSincerely,\nAlex Doe");
});

test("the company comes from the posting when it says so plainly", () => {
  expect(companyFromJd(jd)).toBe("Example Labs");
  expect(companyFromJd("About Stripe\nWe build payments.")).toBe("Stripe");
  expect(companyFromJd("At Figma, we make design accessible.")).toBe("Figma");
  expect(companyFromJd("About the role\nYou will build APIs.")).toBe("");
});

test("the letter page takes the job from the extension, writes without a base letter and says what it cut", async ({ page, context }) => {
  // A fake Ollama that invents a skill and leaves off the sign-off.
  const fake = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const letter = {
        title: "Cover letter", companyName: "Example Labs",
        outputMarkdown: "Dear Example Labs Hiring Team,\n\nI build PostgreSQL systems. I have run Kubernetes clusters in production.\n\nAt Cedar Events I built a volunteer scheduling portal with PostgreSQL for 450+ coordinators.",
      };
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ message: { content: JSON.stringify(letter) }, response: JSON.stringify(letter) }));
    });
  });
  await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
  const address = fake.address();
  if (!address || typeof address === "string") throw new Error("fake model failed to start");
  const api = await request.newContext({ baseURL: test.info().project.use.baseURL });
  try {
    const email = `cover-${Date.now()}@example.com`, password = "AuditPassword123!";
    expect((await api.post("/api/auth/register", { data: { email, password } })).ok()).toBeTruthy();
    const { csrfToken } = await (await api.get("/api/auth/csrf")).json();
    await api.post("/api/auth/callback/credentials", { form: { csrfToken, email, password } });
    await api.put("/api/database/profiles/me", { data: {
      name: "Alex Doe", skills: ["PostgreSQL"],
      experience: [{ id: "e1", company: "Cedar Events", title: "Developer", bullets: entries[0].text.split("\n") }],
      projects: [], education: [],
    } });
    await api.put("/api/database/workspace/me", { data: { coverLetters: [], settings: {
      aiProvider: "ollama", ollamaBaseUrl: `http://127.0.0.1:${address.port}`, ollamaModel: "fake" } } });
    await context.addCookies((await api.storageState()).cookies);

    await page.goto(`/optimize/cover-letter#jd=${encodeURIComponent(jd)}`);
    await expect.poll(() => page.url()).not.toContain("#jd=");
    await page.getByRole("button", { name: "Write one from your profile" }).click();
    await expect(page.getByRole("textbox", { name: "Job description", exact: true })).toHaveValue(jd, { timeout: 30_000 });

    await page.getByRole("button", { name: "Optimize", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Accept", exact: true }).click();
    const output = page.getByPlaceholder("Run Optimize to generate text here…");
    await expect(output).toHaveValue(/scheduling portal[^]*\n\nSincerely,\nAlex Doe$/);
    await expect(output).not.toHaveValue(/Kubernetes/);
    await expect(page.getByRole("status")).toContainText("Kubernetes");
    await expect(page.getByText("Detected company:")).toContainText("Example Labs");
  } finally {
    await api.dispose();
    fake.close();
  }
});

test("a real number or tool can't move to a different job", () => {
  const people = [
    { names: ["Mimeo"], text: "Reduced API latency by 40% using Redis caching and Spring Boot tuning." },
    { names: ["Cedar Events"], text: "Built a TypeScript and PostgreSQL portal for 450+ coordinators." },
  ];
  const src = people.map((e) => e.text).join("\n");
  const check = (s: string) => unsupportedLetterClaims(s, "", src, people);
  expect(check("At Mimeo, I reduced API latency by 40% with Redis.")).toEqual([]);
  const moved = check("At Cedar Events, I reduced API latency by 40% using Redis and Spring Boot.");
  expect(moved[0]?.numbers).toEqual(["40"]);
  expect(moved[0]?.skills).toEqual(expect.arrayContaining(["Redis", "Spring Boot"]));
});

test("a letter that reads as generated is flagged: stock opening, dangling 'also', number stacking, self-grading, AI-screening replies", () => {
  const bad = [
    "Dear Hiring Team,",
    "I am applying for the open position on your team. I also serve as Lead Engineer at Cedar Events, where I grew the portal to 450+ users, saved 60+ hours and cut load times 43%.",
    "Both projects show how I approach problems. Your process uses AI to review and summarize applications, and I wrote this letter myself.",
    "Sincerely,\nAlex Doe",
  ].join("\n\n");
  const problems = letterStyleProblems(bad).map((p) => p.sentence);
  expect(problems).toContain("I am applying for the open position on your team.");
  expect(problems.some((s) => s.startsWith("I also serve as Lead Engineer"))).toBe(true);
  expect(problems).toContain("Both projects show how I approach problems.");
  expect(problems.some((s) => s.startsWith("Your process uses AI"))).toBe(true);

  const good = [
    "Dear Example Labs Hiring Team,",
    "Most of what I've built started with a problem that was quietly wasting people's time. This project taught me to cut scope early.",
    "At Cedar Events every new committee rebuilt the scheduling tools from scratch, so I built one portal the next group could inherit. It now runs dispatch for 450+ coordinators.",
    "I'd welcome the chance to talk about what your team is building.",
    "Sincerely,\nAlex Doe",
  ].join("\n\n");
  expect(letterStyleProblems(good)).toEqual([]);
});

test("the posting a letter sees keeps the job and the company but not legal, benefits or AI-screening text", () => {
  const posting = [
    "About Example Labs",
    "We build tools that help clinics schedule care.",
    "",
    "What you'll do",
    "- Build APIs in Python and PostgreSQL",
    "",
    "Our application process uses AI to review and summarize applications. A person makes every final decision.",
    "",
    "Equal Opportunity",
    "Example Labs is an equal opportunity employer without regard to race, sex or veteran status.",
    "",
    "Benefits",
    "- 401k match and unlimited PTO",
  ].join("\n");
  const out = jdForLetter(posting, 5000);
  expect(out).toContain("help clinics schedule care");
  expect(out).toContain("Python and PostgreSQL");
  expect(out).not.toMatch(/uses AI to review|equal opportunity|401k/i);
});

test("a flagged letter is revised as a whole, not left with holes", async () => {
  const prompts: string[] = [];
  const letters = [
    "Dear Example Labs Hiring Team,\n\nI am applying for the open position on your team. I have run Kubernetes clusters in production.\n\nBoth projects show how I work.\n\nSincerely,\nAlex Doe",
    "Dear Example Labs Hiring Team,\n\nI like building tools other people end up depending on. At Cedar Events I built a scheduling portal with PostgreSQL that the next team could inherit, and it now handles 450+ coordinators.\n\nI'd welcome the chance to talk about what your team is building.\n\nSincerely,\nAlex Doe",
  ];
  const fake = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const parsed = JSON.parse(body || "{}");
      prompts.push(String(parsed.prompt ?? parsed.messages?.filter((m: { role: string }) => m.role === "user").map((m: { content: string }) => m.content).join("\n") ?? ""));
      const reply = JSON.stringify({ title: "Cover letter", companyName: "Example Labs", outputMarkdown: letters[Math.min(prompts.length - 1, 1)] });
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ message: { content: reply }, response: reply, done: true }));
    });
  });
  await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
  const address = fake.address();
  if (!address || typeof address === "string") throw new Error("fake model failed to start");
  const api = await request.newContext({ baseURL: test.info().project.use.baseURL });
  try {
    const email = `cover-rev-${Date.now()}@example.com`, password = "AuditPassword123!";
    expect((await api.post("/api/auth/register", { data: { email, password } })).ok()).toBeTruthy();
    const { csrfToken } = await (await api.get("/api/auth/csrf")).json();
    await api.post("/api/auth/callback/credentials", { form: { csrfToken, email, password } });
    const res = await api.post("/api/ai/generate", {
      headers: { "x-ai-provider": "ollama", "x-ollama-base-url": `http://127.0.0.1:${address.port}`, "x-ollama-model": "fake" },
      data: {
        kind: "coverLetter",
        profile: { name: "Alex Doe", skills: ["PostgreSQL"], education: [], projects: [],
          experience: [{ id: "e1", company: "Cedar Events", title: "Developer", bullets: [entries[0].text] }] },
        jd: `${jd}\n\nWe use AI to review and summarize applications; people make the final decisions.`,
      },
    });
    expect(res.status(), await res.text()).toBe(200);
    const out = await res.json();
    expect(prompts[0]).toContain("Relevance beats impressiveness");
    expect(prompts[0]).not.toContain("AI to review and summarize");
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("Your previous letter:\nDear Example Labs Hiring Team,");
    expect(prompts[1]).toContain('"I have run Kubernetes clusters in production."');
    expect(prompts[1]).toContain('"I am applying for the open position on your team."');
    expect(prompts[1]).toContain('"Both projects show how I work."');
    expect(out.outputMarkdown).toContain("tools other people end up depending on");
    expect(out.outputMarkdown).toMatch(/\n\nSincerely,\nAlex Doe$/);
    expect(out.removedClaims).toEqual([]);
  } finally {
    await api.dispose();
    fake.close();
  }
});

test("quantities written out in words must come from the candidate too", () => {
  const own = "Built a volunteer portal for 450+ coordinators over 3 weeks.\nWorked two years at Mimeo.";
  const out = unsupportedLetterClaims("It took me about two weeks to set up. It saves thousands of hours. It took three weeks. I spent two years at Mimeo. I built two projects.", "", own);
  expect(out.map((c) => c.numbers)).toEqual([["two weeks"], ["thousands of"]]);
});
