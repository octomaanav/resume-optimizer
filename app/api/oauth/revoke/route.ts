import { OAUTH_TOKEN_RATE_LIMIT } from "@/app/lib/constants";
import { oauthError, PUBLIC_CORS, revokeOAuthToken } from "@/app/lib/mcp/oauth";
import { clientIp, rateLimit } from "@/app/lib/rate-limit";

export const runtime = "nodejs";

/** RFC 7009 token revocation. Always 200, so it can't be used to probe which tokens exist. */
export async function POST(req: Request) {
  const wait = rateLimit(`oauth-token:${clientIp(req)}`, OAUTH_TOKEN_RATE_LIMIT);
  if (wait) return oauthError("too_many_requests", `Try again in ${wait}s.`, 429);
  const params = new URLSearchParams(await req.text().catch(() => ""));
  const token = params.get("token");
  if (token) await revokeOAuthToken(token);
  return new Response(null, { status: 200, headers: PUBLIC_CORS });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: PUBLIC_CORS });
}
