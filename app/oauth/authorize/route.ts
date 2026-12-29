import { auth } from "@/auth";
import { parseAuthorizeRequest, publicOrigin, redirectWith } from "@/app/lib/mcp/oauth";

export const runtime = "nodejs";

const goTo = (location: string) => new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });

/**
 * OAuth 2.1 authorization endpoint. It answers with plain HTTP redirects, as
 * MCP clients expect: a bad request goes back to the app with an error, a
 * signed-out user goes to /login (returning here), and a good request goes to
 * the consent page (app/oauth/consent/page.tsx). A request whose app or
 * redirect address can't be trusted is never sent anywhere but that page,
 * which says why.
 */
export async function GET(req: Request) {
  const origin = publicOrigin(req);
  const params = new URL(req.url).searchParams;
  const parsed = await parseAuthorizeRequest(params, origin);
  if (!parsed.ok && !parsed.fatal) {
    return goTo(redirectWith(parsed.redirectUri!, { error: parsed.error, error_description: parsed.description, state: parsed.state ?? "", iss: origin }));
  }
  if (parsed.ok) {
    const session = await auth();
    if (!session?.user?.id) return goTo(`${origin}/login?next=${encodeURIComponent(`/oauth/authorize?${params.toString()}`)}`);
  }
  return goTo(`${origin}/oauth/consent?${params.toString()}`);
}
