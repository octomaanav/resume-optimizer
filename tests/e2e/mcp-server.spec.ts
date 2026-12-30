import { test, expect, request, type APIRequestContext } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";

/*
 * The remote MCP server (/api/mcp), personal tokens and the OAuth flow,
 * against the running app (E2E_BASE_URL, default localhost:3000). The data
 * tools need cloud workspaces on (NEXT_PUBLIC_CLOUD_WORKSPACES_ENABLED=true).
 */
const baseURL = process.env.E2E_BASE_URL || "http://localhost:3000";
const password = "AuditPassword123!";
const REDIRECT = "http://127.0.0.1:50123/callback";

let api: APIRequestContext;
let cloud = false;
let token = "";
let rpcId = 0;

async function rpc(bearer: string, method: string, params: Record<string, unknown> = {}) {
  const res = await api.post("/api/mcp", {
    headers: { authorization: `Bearer ${bearer}`, accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id: ++rpcId, method, params },
  });
  return { status: res.status(), body: res.status() === 200 ? await res.json() : null };
}
async function call(name: string, args: Record<string, unknown> = {}, bearer = token) {
  return (await rpc(bearer, "tools/call", { name, arguments: args })).body.result as { content: { type: string; text?: string; resource?: { mimeType: string; blob: string } }[]; isError?: boolean };
}
const data = (r: Awaited<ReturnType<typeof call>>) => JSON.parse(r.content[0].text!);
const consentFrom = (html: string) => /name\\?"(?::\\?"|=")consent\\?",?\\?"?(?:value\\?":\\?"| value=")([A-Za-z0-9_.-]+)/.exec(html)?.[1] ?? "";

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  api = await request.newContext({ baseURL });
  const email = `mcp-${Date.now()}@example.com`;
  expect((await api.post("/api/auth/register", { data: { email, password, name: "Mcp Tester" } })).status()).toBe(201);
  const { csrfToken } = await (await api.get("/api/auth/csrf")).json();
  await api.post("/api/auth/callback/credentials", { form: { csrfToken, email, password }, headers: { "X-Auth-Return-Redirect": "1" } });
  cloud = (await (await api.get("/api/mcp/tokens")).json()).cloudWorkspaces;
  if (cloud) {
    await api.put("/api/database/profiles/me", { data: { profile: {
      name: "Mcp Tester", email,
      experience: [{ id: "e1", company: "Acme", title: "Backend Engineer", start: "2023", end: "Present", bullets: ["Built a Python service with PostgreSQL that processed 2M events a day", "Cut API latency by 40% with Redis caching"] }],
      projects: [{ id: "p1", name: "Tracker", tech: ["React", "TypeScript"], bullets: ["Built a React app to track job applications"] }],
      skills: ["Python", "PostgreSQL", "Redis", "React"],
    } } });
  }
  const created = await api.post("/api/mcp/tokens", { headers: { origin: baseURL }, data: { name: "e2e", scopes: ["read", "write"], expiresInDays: 30 } });
  expect(created.status()).toBe(201);
  token = (await created.json()).token;
});

test.afterAll(async () => {
  await api?.dispose();
});

