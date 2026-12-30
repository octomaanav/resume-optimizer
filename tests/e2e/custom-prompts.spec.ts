import { test, expect, request, type APIRequestContext } from "@playwright/test";
import { createServer } from "node:http";
import { writingTells, polishAnswer } from "../../app/lib/answer-style";
import { instructionsFor, outputFormatFor, PROMPT_TASKS } from "../../app/lib/ai-prompts";
import { SettingsSchema } from "../../app/lib/document-schemas";

// The answer a user flagged as AI-sounding: every fact is real, but it reads generated.
const SLOP = `One thing my resume doesn't show well is how I pick problems. I usually start with something that frustrates me or the people around me, and the project becomes a way to fix it. As Web Lead for UB Hacking, that meant replacing a platform we rebuilt from scratch every year with a reusable system that now saves 100+ developer hours annually.

Lately I've been more interested in AI systems that take action instead of just generating text. For Carbonproxy, a project that won 1st Place (Virtual Track) at HackDuke 2025, I built a vector-based memory system. Instead of sending the full conversation history, it retrieves relevance-scored context for each request, which cut token usage by about 86%.

I tend to favor reliable, maintainable solutions over clever ones, and I have a hard time walking away from a problem I haven't solved. I'm a CS student at the University at Buffalo, and I'm looking for an internship where I can learn how experienced engineers make those decisions on systems people actually depend on.`;

test("AI-sounding phrasing is caught even when every fact is real", () => {
  const flagged = writingTells(polishAnswer(SLOP));
  const about = (start: string) => flagged.find((t) => t.sentence.startsWith(start))?.problem ?? "";
  expect(about("One thing my resume")).toContain("framing opener");
  expect(about("I usually start")).toContain("states a trait");
  expect(about("For Carbonproxy")).toContain("award");
  expect(about("Instead of sending")).toContain("contrast");
  expect(about("I tend to favor")).toContain("states a trait");
  expect(about("I'm a CS student")).toContain("growth");
  // "1st" and "2025" are not results; 100+ and 86% are.
  expect(flagged.some((t) => /numbers in total/.test(t.problem))).toBe(false);
  // "actually" is dropped outright.
  expect(polishAnswer(SLOP)).toContain("systems people depend on");

  const plain = "Every year UB Hacking's web team rebuilt the event platform from scratch, and every year the same bugs came back because nobody who'd fixed them was still around. When I became Web Lead I stopped the rebuild and spent most of the fall cutting features from the plan, since anything I added the next team would have to maintain. The system we ended up with has run the event for 700+ participants, and this year's team changed it instead of replacing it.";
  expect(writingTells(plain)).toEqual([]);
  // An award is fine when the question asks about one.
  expect(writingTells("Carbonproxy won 1st place at HackDuke.", { question: "What achievement are you proudest of?" })).toEqual([]);
});

test("a custom prompt replaces the built-in one, a skill is added on top, and the reply format always stays", () => {
  expect(instructionsFor({}, "answer")).toBe(PROMPT_TASKS.answer.instructions);
  expect(instructionsFor({ answer: { prompt: "   ", skill: "" } }, "answer")).toBe(PROMPT_TASKS.answer.instructions);
  const own = instructionsFor({ answer: { prompt: "Write like a pirate.", skill: "- Short sentences" } }, "answer");
  expect(own).toContain("Write like a pirate.");
  expect(own).not.toContain(PROMPT_TASKS.answer.instructions.slice(0, 60));
  expect(own).toContain("SKILL");
  expect(own).toContain("- Short sentences");
  const skillOnly = instructionsFor({ coverLetter: { prompt: "", skill: "Never mention GPA" } }, "coverLetter");
  expect(skillOnly.startsWith(PROMPT_TASKS.coverLetter.instructions)).toBe(true);
  expect(skillOnly).toContain("Never mention GPA");
  expect(outputFormatFor("answer")).toContain('"optimizedAnswer"');
  // Old settings without the field still parse.
  expect(SettingsSchema.parse({}).aiPrompts).toEqual({});
});

