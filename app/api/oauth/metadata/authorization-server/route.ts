import { authorizationServerMetadata, PUBLIC_CORS, publicOrigin } from "@/app/lib/mcp/oauth";

export const dynamic = "force-dynamic";

/** RFC 8414 metadata, served at /.well-known/oauth-authorization-server (next.config.ts rewrite). */
export function GET(req: Request) {
  return Response.json(authorizationServerMetadata(publicOrigin(req)), { headers: { ...PUBLIC_CORS, "Cache-Control": "public, max-age=3600" } });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: PUBLIC_CORS });
}