test("discovery metadata and the 401 challenge point clients at OAuth", async () => {
  const resource = await (await api.get("/.well-known/oauth-protected-resource/api/mcp")).json();
  expect(resource.resource).toBe(`${baseURL}/api/mcp`);
  const as = await (await api.get("/.well-known/oauth-authorization-server")).json();
  expect(as.code_challenge_methods_supported).toEqual(["S256"]);
  const anon = await api.post("/api/mcp", { headers: { accept: "application/json, text/event-stream", cookie: "" }, data: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
  expect(anon.status()).toBe(401);
  expect(anon.headers()["www-authenticate"]).toContain("resource_metadata=");
  expect((await rpc("tlr_pat_wrong", "tools/list")).status).toBe(401);
});

test("personal tokens: made only from TailR's own pages, scoped tool list", async () => {
  expect(token.startsWith("tlr_pat_")).toBe(true);
  const foreign = await api.post("/api/mcp/tokens", { headers: { origin: "https://evil.example" }, data: { name: "x", scopes: ["read"] } });
  expect(foreign.status()).toBe(403);
  const init = await rpc(token, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } });
  expect(init.body.result.serverInfo.name).toBe("tailr");
  const names = (await rpc(token, "tools/list")).body.result.tools.map((t: { name: string }) => t.name);
  expect(names).toEqual(expect.arrayContaining(["get_profile", "check_answer", "save_answer", "build_resume_pdf"]));
  expect(names).not.toContain("tailor_resume"); // no "ai" scope
  expect((await call("tailor_resume", { jd: "x" })).isError).toBe(true);
  const prompts = (await rpc(token, "prompts/list")).body.result.prompts as Array<{ name: string }>;
  expect(prompts.map((p) => p.name)).toContain("apply");
  const applyPrompt = (await rpc(token, "prompts/get", { name: "apply", arguments: { query: "backend", count: "5" } })).body.result;
  expect(applyPrompt.messages[0].content.text).toContain("Prepare 5 high-fit job applications");
});

test("tools that need no stored data", async () => {
  const kw = data(await call("extract_keywords", { jd: "We need a backend engineer with Python, PostgreSQL, Kubernetes and Redis." })).keywords;
  expect(kw).toEqual(expect.arrayContaining(["Python", "Kubernetes"]));
});

test("data tools, checks and writes on the cloud workspace", async () => {
  test.skip(!cloud, "cloud workspaces are off on this server");
  expect(data(await call("get_profile")).experience[0].company).toBe("Acme");
  const match = data(await call("match_resume_to_job", { jd: "Python, PostgreSQL, Kubernetes, Redis" }));
  expect(match.matched).toContain("Python");
  expect(match.missing).toContain("Kubernetes");

  const answer = data(await call("check_answer", {
    question: "Tell us about a backend project.",
    answer: "At Acme I built a Python service with PostgreSQL that processed 2M events a day. I also led a team of 12 engineers and cut costs by 90% using Kubernetes.",
  }));
  expect(answer.ok).toBe(false);
  expect(answer.unsupportedClaims[0].unsupported).toEqual(expect.arrayContaining(["Kubernetes", "12", "90"]));
  expect(answer.cleaned).not.toContain("Kubernetes");

  const bullets = data(await call("check_resume_bullets", { jd: "Kubernetes", experienceBulletsById: { e1: ["Built a Python and Kubernetes service with PostgreSQL that processed 5M events a day"] } }));
  expect(bullets.experienceBulletsById.e1[0]).toContain("2M");
  expect(data(await call("get_writing_context", { task: "answer", question: "Why this job?", jd: "Backend role using Python." })).prompt.length).toBeGreaterThan(200);

  expect((await call("save_answer", { question: "Are you authorized to work in the US?", answer: "Yes" })).isError).toBeFalsy();
  const saved = data(await call("list_saved_answers", { query: "authorized" }));
  expect(saved.total).toBe(1);
  expect((await call("delete_saved_answer", { id: saved.answers[0].id })).isError).toBeFalsy();
  expect(data(await call("update_profile", { changes: { summary: "Backend engineer." } })).profile.summary).toBe("Backend engineer.");
  expect((await call("update_profile", { changes: { passwordHash: "x" } })).isError).toBe(true);

  const pdf = await call("build_resume_pdf");
  expect(pdf.isError).toBeFalsy();
  expect(Buffer.from(pdf.content[1].resource!.blob, "base64").subarray(0, 4).toString()).toBe("%PDF");
});

