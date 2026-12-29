import { protectedResourceMetadata, PUBLIC_CORS, publicOrigin } from "@/app/lib/mcp/oauth";

export const dynamic = "force-dynamic";

/** RFC 9728 metadata for /api/mcp, served at /.well-known/oauth-protected-resource (next.config.ts rewrite). */
export function GET(req: Request) {
  return Response.json(protectedResourceMetadata(publicOrigin(req)), { headers: { ...PUBLIC_CORS, "Cache-Control": "public, max-age=3600" } });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: PUBLIC_CORS });
}
