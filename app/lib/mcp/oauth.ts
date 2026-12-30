/**
 * OAuth 2.1 authorization server for MCP clients (claude.ai, ChatGPT, Claude
 * Code, Cursor, …), as the MCP authorization spec asks:
 *
 *  - metadata:      /.well-known/oauth-authorization-server (RFC 8414) and
 *                   /.well-known/oauth-protected-resource (RFC 9728)
 *  - registration:  POST /api/oauth/register (RFC 7591, public clients only)
 *  - authorize:     /oauth/authorize (HTTP redirects), then the consent page /oauth/consent
 *  - token:         POST /api/oauth/token (authorization_code with PKCE S256,
 *                   refresh_token with rotation)
 *  - revoke:        POST /api/oauth/revoke (RFC 7009)
 *
 * Auth.js still signs the user in; this only decides which app may act for
 * them. Issued tokens live in api_tokens (app/lib/mcp/tokens.ts).
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, isNull, lt } from "drizzle-orm";

import { db } from "@/app/lib/db";
import { apiTokens, oauthClients, oauthCodes } from "@/app/lib/db/schema";
import { OAUTH_ACCESS_TOKEN_TTL_MS, OAUTH_CODE_TTL_MS, OAUTH_REFRESH_TOKEN_TTL_MS } from "@/app/lib/constants";
import { findLiveToken, hashToken, issueToken, MCP_SCOPES, parseScopes, type McpScope } from "./tokens";

/* ── Addresses ─────────────────────────────────────────────────────────────── */

/** This deployment's public origin: AUTH_URL when set (Render), else the request's. */
export function publicOrigin(req: Request): string {
  return originFromHeaders(req.headers, new URL(req.url));
}

/** The same, from a server component's headers(). */
export function originFromHeaders(headers: Headers, url?: URL): string {
  const configured = process.env.AUTH_URL?.trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      /* fall through */
    }
  }
  const host = headers.get("x-forwarded-host") ?? headers.get("host") ?? url?.host ?? "localhost:3000";
  const proto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ?? url?.protocol.replace(":", "") ?? "http";
  return `${proto}://${host}`;
}

export const mcpResourceUrl = (origin: string) => `${origin}/api/mcp`;

export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    revocation_endpoint: `${origin}/api/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [...MCP_SCOPES],
    service_documentation: `${origin}/settings#mcp`,
  };
}

export function protectedResourceMetadata(origin: string) {
  return {
    resource: mcpResourceUrl(origin),
    authorization_servers: [origin],
    scopes_supported: [...MCP_SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: "TailR",
    resource_documentation: `${origin}/settings#mcp`,
  };
}

/** Headers for endpoints other sites' apps call from a browser (no cookies are involved). */
export const PUBLIC_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, WWW-Authenticate",
  "Access-Control-Max-Age": "86400",
};

export const oauthError = (error: string, description: string, status = 400) =>
  Response.json({ error, error_description: description }, { status, headers: { ...PUBLIC_CORS, "Cache-Control": "no-store" } });

/* ── Clients ───────────────────────────────────────────────────────────────── */

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const UNSAFE_SCHEMES = new Set(["javascript:", "data:", "file:", "vbscript:", "blob:", "about:", "filesystem:", "ws:", "wss:"]);

/**
 * A redirect URI an app may register: https anywhere, http only to this
 * computer (desktop apps listen on a loopback port), or an app's own scheme
 * such as cursor://. Never one that runs code in the browser.
 */
export function redirectUriProblem(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return `"${raw}" isn't a URL.`;
  }
  if (url.hash) return "Redirect URIs can't have a fragment.";
  if (UNSAFE_SCHEMES.has(url.protocol)) return `${url.protocol} redirect URIs aren't allowed.`;
  if (url.protocol === "http:" && !LOOPBACK.has(url.hostname)) return "http:// redirect URIs must point at localhost; use https://.";
  if (url.username || url.password) return "Redirect URIs can't carry credentials.";
  return null;
}