/** A fake Ollama that records each prompt and answers with the given replies in turn. */
async function fakeModel(replies: string[]) {
  const prompts: string[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const parsed = JSON.parse(body || "{}");
      prompts.push(String(parsed.prompt ?? parsed.messages?.filter((m: { role: string }) => m.role === "user").map((m: { content: string }) => m.content).join("\n") ?? ""));
      const reply = replies[Math.min(prompts.length - 1, replies.length - 1)];
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ message: { content: reply }, response: reply, done: true }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fake model failed to start");
  return { prompts, port: address.port, close: () => server.close() };
}

// One account for the whole file: sign-ups are rate limited.
let account: { email: string; password: string } | null = null;
async function signedIn(): Promise<APIRequestContext> {
  const api = await request.newContext({ baseURL: test.info().project.use.baseURL });
  if (!account) {
    account = { email: `prompts-${Date.now()}@example.com`, password: "AuditPassword123!" };
    expect((await api.post("/api/auth/register", { data: account })).ok()).toBeTruthy();
  }
  const { csrfToken } = await (await api.get("/api/auth/csrf")).json();
  await api.post("/api/auth/callback/credentials", { form: { csrfToken, ...account } });
  return api;
}

const profile = {
  name: "Alex Doe", skills: ["PostgreSQL"], education: [], projects: [],
  experience: [{ id: "e1", company: "UB Hacking", title: "Web Lead", bullets: ["Built a registration system with TypeScript and PostgreSQL for 700+ participants"] }],
};
const SLOPPY_ANSWER = "One thing my resume doesn't show is how I pick problems. I tend to favor reliable solutions over clever ones. At UB Hacking I built a registration system for 700+ participants.";
const PLAIN_ANSWER = "At UB Hacking the registration tool fell over every year, so I rebuilt it as one system the next team could keep. It has run the event for 700+ participants.";

test("with the built-in prompt, an AI-sounding answer is revised", async () => {
  const fake = await fakeModel([JSON.stringify({ optimizedAnswer: SLOPPY_ANSWER }), JSON.stringify({ optimizedAnswer: PLAIN_ANSWER })]);
  const api = await signedIn();
  try {
    const res = await api.post("/api/ai/generate", {
      headers: { "x-ai-provider": "ollama", "x-ollama-base-url": `http://127.0.0.1:${fake.port}`, "x-ollama-model": "fake" },
      data: { kind: "applicationAnswer", profile, jd: "", applicationQuestion: "Anything else you'd like us to know?" },
    });
    expect(res.status(), await res.text()).toBe(200);
    expect(fake.prompts[0]).toContain("Show traits through what the candidate did");
    expect(fake.prompts[0].trimEnd()).toMatch(/OUTPUT FORMAT \(required\):\n.*"optimizedAnswer"[^\n]*$/);
    expect(fake.prompts).toHaveLength(2);
    expect(fake.prompts[1]).toContain("read as AI-written");
    expect(fake.prompts[1]).toContain(`- "I tend to favor reliable solutions over clever ones.": states a trait`);
    expect((await res.json()).optimizedAnswer).toBe(PLAIN_ANSWER);
  } finally {
    await api.dispose();
    fake.close();
  }
});

