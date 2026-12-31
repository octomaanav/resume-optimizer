import { test, expect, request } from "@playwright/test";
import { createServer } from "node:http";
import { entriesUsedIn, questionParts, unansweredParts } from "../../app/lib/answer-question";
import { echoedExample } from "../../app/lib/answer-prompt";
import { polishAnswer } from "../../app/lib/answer-style";
import { classifyQuestion, selectStories } from "../../app/lib/story-selection";

test("answers lose em dashes, stock phrases and self-grading filler", () => {
  const out = polishAnswer("Gauntlet ships AI products weekly—that aligns perfectly with how I work. I leveraged Redis for a robust cache. Both projects show how much I care about reliability. That's the kind of work I want to do.");
  expect(out).toBe("Gauntlet ships AI products weekly, that fits how I work. I used Redis for a cache.");
  expect(polishAnswer("It took 10–15 minutes before.")).toBe("It took 10–15 minutes before.");
  // Dots inside names and numbers don't end a sentence (they used to drop the text before them).
  expect(polishAnswer("ShiftBoard was my first Next.js app. I used Node.js and Python 3.12 there. Both projects show how much I care.")).toBe("ShiftBoard was my first Next.js app. I used Node.js and Python 3.12 there.");
  expect(polishAnswer("I'm excited about this role because it aligns with my focus. The work deeply resonates with me.")).toBe("I'm interested in this role because it fits my focus. The work appeals to me.");
  // A plain lesson is allowed; grading oneself still isn't.
  expect(polishAnswer("I built a scheduler. That experience taught me how small decisions affect someone's day.")).toBe("I built a scheduler. That experience taught me how small decisions affect someone's day.");
  // Never strips a short answer down to nothing.
  expect(polishAnswer("That's the kind of work I want.")).toBe("That's the kind of work I want.");
});

test("forward-looking questions don't get forced into a past story", () => {
  const profile = { experience: [], projects: [], education: [], skills: [] } as never;
  for (const q of ["Why Gauntlet?", "Why do you want to work at Gauntlet?", "What kind of problems do you want to solve?",
    "What do you hope to build here?", "What motivates you?"]) {
    expect(selectStories(profile, q).storyOptional, q).toBe(true);
  }
  for (const q of ["Tell us about a project you're proud of.", "Describe a technical challenge you faced."]) {
    expect(selectStories(profile, q).storyOptional, q).toBe(false);
  }
  expect(classifyQuestion("Why did you choose Redis for that project?").map((a) => a.id)).not.toContain("motivation");
});

const synthetic = {
  name: "Alex Doe", skills: ["Redis", "Python"], education: [],
  experience: [{ id: "e1", company: "Northwind", title: "Backend Intern", bullets: ["Added Redis caching to the order API, cutting latency by 40%", "Wrote a Python job that cleans stale uploads"] }],
  projects: [
    { id: "p1", name: "InventoryScan", tech: ["React Native"], bullets: ["Barcode-driven warehouse tool that turns scanner notes and photos into stock logs in under 30 seconds", "Synced stock updates across mobile, backend and dashboard"] },
    { id: "p2", name: "ShiftBoard", tech: ["Next.js"], bullets: ["Shift scheduling tool that replaced spreadsheet signups for 300 staff", "Learned Next.js server actions in a weekend to ship the first version"] },
  ],
};

test("a question's description parts are each answered, and stories other answers told are recognised", () => {
  expect(questionParts("Tell us why you're a fit for this role\nWhy are you interested in this role? What is your experience working with older adults and their families? What is your experience working in the care management setting?"))
    .toEqual(["Tell us why you're a fit for this role", "Why are you interested in this role?", "What is your experience working with older adults and their families?", "What is your experience working in the care management setting?"]);
  expect(questionParts("Why us?")).toEqual(["Why us?"]);
  const other = "So we built a barcode warehouse pipeline: workers scan labels and take photos, and the system turns that into stock logs synced across mobile, backend, and a dashboard. Audit time dropped.";
  expect([...entriesUsedIn(synthetic as never, [other])]).toEqual(["p1"]);
  expect([...entriesUsedIn(synthetic as never, ["At Northwind I made the API faster."])]).toEqual(["e1"]);
  expect(entriesUsedIn(synthetic as never, []).size).toBe(0);

  const parts = questionParts("Why are you interested in this role? What is your experience working with older adults and their families? What is your experience working in the care management setting?");
  expect(unansweredParts(parts, "I like building backends on AWS and made APIs faster at an internship.")).toEqual(parts.slice(1));
  expect(unansweredParts(parts, "I haven't worked with older adults or in care management, but I tutor every week.")).toEqual([]);
  expect(unansweredParts(["Why us?"], "Because.")).toEqual([]);

  // Retelling the prompt's fictional example as the candidate's own story is caught.
  const mine = "Built ShiftBoard, a shift scheduling tool for campus staff. Assisted first-years.";
  const echoed = echoedExample(["I don't have patient experience.", "I reduced appointment no-shows through automated reminders at a university advising office."], mine);
  expect(echoed.map((e) => e.sentence)).toEqual(["I reduced appointment no-shows through automated reminders at a university advising office."]);
  // Words that are really the candidate's don't count.
  expect(echoedExample(["I built a scheduling tool with automated reminders."], "Scheduling tool that sends automated reminders")).toEqual([]);
});

