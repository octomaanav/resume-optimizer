import { z } from "zod";

import { OAUTH_REGISTER_RATE_LIMIT } from "@/app/lib/constants";
import { oauthError, PUBLIC_CORS, redirectUriProblem, registerClient } from "@/app/lib/mcp/oauth";
import { clientIp, rateLimit } from "@/app/lib/rate-limit";

export const runtime = "nodejs";

const RegistrationSchema = z.object({
  redirect_uris: z.array(z.string().max(2_000)).min(1).max(10),
  client_name: z.string().max(200).optional().default(""),
  token_endpoint_auth_method: z.string().optional(),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
});

/** RFC 7591 dynamic client registration. Public clients only: they prove themselves with PKCE. */
export async function POST(req: Request) {
  const wait = rateLimit(`oauth-register:${clientIp(req)}`, OAUTH_REGISTER_RATE_LIMIT);
  if (wait) return oauthError("too_many_requests", `Try again in ${wait}s.`, 429);
  const parsed = RegistrationSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return oauthError("invalid_client_metadata", "Send JSON with redirect_uris (and optionally client_name).");
  const { redirect_uris, client_name, token_endpoint_auth_method, grant_types, response_types } = parsed.data;
  if (token_endpoint_auth_method && token_endpoint_auth_method !== "none") {
    return oauthError("invalid_client_metadata", 'Only public clients are supported (token_endpoint_auth_method "none", with PKCE).');
  }
  if (grant_types?.some((g) => g !== "authorization_code" && g !== "refresh_token")) return oauthError("invalid_client_metadata", "Only authorization_code and refresh_token grants are supported.");
  if (response_types?.some((r) => r !== "code")) return oauthError("invalid_client_metadata", 'Only response type "code" is supported.');
  for (const uri of redirect_uris) {
    const problem = redirectUriProblem(uri);
    if (problem) return oauthError("invalid_redirect_uri", problem);
  }
  const client = await registerClient({ clientName: client_name.trim(), redirectUris: redirect_uris });
  return Response.json(
    {
      client_id: client.clientId,
      client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
      client_name: client.clientName,
      redirect_uris: client.redirectUris,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
    { status: 201, headers: { ...PUBLIC_CORS, "Cache-Control": "no-store" } },
  );
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: PUBLIC_CORS });
}
