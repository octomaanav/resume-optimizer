import { test, expect, chromium, request, type APIRequestContext } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { createHash, randomBytes } from "node:crypto";

/*
 * The remote server as an AI app meets it: the MCP SDK's own OAuth client
 * discovers the server from the 401, registers, sends the user to sign in and
 * approve in a real browser, and then calls tools. Plus the attacks the flow
 * has to refuse. Runs against E2E_BASE_URL (default localhost:3000).
 */
const baseURL = process.env.E2E_BASE_URL || "http://localhost:3000";
const REDIRECT = "http://127.0.0.1:47823/callback";
const password = "AuditPassword123!";

let api: APIRequestContext;
let email = "";
let cloud = false;

class MemoryProvider implements OAuthClientProvider {
  info?: OAuthClientInformationMixed;
  saved?: OAuthTokens;
  verifier = "";
  authUrl?: URL;
  get redirectUrl() { return REDIRECT; }
  get clientMetadata() {
    return { client_name: "SDK Test App", redirect_uris: [REDIRECT], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" };
  }
  clientInformation() { return this.info; }
  saveClientInformation(info: OAuthClientInformationMixed) { this.info = info; }
  tokens() { return this.saved; }
  saveTokens(tokens: OAuthTokens) { this.saved = tokens; }
  redirectToAuthorization(url: URL) { this.authUrl = url; }
  saveCodeVerifier(v: string) { this.verifier = v; }
  codeVerifier() { return this.verifier; }
}

async function rpc(bearer: string, method: string, params: Record<string, unknown> = {}) {
  const res = await api.post("/api/mcp", {
    headers: { authorization: `Bearer ${bearer}`, accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id: 1, method, params },
  });
  return { status: res.status(), body: res.status() === 200 ? await res.json() : await res.text() };
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  api = await request.newContext({ baseURL });
  email = `mcp-oauth-${Date.now()}@example.com`;
  expect((await api.post("/api/auth/register", { data: { email, password, name: "Oauth Tester" } })).status()).toBe(201);
  const { csrfToken } = await (await api.get("/api/auth/csrf")).json();
  await api.post("/api/auth/callback/credentials", { form: { csrfToken, email, password }, headers: { "X-Auth-Return-Redirect": "1" } });
  cloud = (await (await api.get("/api/mcp/tokens")).json()).cloudWorkspaces;
});

test.afterAll(async () => { await api?.dispose(); });