/** Exact match, except a loopback http URI may use any port (RFC 8252 §7.3). */
function redirectMatches(registered: string, given: string) {
  if (registered === given) return true;
  try {
    const a = new URL(registered);
    const b = new URL(given);
    return a.protocol === "http:" && b.protocol === "http:" && LOOPBACK.has(a.hostname) && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
  } catch {
    return false;
  }
}

export async function registerClient(input: { clientName: string; redirectUris: string[] }) {
  const clientId = `tlr_client_${randomBytes(18).toString("base64url")}`;
  const [row] = await db
    .insert(oauthClients)
    .values({ clientId, clientName: input.clientName.slice(0, 100), redirectUris: input.redirectUris })
    .returning();
  return row;
}

export const findClient = (clientId: string) => db.query.oauthClients.findFirst({ where: eq(oauthClients.clientId, clientId) });

/* ── Authorization requests ────────────────────────────────────────────────── */

export type AuthorizeRequest = {
  clientId: string;
  clientName: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scopes: McpScope[];
};

/**
 * Validates an authorization request. `fatal` errors (unknown app, redirect
 * URI not registered) are shown on the page: redirecting would hand the user
 * to an address nobody vouched for. Other errors go back to the app.
 */
export async function parseAuthorizeRequest(params: URLSearchParams, origin: string):
  Promise<{ ok: true; request: AuthorizeRequest } | { ok: false; fatal: boolean; error: string; description: string; redirectUri?: string; state?: string }> {
  const clientId = params.get("client_id") ?? "";
  const redirectUri = params.get("redirect_uri") ?? "";
  const state = params.get("state") ?? "";
  const client = clientId ? await findClient(clientId) : undefined;
  if (!client) return { ok: false, fatal: true, error: "invalid_client", description: "This app isn't registered with TailR. Remove the connection in the app and add it again." };
  const registered = client.redirectUris.find((uri) => redirectMatches(uri, redirectUri));
  if (!redirectUri || !registered) return { ok: false, fatal: true, error: "invalid_request", description: "The app sent a redirect address it didn't register." };
  const back = (error: string, description: string) => ({ ok: false as const, fatal: false, error, description, redirectUri, state });
  if (params.get("response_type") !== "code") return back("unsupported_response_type", "Only response_type=code is supported.");
  const codeChallenge = params.get("code_challenge") ?? "";
  if (params.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)) return back("invalid_request", "PKCE with code_challenge_method=S256 is required.");
  const resource = params.get("resource");
  if (resource && resource.replace(/\/$/, "") !== mcpResourceUrl(origin) && resource.replace(/\/$/, "") !== origin) return back("invalid_target", "This server only issues tokens for its own MCP endpoint.");
  // No scope asked for means everything the app might need; the user still sees and approves the list.
  const scopes = params.has("scope") ? parseScopes(params.get("scope")) : [...MCP_SCOPES];
  if (!scopes.length) return back("invalid_scope", `Ask for one or more of: ${MCP_SCOPES.join(", ")}.`);
  return { ok: true, request: { clientId, clientName: client.clientName || "An app", redirectUri, state, codeChallenge, scopes } };
}

export function redirectWith(redirectUri: string, params: Record<string, string>) {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
  return url.toString();
}

/* ── Consent form ──────────────────────────────────────────────────────────── */

/**
 * The consent form carries the request it approves, signed with AUTH_SECRET
 * and bound to the signed-in user, so a page elsewhere can't forge an
 * approval or change what was approved. It expires with the code lifetime.
 */
function consentKey() {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set.");
  return createHmac("sha256", secret).update("tailr-oauth-consent").digest();
}

export function signConsent(userId: string, request: AuthorizeRequest) {
  const body = Buffer.from(JSON.stringify({ u: userId, r: request, t: Date.now() })).toString("base64url");
  const mac = createHmac("sha256", consentKey()).update(body).digest("base64url");
  return `${body}.${mac}`;
}

export function verifyConsent(token: string, userId: string): AuthorizeRequest | null {
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const expected = createHmac("sha256", consentKey()).update(body).digest();
  const given = Buffer.from(mac, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString()) as { u: string; r: AuthorizeRequest; t: number };
    if (parsed.u !== userId || Date.now() - parsed.t > OAUTH_CODE_TTL_MS) return null;
    return parsed.r;
  } catch {
    return null;
  }
}