test("a user's own prompt and skill are used for that task, and style is left to them", async () => {
  const fake = await fakeModel([JSON.stringify({ optimizedAnswer: SLOPPY_ANSWER })]);
  const api = await signedIn();
  try {
    const res = await api.post("/api/ai/generate", {
      headers: { "x-ai-provider": "ollama", "x-ollama-base-url": `http://127.0.0.1:${fake.port}`, "x-ollama-model": "fake" },
      data: {
        kind: "applicationAnswer", profile, jd: "", applicationQuestion: "Anything else you'd like us to know?",
        aiPrompts: {
          answer: { prompt: "MY OWN ESSAY PROMPT: be blunt.", skill: "MY SKILL: write in short sentences." },
          coverLetter: { prompt: "COVER LETTER PROMPT", skill: "" },
        },
      },
    });
    expect(res.status(), await res.text()).toBe(200);
    const prompt = fake.prompts[0];
    expect(prompt.startsWith("MY OWN ESSAY PROMPT: be blunt.")).toBe(true);
    expect(prompt).toContain("MY SKILL: write in short sentences.");
    expect(prompt).not.toContain("Show traits through what the candidate did");
    expect(prompt).not.toContain("COVER LETTER PROMPT");
    // The data and the reply format are still added.
    expect(prompt).toContain("RELEVANT WORK:");
    expect(prompt).toContain('"optimizedAnswer"');
    // No style revision with a custom prompt; the facts are all supported, so nothing is cut.
    expect(fake.prompts).toHaveLength(1);
    expect((await res.json()).optimizedAnswer).toContain("At UB Hacking I built a registration system");
  } finally {
    await api.dispose();
    fake.close();
  }
});

test("a custom résumé prompt and skill reach bullet tailoring", async () => {
  const fake = await fakeModel([JSON.stringify({ experienceBulletsById: { e1: ["Built a PostgreSQL registration system for 700+ participants"] }, projectBulletsById: {} })]);
  const api = await signedIn();
  try {
    const res = await api.post("/api/ai/generate", {
      headers: { "x-ai-provider": "ollama", "x-ollama-base-url": `http://127.0.0.1:${fake.port}`, "x-ollama-model": "fake" },
      data: {
        kind: "resume", mode: "bullets", profile, jd: "We need PostgreSQL.", selectedExperienceIds: ["e1"],
        aiPrompts: { resume: { prompt: "RESUME PROMPT: keep bullets under 20 words.", skill: "RESUME SKILL" } },
      },
    });
    expect(res.status(), await res.text()).toBe(200);
    expect(fake.prompts[0].startsWith("RESUME PROMPT: keep bullets under 20 words.")).toBe(true);
    expect(fake.prompts[0]).toContain("RESUME SKILL");
    expect(fake.prompts[0]).not.toContain("You tailor resume bullets to a job.");
    expect(fake.prompts[0]).toContain('"experienceBulletsById"');
  } finally {
    await api.dispose();
    fake.close();
  }
});

test("prompts and skills are edited per task in Settings and kept after saving", async ({ page, context }) => {
  const api = await signedIn();
  try {
    await context.addCookies((await api.storageState()).cookies);
    await page.goto("/settings");
    await page.getByRole("button", { name: /Cover letters/ }).click();
    const prompt = page.getByRole("textbox", { name: "Cover letters prompt" });
    await expect(prompt).toHaveValue("");
    await page.getByRole("button", { name: "Edit a copy of the built-in" }).click();
    await expect(prompt).toHaveValue(/^You write cover letters on behalf of a candidate/);
    await prompt.fill("Write a three-sentence cover letter.");
    await page.getByRole("button", { name: /Essays & questions/ }).click();
    await page.getByRole("textbox", { name: "Essays & questions skill" }).fill("- Never mention my GPA");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText(/^Saved/)).toBeVisible();

    await page.reload();
    await page.getByRole("button", { name: /Cover letters/ }).click();
    await expect(page.getByRole("textbox", { name: "Cover letters prompt" })).toHaveValue("Write a three-sentence cover letter.");
    await expect(page.getByRole("button", { name: /Cover letters/ })).toContainText("Custom");
    await page.getByRole("button", { name: /Essays & questions/ }).click();
    await expect(page.getByRole("textbox", { name: "Essays & questions skill" })).toHaveValue("- Never mention my GPA");
    await expect(page.getByRole("textbox", { name: "Essays & questions prompt" })).toHaveValue("");
    // Reset goes back to the built-in.
    await page.getByRole("button", { name: /Cover letters/ }).click();
    await page.getByRole("button", { name: "Reset to built-in" }).click();
    await expect(page.getByRole("textbox", { name: "Cover letters prompt" })).toHaveValue("");
  } finally {
    await api.dispose();
  }
});
