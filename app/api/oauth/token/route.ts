import { OAUTH_TOKEN_RATE_LIMIT } from "@/app/lib/constants";
import { exchangeCode, oauthError, PUBLIC_CORS, refreshTokens } from "@/app/lib/mcp/oauth";
import { clientIp, rateLimit } from "@/app/lib/rate-limit";

export const runtime = "nodejs";

/** Form-encoded per the spec; JSON is accepted too because some clients send it. */
async function readParams(req: Request): Promise<URLSearchParams> {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    return new URLSearchParams(Object.entries(body).filter(([, v]) => typeof v === "string") as [string, string][]);
  }
  return new URLSearchParams(await req.text().catch(() => ""));
}

/** OAuth token endpoint: authorization_code (PKCE S256) and refresh_token (rotating). */
export async function POST(req: Request) {
  const wait = rateLimit(`oauth-token:${clientIp(req)}`, OAUTH_TOKEN_RATE_LIMIT);
  if (wait) return oauthError("too_many_requests", `Try again in ${wait}s.`, 429);
  const p = await readParams(req);
  const clientId = p.get("client_id") ?? "";
  if (!clientId) return oauthError("invalid_client", "client_id is required.", 401);

  const grant = p.get("grant_type");
  const result =
    grant === "authorization_code"
      ? await exchangeCode({ code: p.get("code") ?? "", clientId, redirectUri: p.get("redirect_uri") ?? "", codeVerifier: p.get("code_verifier") ?? "" })
      : grant === "refresh_token"
        ? await refreshTokens({ refreshToken: p.get("refresh_token") ?? "", clientId, scope: p.get("scope") })
        : ({ error: "unsupported_grant_type", description: "Use authorization_code or refresh_token." } as const);

  if (!("tokens" in result) || !result.tokens) return oauthError(result.error ?? "invalid_request", result.description ?? "");
  return Response.json(result.tokens, { headers: { ...PUBLIC_CORS, "Cache-Control": "no-store", Pragma: "no-cache" } });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: PUBLIC_CORS });
}