/* ── Codes and tokens ──────────────────────────────────────────────────────── */

export async function createAuthorizationCode(userId: string, request: AuthorizeRequest) {
  const code = randomBytes(32).toString("base64url");
  // Codes that were never exchanged would otherwise stay forever.
  await db.delete(oauthCodes).where(lt(oauthCodes.expiresAt, new Date()));
  await db.insert(oauthCodes).values({
    codeHash: hashToken(code),
    clientId: request.clientId,
    userId,
    redirectUri: request.redirectUri,
    codeChallenge: request.codeChallenge,
    scopes: request.scopes.join(" "),
    expiresAt: new Date(Date.now() + OAUTH_CODE_TTL_MS),
  });
  return code;
}

async function issuePair(userId: string, clientId: string, clientName: string, scopes: McpScope[]) {
  const name = clientName || "Connected app";
  const access = await issueToken({ userId, kind: "oauth_access", scopes, name, clientId, ttlMs: OAUTH_ACCESS_TOKEN_TTL_MS });
  const refresh = await issueToken({ userId, kind: "oauth_refresh", scopes, name, clientId, ttlMs: OAUTH_REFRESH_TOKEN_TTL_MS });
  return {
    access_token: access.token,
    token_type: "Bearer",
    expires_in: Math.floor(OAUTH_ACCESS_TOKEN_TTL_MS / 1000),
    refresh_token: refresh.token,
    scope: scopes.join(" "),
  };
}

const s256 = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

export async function exchangeCode(p: { code: string; clientId: string; redirectUri: string; codeVerifier: string }) {
  // Delete-and-return makes the code single-use even under concurrent requests.
  const [row] = await db.delete(oauthCodes).where(eq(oauthCodes.codeHash, hashToken(p.code))).returning();
  if (!row || row.expiresAt.getTime() < Date.now()) return { error: "invalid_grant", description: "The authorization code is invalid or expired." } as const;
  if (row.clientId !== p.clientId) return { error: "invalid_grant", description: "The code was issued to a different app." } as const;
  if (row.redirectUri !== p.redirectUri) return { error: "invalid_grant", description: "redirect_uri doesn't match the authorization request." } as const;
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(p.codeVerifier) || s256(p.codeVerifier) !== row.codeChallenge) return { error: "invalid_grant", description: "PKCE verification failed." } as const;
  const client = await findClient(row.clientId);
  return { tokens: await issuePair(row.userId, row.clientId, client?.clientName ?? "", parseScopes(row.scopes)) } as const;
}

export async function refreshTokens(p: { refreshToken: string; clientId: string; scope: string | null }) {
  const row = await findLiveToken(p.refreshToken, ["oauth_refresh"]);
  if (!row || row.clientId !== p.clientId) return { error: "invalid_grant", description: "The refresh token is invalid, expired or revoked." } as const;
  // Rotation: the old refresh token stops working. Only one request can claim it.
  const [claimed] = await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.id, row.id), isNull(apiTokens.revokedAt)))
    .returning();
  if (!claimed) return { error: "invalid_grant", description: "The refresh token was already used." } as const;
  const granted = parseScopes(row.scopes);
  // A refresh may narrow the scopes, never widen them.
  const scopes = p.scope ? parseScopes(p.scope).filter((s) => granted.includes(s)) : granted;
  if (!scopes.length) return { error: "invalid_scope", description: "None of the requested scopes were granted." } as const;
  const client = await findClient(row.clientId!);
  return { tokens: await issuePair(row.userId, row.clientId!, client?.clientName ?? row.name, scopes) } as const;
}

/** RFC 7009: revoke an access or refresh token. Unknown tokens are not an error. */
export async function revokeOAuthToken(token: string) {
  const row = await findLiveToken(token, ["oauth_access", "oauth_refresh"]);
  if (row) await db.update(apiTokens).set({ revokedAt: new Date() }).where(eq(apiTokens.id, row.id));
}