test("OAuth: registration, consent, PKCE, single-use codes, rotation, disconnect", async () => {
  const bad = await api.post("/api/oauth/register", { data: { redirect_uris: ["javascript:alert(1)"] } });
  expect(bad.status()).toBe(400);
  expect((await api.post("/api/oauth/register", { data: { redirect_uris: ["http://evil.example/cb"] } })).status()).toBe(400);
  const client = await (await api.post("/api/oauth/register", { data: { client_name: "E2E Client", redirect_uris: ["http://127.0.0.1:33418/callback"] } })).json();

  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const query = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "xyz", scope: "read ai", resource: `${baseURL}/api/mcp` });
  const approve = async (decision: "allow" | "deny", origin = baseURL, tamper = false) => {
    const page = await api.get(`/oauth/authorize?${query}`);
    const html = await page.text();
    expect(html).toContain("E2E Client");
    const consent = consentFrom(html);
    expect(consent).not.toBe("");
    return api.post("/api/oauth/authorize", { headers: { origin }, form: { consent: tamper ? consent.slice(0, -1) + (consent.endsWith("A") ? "B" : "A") : consent, decision }, maxRedirects: 0 });
  };

  expect((await approve("allow", "https://evil.example")).status()).toBe(403);
  expect((await approve("allow", baseURL, true)).status()).toBe(400);
  const denied = new URL((await approve("deny")).headers().location);
  expect(denied.searchParams.get("error")).toBe("access_denied");

  const exchange = (code: string, codeVerifier: string) =>
    api.post("/api/oauth/token", { form: { grant_type: "authorization_code", code, client_id: client.client_id, redirect_uri: REDIRECT, code_verifier: codeVerifier } });
  const first = new URL((await approve("allow")).headers().location);
  expect(first.port).toBe("50123"); // any loopback port is accepted
  expect(first.searchParams.get("state")).toBe("xyz");
  expect((await exchange(first.searchParams.get("code")!, "wrong".repeat(10))).status()).toBe(400);
  expect((await exchange(first.searchParams.get("code")!, verifier)).status()).toBe(400); // a failed attempt used the code up

  const code = new URL((await approve("allow")).headers().location).searchParams.get("code")!;
  const tokens = await (await exchange(code, verifier)).json();
  expect(tokens.scope).toBe("read ai");
  expect((await exchange(code, verifier)).status()).toBe(400);
  const names = (await rpc(tokens.access_token, "tools/list")).body.result.tools.map((t: { name: string }) => t.name);
  expect(names).toContain("tailor_resume");
  expect(names).not.toContain("save_answer");

  const refresh = (refresh_token: string) => api.post("/api/oauth/token", { form: { grant_type: "refresh_token", refresh_token, client_id: client.client_id } });
  const rotated = await (await refresh(tokens.refresh_token)).json();
  expect(rotated.refresh_token).not.toBe(tokens.refresh_token);
  expect((await refresh(tokens.refresh_token)).status()).toBe(400);

  const overview = await (await api.get("/api/mcp/tokens")).json();
  const app = overview.apps.find((a: { name: string }) => a.name === "E2E Client");
  expect((await api.delete(`/api/mcp/tokens/${app.id}`, { headers: { origin: baseURL } })).ok()).toBe(true);
  expect((await rpc(rotated.access_token, "tools/list")).status).toBe(401);

  const unregistered = await api.get(`/oauth/authorize?${new URLSearchParams({ ...Object.fromEntries(query), redirect_uri: "https://evil.example/cb" })}`);
  expect(unregistered.url()).toMatch(/\/oauth\/consent\?/);
  expect(unregistered.status()).toBe(200);
  expect(await unregistered.text()).toContain("redirect address it didn");
});

test("the extension's endpoint runs tools on a browser snapshot", async () => {
  expect((await api.get("/api/mcp/extension")).status()).toBe(403);
  const manifest = await (await api.get("/api/mcp/extension", { headers: { "x-tailr-extension": "1" } })).json();
  expect(manifest.tools.length).toBeGreaterThanOrEqual(20);
  const res = await (await api.post("/api/mcp/extension", {
    headers: { "x-tailr-extension": "1" },
    data: { name: "save_answer", args: { question: "Q?", answer: "A" }, snapshot: { profile: { name: "Device Person" }, workspace: {} } },
  })).json();
  expect(res.result.isError).toBeFalsy();
  expect(res.writes.applicationAnswerDocs).toHaveLength(1);
});