test("the SDK's OAuth client connects: discovery, registration, sign-in, consent, tools", async () => {
  test.setTimeout(120_000);
  const provider = new MemoryProvider();
  const url = new URL(`${baseURL}/api/mcp`);
  const first = new StreamableHTTPClientTransport(url, { authProvider: provider });
  const client = new Client({ name: "sdk-test", version: "1" });
  await expect(client.connect(first)).rejects.toBeInstanceOf(UnauthorizedError);
  expect(provider.info?.client_id).toMatch(/^tlr_client_/);
  expect(provider.authUrl?.pathname).toBe("/oauth/authorize");
  expect(provider.authUrl?.searchParams.get("code_challenge_method")).toBe("S256");

  // The user isn't signed in in this browser: login first, then back to consent.
  const browser = await chromium.launch({ channel: "chromium", headless: true });
  const page = await browser.newPage();
  let code = "";
  await page.route("http://127.0.0.1:47823/**", (route) => {
    code = new URL(route.request().url()).searchParams.get("code") || "";
    return route.fulfill({ contentType: "text/html", body: "<p>done</p>" });
  });
  await page.goto(provider.authUrl!.toString());
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).first().fill(password);
  await page.getByRole("button", { name: /^(sign in|log in)$/i }).click();
  await expect(page.getByRole("heading", { name: /Connect SDK Test App to TailR/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(email)).toBeVisible();
  await page.getByRole("button", { name: "Allow" }).click();
  await expect.poll(() => code, { timeout: 15_000 }).not.toBe("");
  await browser.close();

  await first.finishAuth(code);
  expect(provider.saved?.access_token).toMatch(/^tlr_oat_/);
  const connected = new Client({ name: "sdk-test", version: "1" });
  await connected.connect(new StreamableHTTPClientTransport(url, { authProvider: provider }));
  expect(connected.getInstructions()).toContain("never invent");
  const names = (await connected.listTools()).tools.map((t) => t.name);
  expect(names).toEqual(expect.arrayContaining(["get_profile", "extract_keywords", "save_answer", "tailor_resume"]));

  const keywords = await connected.callTool({ name: "extract_keywords", arguments: { jd: "We use Python, PostgreSQL and Kubernetes." } });
  expect(JSON.stringify(keywords)).toContain("PostgreSQL");
  const profile = await connected.callTool({ name: "get_profile", arguments: {} }) as { isError?: boolean; content: { text: string }[] };
  if (cloud) expect(profile.isError).toBeFalsy();
  else {
    // The hosted app keeps data in the browser: the remote server says so instead of failing.
    expect(profile.isError).toBe(true);
    expect(profile.content[0].text).toMatch(/browser|local TailR bridge/i);
  }
  await connected.close();
});

test("attacks on the OAuth flow are refused", async () => {
  const reg = (body: unknown) => api.post("/api/oauth/register", { data: body });
  for (const uri of ["javascript:alert(1)", "data:text/html,x", "http://evil.example/cb", "https://u:p@evil.example/cb", "https://evil.example/cb#frag", "file:///etc/passwd"]) {
    expect((await reg({ redirect_uris: [uri] })).status(), uri).toBe(400);
  }
  expect((await reg({ redirect_uris: [REDIRECT], token_endpoint_auth_method: "client_secret_basic" })).status()).toBe(400);
  const a = await (await reg({ client_name: "<img src=x onerror=alert(1)>", redirect_uris: [REDIRECT] })).json();
  const b = await (await reg({ client_name: "Other", redirect_uris: ["http://127.0.0.1:47823/other"] })).json();
  expect(b.client_id, "registration was rate-limited; restart the server").toBeTruthy();

  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const q = (over: Record<string, string> = {}) => new URLSearchParams({ response_type: "code", client_id: a.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "s1", ...over });
  const consentOf = async (params: URLSearchParams) => {
    const html = await (await api.get(`/oauth/authorize?${params}`)).text();
    return { html, consent: /name\\?"(?::\\?"|=")consent\\?",?\\?"?(?:value\\?":\\?"| value=")([A-Za-z0-9_.-]+)/.exec(html)?.[1] ?? "" };
  };

  // The app's name is shown as text, never as markup.
  const { html, consent } = await consentOf(q());
  expect(html).not.toContain("<img src=x onerror");
  // Plain PKCE, no PKCE, a wrong resource, or an unknown scope go back to the app as errors.
  for (const [over, err] of [[{ code_challenge_method: "plain" }, "invalid_request"], [{ code_challenge: "" }, "invalid_request"], [{ resource: "https://evil.example/api/mcp" }, "invalid_target"], [{ scope: "admin" }, "invalid_scope"], [{ response_type: "token" }, "unsupported_response_type"]] as const) {
    const res = await api.get(`/oauth/authorize?${q(over)}`, { maxRedirects: 0 });
    // A real HTTP redirect, as OAuth clients expect (not a page that redirects in the browser).
    expect(res.status(), JSON.stringify(over)).toBe(302);
    const loc = new URL(res.headers().location);
    expect(loc.origin + loc.pathname).toBe(REDIRECT);
    expect(loc.searchParams.get("error")).toBe(err);
    expect(loc.searchParams.get("state")).toBe("s1");
    expect(loc.searchParams.get("iss")).toBe(baseURL);
  }
  // An unregistered redirect or unknown app is explained on TailR's page, never followed.
  for (const over of [{ redirect_uri: "https://evil.example/cb" }, { client_id: "tlr_client_nope" }] as Record<string, string>[]) {
    const res = await api.get(`/oauth/authorize?${q(over)}`, { maxRedirects: 0 });
    expect(res.status()).toBe(302);
    expect(new URL(res.headers().location).origin + new URL(res.headers().location).pathname).toBe(`${baseURL}/oauth/consent`);
    const shown = await api.get(res.headers().location, { maxRedirects: 0 });
    expect(shown.status()).toBe(200);
    expect(await shown.text()).toMatch(/Can.t connect this app/);
  }
  // Signed out: to the login page, which comes back to /oauth/authorize.
  const anon = await request.newContext({ baseURL });
  const toLogin = await anon.get(`/oauth/authorize?${q()}`, { maxRedirects: 0 });
  expect(toLogin.status()).toBe(302);
  const login = new URL(toLogin.headers().location);
  expect(login.pathname).toBe("/login");
  expect(login.searchParams.get("next")).toBe(`/oauth/authorize?${q()}`);
  // The consent page itself never redirects a signed-out user; it offers a sign-in link.
  expect(await (await anon.get(`/oauth/consent?${q()}`, { maxRedirects: 0 })).text()).toMatch(/Sign in to connect this app/);
  await anon.dispose();

  // Approvals: only from TailR's page, unchanged, and not without an Origin.
  const post = (headers: Record<string, string>, form: Record<string, string>) => api.post("/api/oauth/authorize", { headers, form, maxRedirects: 0 });
  expect((await post({ origin: "https://evil.example" }, { consent, decision: "allow" })).status()).toBe(403);
  expect((await post({}, { consent, decision: "allow" })).status()).toBe(403);
  expect((await post({ origin: "null" }, { consent, decision: "allow" })).status()).toBe(403);
  // Another user's session can't use this user's approval.
  const other = await request.newContext({ baseURL });
  const otherEmail = `mcp-oauth-other-${Date.now()}@example.com`;
  await other.post("/api/auth/register", { data: { email: otherEmail, password } });
  const { csrfToken } = await (await other.get("/api/auth/csrf")).json();
  await other.post("/api/auth/callback/credentials", { form: { csrfToken, email: otherEmail, password }, headers: { "X-Auth-Return-Redirect": "1" } });
  expect((await other.post("/api/oauth/authorize", { headers: { origin: baseURL }, form: { consent, decision: "allow" }, maxRedirects: 0 })).status()).toBe(400);

  const approved = await post({ origin: baseURL }, { consent, decision: "allow" });
  expect(approved.status()).toBe(303);
  const loc = new URL(approved.headers().location);
  expect(loc.searchParams.get("iss")).toBe(baseURL);
  const code = loc.searchParams.get("code")!;

  const token = (form: Record<string, string>) => api.post("/api/oauth/token", { form });
  // A code is bound to its app and redirect, and burns on any failed attempt.
  expect((await token({ grant_type: "authorization_code", code, client_id: b.client_id, redirect_uri: REDIRECT, code_verifier: verifier })).status()).toBe(400);
  expect((await token({ grant_type: "authorization_code", code, client_id: a.client_id, redirect_uri: REDIRECT, code_verifier: verifier })).status()).toBe(400);

  const code2 = new URL((await post({ origin: baseURL }, { consent: (await consentOf(q())).consent, decision: "allow" })).headers().location).searchParams.get("code")!;
  expect((await token({ grant_type: "authorization_code", code: code2, client_id: a.client_id, redirect_uri: "http://127.0.0.1:47823/other", code_verifier: verifier })).status()).toBe(400);
  const code3 = new URL((await post({ origin: baseURL }, { consent: (await consentOf(q({ scope: "read" }))).consent, decision: "allow" })).headers().location).searchParams.get("code")!;
  const pair = await (await token({ grant_type: "authorization_code", code: code3, client_id: a.client_id, redirect_uri: REDIRECT, code_verifier: verifier })).json();
  expect(pair.scope).toBe("read");

  // Scope is enforced: a read-only token can't call a write tool, even by name.
  const listed = (await rpc(pair.access_token, "tools/list")).body.result.tools.map((t: { name: string }) => t.name);
  expect(listed).not.toContain("save_answer");
  const write = await rpc(pair.access_token, "tools/call", { name: "save_answer", arguments: { question: "Q", answer: "A" } });
  expect(JSON.stringify(write.body)).toMatch(/not found|permission|isError/i);

  // Refresh can't widen scopes; a refresh token isn't a bearer; an access token isn't a refresh token.
  const widened = await token({ grant_type: "refresh_token", refresh_token: pair.refresh_token, client_id: a.client_id, scope: "read write" });
  const next = await widened.json();
  expect(next.scope).toBe("read");
  expect((await rpc(next.refresh_token, "tools/list")).status).toBe(401);
  expect((await token({ grant_type: "refresh_token", refresh_token: next.access_token, client_id: a.client_id })).status()).toBe(400);
  expect((await token({ grant_type: "refresh_token", refresh_token: next.refresh_token, client_id: b.client_id })).status()).toBe(400);

  // Revocation (RFC 7009) works and always answers 200.
  expect((await api.post("/api/oauth/revoke", { form: { token: next.access_token } })).status()).toBe(200);
  expect((await rpc(next.access_token, "tools/list")).status).toBe(401);
  expect((await api.post("/api/oauth/revoke", { form: { token: "tlr_oat_made_up" } })).status()).toBe(200);

  // Bearer only: no token in the query, no cookie session.
  expect((await api.post(`/api/mcp?access_token=${next.refresh_token}`, { data: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).status()).toBe(401);
  expect((await api.post("/api/mcp", { headers: { accept: "application/json, text/event-stream" }, data: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).status()).toBe(401);
  await other.dispose();
});

test("personal tokens: same-site only, scoped, revocable, and per user", async () => {
  expect((await api.post("/api/mcp/tokens", { headers: { origin: "https://evil.example" }, data: { name: "x", scopes: ["read"] } })).status()).toBe(403);
  expect((await api.post("/api/mcp/tokens", { headers: { origin: baseURL }, data: { name: "x", scopes: ["admin"] } })).status()).toBe(400);
  const made = await (await api.post("/api/mcp/tokens", { headers: { origin: baseURL }, data: { name: "read only", scopes: ["read"] } })).json();
  expect(made.token).toMatch(/^tlr_pat_/);
  expect((await rpc(made.token, "tools/list")).status).toBe(200);

  // Another user can't see or revoke it.
  const other = await request.newContext({ baseURL });
  const otherEmail = `mcp-pat-other-${Date.now()}@example.com`;
  await other.post("/api/auth/register", { data: { email: otherEmail, password } });
  const { csrfToken } = await (await other.get("/api/auth/csrf")).json();
  await other.post("/api/auth/callback/credentials", { form: { csrfToken, email: otherEmail, password }, headers: { "X-Auth-Return-Redirect": "1" } });
  expect((await (await other.get("/api/mcp/tokens")).json()).personal).toHaveLength(0);
  expect((await other.delete(`/api/mcp/tokens/${made.id}`, { headers: { origin: baseURL } })).status()).toBe(404);
  await other.dispose();

  const listed = await (await api.get("/api/mcp/tokens")).json();
  expect(JSON.stringify(listed)).not.toContain(made.token);
  expect((await api.delete(`/api/mcp/tokens/${made.id}`, { headers: { origin: "https://evil.example" } })).status()).toBe(403);
  expect((await api.delete(`/api/mcp/tokens/${made.id}`, { headers: { origin: baseURL } })).status()).toBe(200);
  expect((await rpc(made.token, "tools/list")).status).toBe(401);
});

test("discovery, CORS and headers", async () => {
  const pr = await (await api.get("/.well-known/oauth-protected-resource/api/mcp")).json();
  expect(pr.resource).toBe(`${baseURL}/api/mcp`);
  const as = await (await api.get("/.well-known/oauth-authorization-server")).json();
  expect(as.code_challenge_methods_supported).toEqual(["S256"]);
  expect(as.issuer).toBe(baseURL);
  const pre = await api.fetch("/api/mcp", { method: "OPTIONS", headers: { origin: "https://claude.ai", "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type" } });
  expect(pre.status()).toBe(204);
  expect(pre.headers()["access-control-allow-origin"]).toBe("*");
  expect(pre.headers()["access-control-allow-credentials"]).toBeUndefined();
  // The cookie-authenticated extension endpoint has no CORS for other sites.
  const ext = await api.fetch("/api/mcp/extension", { method: "OPTIONS", headers: { origin: "https://evil.example", "access-control-request-method": "POST", "access-control-request-headers": "x-tailr-extension" } });
  expect(ext.headers()["access-control-allow-origin"]).toBeUndefined();
  // The consent page can't be framed (clickjacking).
  const consentPage = await api.get("/oauth/consent?client_id=x", { maxRedirects: 0 });
  expect(consentPage.headers()["x-frame-options"]).toBe("DENY");
  expect((await api.get("/api/mcp")).status()).toBe(405);
});
