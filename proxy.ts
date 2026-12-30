import { NextResponse } from "next/server";

import { auth } from "@/auth";
import { safeNextPath } from "@/app/lib/safe-redirect";

function isPublicPath(pathname: string) {
  if (pathname === "/") return true;
  if (pathname.startsWith("/login")) return true;
  if (pathname.startsWith("/signup")) return true;
  if (pathname === "/privacy") return true;
  // The local MCP bridge as one file, fetched with curl (no session).
  if (pathname === "/tailr-mcp.mjs") return true;
  if (pathname.startsWith("/api/")) return true;
  // OAuth discovery, and the consent page (it sends signed-out users to /login itself, keeping the request).
  if (pathname.startsWith("/.well-known/")) return true;
  if (pathname.startsWith("/oauth/")) return true;
  if (pathname.startsWith("/_next/")) return true;
  return false;
}

export default auth((request) => {
  const { pathname } = request.nextUrl;

  if (!isPublicPath(pathname) && !request.auth) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }

  // Already signed in: the sign-in pages would only offer to sign in again.
  if ((pathname === "/login" || pathname === "/signup") && request.auth) {
    return NextResponse.redirect(new URL(safeNextPath(request.nextUrl.searchParams.get("next")), request.nextUrl.origin));
  }

  return NextResponse.next();
});

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
