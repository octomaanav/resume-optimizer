import { auth } from "@/auth";
import { createAuthorizationCode, findClient, publicOrigin, redirectWith, verifyConsent } from "@/app/lib/mcp/oauth";

export const runtime = "nodejs";

const page = (message: string, status: number) =>
  new Response(`<!doctype html><meta charset="utf-8"><title>TailR</title><p style="font:16px system-ui;margin:3rem auto;max-width:28rem">${message}</p>`, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });

const goTo = (location: string) => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

/** The consent form's answer (app/oauth/authorize/page.tsx). */
export async function POST(req: Request) {
  const origin = publicOrigin(req);
  // A form on another site can't approve on the user's behalf.
  if (req.headers.get("origin") !== origin) return page("This approval didn't come from TailR's own page. Start connecting the app again.", 403);
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return page("Your session ended. Start connecting the app again.", 401);

  const form = await req.formData().catch(() => null);
  const request = verifyConsent(String(form?.get("consent") ?? ""), userId);
  if (!request) return page("This approval expired or was changed. Start connecting the app again.", 400);
  // The app may have been removed since the page was shown.
  if (!(await findClient(request.clientId))) return page("This app is no longer registered. Start connecting it again.", 400);

  if (form?.get("decision") !== "allow") {
    return goTo(redirectWith(request.redirectUri, { error: "access_denied", error_description: "The user declined.", state: request.state, iss: origin }));
  }
  const code = await createAuthorizationCode(userId, request);
  return goTo(redirectWith(request.redirectUri, { code, state: request.state, iss: origin }));
}