test("answers cover every part, skip stories already told and redraft instead of leaving a hole", async () => {
  const prompts: string[] = [];
  const replies = [
    "I learned Kubernetes in a week at Northwind. It made the order API faster.",
    "ShiftBoard was my first Next.js app, so I learned server actions over a weekend by building the signup flow first and reading the docs as I hit each wall.",
  ];
  const fake = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const parsed = JSON.parse(body || "{}");
      prompts.push(String(parsed.prompt ?? parsed.messages?.filter((m: { role: string }) => m.role === "user").map((m: { content: string }) => m.content).join("\n") ?? ""));
      const reply = JSON.stringify({ optimizedAnswer: replies[Math.min(prompts.length - 1, replies.length - 1)] });
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ message: { content: reply }, response: reply, done: true }));
    });
  });
  await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
  const address = fake.address();
  if (!address || typeof address === "string") throw new Error("fake model failed to start");
  const api = await request.newContext({ baseURL: test.info().project.use.baseURL });
  try {
    const email = `answer-${Date.now()}@example.com`, password = "AuditPassword123!";
    expect((await api.post("/api/auth/register", { data: { email, password } })).ok()).toBeTruthy();
    const { csrfToken } = await (await api.get("/api/auth/csrf")).json();
    await api.post("/api/auth/callback/credentials", { form: { csrfToken, email, password } });

    const res = await api.post("/api/ai/generate", {
      headers: { "x-ai-provider": "ollama", "x-ollama-base-url": `http://127.0.0.1:${address.port}`, "x-ollama-model": "fake" },
      data: {
        kind: "applicationAnswer", profile: synthetic,
        jd: "Acme Care is hiring a software engineer. You will work with Kubernetes, Redis and Next.js.",
        applicationQuestion: "Share an example of learning a new system or technology quickly.\nWhat was new to you? How did you get up to speed?",
        otherAnswers: ["We built a barcode warehouse pipeline: workers scan labels and take photos, and stock logs sync across mobile, backend and the dashboard."],
      },
    });
    expect(res.status(), await res.text()).toBe(200);
    const out = await res.json();

    // Every part of the question is listed for the model.
    expect(prompts[0]).toContain("1. Share an example of learning a new system or technology quickly.");
    expect(prompts[0]).toContain("3. How did you get up to speed?");
    // The story the other answer told isn't offered again; the other answer is shown so it isn't echoed.
    const work = prompts[0].match(/RELEVANT WORK:\n([\s\S]*?)\n\n(?:NOTES|JOB DESCRIPTION)/)?.[1] ?? "";
    expect(work).toContain("ShiftBoard");
    expect(work).not.toContain("InventoryScan");
    expect(prompts[0]).toContain("OTHER ANSWERS:\n- We built a barcode warehouse pipeline");
    expect(prompts[0]).toContain("Never invent skills, motivations");
    // The invented skill caused a redraft quoting the sentence, and the clean redraft won.
    expect(prompts).toHaveLength(2);
    // The revision edits the previous answer instead of starting over.
    expect(prompts[1]).toContain("Your previous answer:\nI learned Kubernetes in a week at Northwind.");
    expect(prompts[1]).toContain('- "I learned Kubernetes in a week at Northwind."');
    expect(out.optimizedAnswer).toContain("ShiftBoard");
    expect(out.removedClaims).toEqual([]);
  } finally {
    await api.dispose();
    fake.close();
  }
});