test("notes and job search on the extension's endpoint", async () => {
  const post = async (name: string, args: Record<string, unknown>) => (await (await api.post("/api/mcp/extension", {
    headers: { "x-tailr-extension": "1" },
    data: { name, args, snapshot: { profile: { name: "Device Person" }, workspace: { settings: { skillsMd: "Python", groqApiKey: "secret" } } } },
  })).json());
  const appended = await post("update_notes", { note: "skillsMd", text: "Go: wrote a CLI." });
  expect(appended.result.isError).toBeFalsy();
  expect(appended.writes).toEqual({ notes: { skillsMd: "Python\n\nGo: wrote a CLI." } });
  const read = JSON.parse((await post("get_notes", {})).result.content[0].text);
  expect(read).toEqual({ skillsMd: "Python", personalContext: "" });

  const bad = await post("find_jobs", { boards: ["not a board!", "ftp://x"] });
  expect(bad.result.isError).toBe(true);
  expect(bad.result.content[0].text).toContain("look like a job board");
});

test("an AI app can read and change the writing prompts and skills, and nothing else in Settings", async () => {
  test.skip(!cloud, "needs cloud workspaces");
  const before = data(await call("get_prompts", { task: "resume" }));
  expect(before.tasks).toHaveLength(1);
  expect(before.tasks[0]).toMatchObject({ task: "resume", usingBuiltIn: true, customPrompt: "", skill: "" });
  expect(before.tasks[0].builtInInstructions.length).toBeGreaterThan(100);

  const saved = data(await call("update_prompt", { task: "resume", field: "skill", text: "Lead with the result. No 'leveraged'." }));
  expect(saved).toMatchObject({ ok: true, usingBuiltIn: true, hasSkill: true });
  await call("update_prompt", { task: "answer", field: "prompt", text: "Write like a person, in first person." });
  const all = data(await call("get_prompts"));
  expect(all.tasks.map((t: { task: string }) => t.task)).toEqual(["resume", "coverLetter", "answer", "bullet"]);
  expect(all.tasks.find((t: { task: string }) => t.task === "answer")).toMatchObject({ customPrompt: "Write like a person, in first person.", usingBuiltIn: false });

  // Saved to the account's settings, which the app and extension use.
  const settings = (await (await api.get("/api/database/workspace/me")).json()).workspace.settings;
  expect(settings.aiPrompts.resume).toEqual({ prompt: "", skill: "Lead with the result. No 'leveraged'." });

  // Empty text goes back to the built-in prompt; a task with nothing left is removed.
  await call("update_prompt", { task: "answer", field: "prompt", text: "" });
  expect((await (await api.get("/api/database/workspace/me")).json()).workspace.settings.aiPrompts.answer).toBeUndefined();

  // Other settings and unknown tasks are refused by the input schema.
  expect((await call("update_prompt", { task: "aiProvider", field: "prompt", text: "x" })).isError).toBe(true);
});

test("prompt changes from the browser workspace come back as writes", async () => {
  const res = await (await api.post("/api/mcp/extension", {
    headers: { "x-tailr-extension": "1" },
    data: { name: "update_prompt", args: { task: "coverLetter", field: "skill", text: "Short paragraphs." },
      snapshot: { profile: { name: "Device Person" }, workspace: { settings: { groqApiKey: "secret", aiPrompts: { resume: { prompt: "", skill: "Kept." } } } } } },
  })).json();
  expect(res.result.isError).toBeFalsy();
  expect(res.writes).toEqual({ notes: { aiPrompts: { resume: { prompt: "", skill: "Kept." }, coverLetter: { prompt: "", skill: "Short paragraphs." } } } });
});
