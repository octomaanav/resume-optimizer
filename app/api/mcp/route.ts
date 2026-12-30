/**
 * The remote MCP server (Streamable HTTP, stateless: one server per request).
 * Clients authenticate with a bearer token: a personal token from Settings or
 * one issued through OAuth (app/lib/mcp/oauth.ts). Tools: app/lib/mcp/tools.ts.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";

import { MCP_RATE_LIMIT } from "@/app/lib/constants";
import { remoteSource } from "@/app/lib/mcp/data-source";
import { PUBLIC_CORS, publicOrigin } from "@/app/lib/mcp/oauth";
import { authenticateBearer, type McpAuth } from "@/app/lib/mcp/tokens";
import { runTool, SERVER_INSTRUCTIONS, toolAnnotations, toolsFor, type ToolContext } from "@/app/lib/mcp/tools";
import { rateLimit } from "@/app/lib/rate-limit";
import { APPLY_PROMPT_META, buildApplyPromptResult } from "@/mcp-bridge/prompts.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** AI provider headers a client may send so tools use its key instead of the server's. */
const AI_HEADER = /^x-(?:ai|gemini|groq|anthropic|ollama)-/i;

function aiHeadersFrom(req: Request) {
  const out: Record<string, string> = {};
  req.headers.forEach((value, key) => {
    if (AI_HEADER.test(key)) out[key] = value;
  });
  return out;
}

function withCors(res: Response) {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(PUBLIC_CORS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function unauthorized(req: Request, hadToken: boolean) {
  const metadata = `${publicOrigin(req)}/.well-known/oauth-protected-resource/api/mcp`;
  const challenge = `Bearer resource_metadata="${metadata}"${hadToken ? ', error="invalid_token", error_description="The token is invalid, expired or revoked."' : ""}`;
  return withCors(Response.json(
    { error: hadToken ? "invalid_token" : "unauthorized", error_description: "Connect with OAuth or a TailR personal access token (Settings → AI apps & MCP)." },
    { status: 401, headers: { "WWW-Authenticate": challenge } },
  ));
}

function buildServer(auth: McpAuth, ctx: ToolContext) {
  const server = new McpServer({ name: "tailr", title: "TailR", version: "1.0.0" }, { instructions: SERVER_INSTRUCTIONS, capabilities: { tools: {}, prompts: {} } });
  for (const def of toolsFor(auth.scopes)) {
    server.registerTool(
      def.name,
      { title: def.title, description: def.description, inputSchema: def.input, annotations: toolAnnotations(def) },
      // The SDK has validated the arguments; runTool checks scope and validates again.
      async (args: unknown) => (await runTool(def.name, args, ctx)) as never,
    );
  }
  server.registerPrompt(
    APPLY_PROMPT_META.name,
    {
      title: APPLY_PROMPT_META.title,
      description: APPLY_PROMPT_META.description,
      argsSchema: {
        query: z.string().optional().describe(APPLY_PROMPT_META.arguments[0].description),
        count: z.string().optional().describe(APPLY_PROMPT_META.arguments[1].description),
      },
    },
    async (args) => buildApplyPromptResult(args, { hasBrowserTools: false }) as never,
  );
  return server;
}

async function handle(req: Request) {
  const header = req.headers.get("authorization");
  const auth = await authenticateBearer(header);
  // Always 401, never 429: hosted AI apps share a few addresses, and a client
  // holding an expired token refreshes only when it sees 401. Tokens are 256
  // random bits, stored as hashes, so they can't be guessed anyway.
  if (!auth) return unauthorized(req, Boolean(header));
  const wait = rateLimit(`mcp:${auth.userId}`, MCP_RATE_LIMIT);
  if (wait) return withCors(Response.json({ error: "too_many_requests", error_description: `Try again in ${wait}s.` }, { status: 429, headers: { "Retry-After": String(wait) } }));

  const { source, reason } = remoteSource(auth.userId);
  const ctx: ToolContext = { userId: auth.userId, scopes: auth.scopes, source, noDataReason: reason, aiHeaders: aiHeadersFrom(req) };
  const server = buildServer(auth, ctx);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    const res = await transport.handleRequest(req, {
      authInfo: { token: header!.replace(/^Bearer\s+/i, ""), clientId: auth.clientId ?? "personal", scopes: auth.scopes, extra: { userId: auth.userId } },
    });
    return withCors(res);
  } finally {
    // JSON responses are complete once returned; nothing outlives the request.
    void transport.close().catch(() => {});
    void server.close().catch(() => {});
  }
}

export const POST = handle;

/** Stateless server: no standalone event stream and no sessions to end (spec: 405). */
function notAllowed() {
  return new Response(null, { status: 405, headers: { ...PUBLIC_CORS, Allow: "POST, OPTIONS" } });
}
export const GET = notAllowed;
export const DELETE = notAllowed;

export function OPTIONS() {
  return new Response(null, { status: 204, headers: PUBLIC_CORS });
}
