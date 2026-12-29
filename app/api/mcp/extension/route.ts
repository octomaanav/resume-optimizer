/**
 * The local bridge's way into the MCP tools. The Chrome extension calls this
 * with the user's session cookie on behalf of mcp-bridge (Native Messaging):
 *
 *  GET  → the tool list as JSON Schema
 *  POST → { name, args, snapshot?, aiHeaders? } runs one tool
 *
 * With `snapshot` (the browser workspace, read from IndexedDB) tools read that
 * and return their changes in `writes` for the extension to save back; without
 * it they use the cloud workspace. `aiHeaders` are the user's own provider
 * headers (their device keys), so TailR's AI tools spend their key.
 */
import { NextResponse } from "next/server";
import { z } from "zod";

import { currentUserId } from "@/auth";
import { MCP_RATE_LIMIT } from "@/app/lib/constants";
import { deviceSource, remoteSource } from "@/app/lib/mcp/data-source";
import { MCP_SCOPES } from "@/app/lib/mcp/tokens";
import { runTool, SERVER_INSTRUCTIONS, toolManifest } from "@/app/lib/mcp/tools";
import { rateLimit } from "@/app/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Only the extension sends this header; a page elsewhere can't add it without a CORS preflight, which fails. */
const fromExtension = (req: Request) => req.headers.get("x-tailr-extension") === "1";

export async function GET(req: Request) {
  if (!fromExtension(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!(await currentUserId())) return NextResponse.json({ error: "Sign in to TailR in this browser first." }, { status: 401 });
  return NextResponse.json({ tools: toolManifest([...MCP_SCOPES]), instructions: SERVER_INSTRUCTIONS });
}

const AI_HEADER = /^x-(?:ai|gemini|groq|anthropic|ollama)-/i;

const CallSchema = z.object({
  name: z.string().max(100),
  args: z.record(z.string(), z.unknown()).optional().default({}),
  snapshot: z.object({ profile: z.unknown(), workspace: z.unknown() }).nullable().optional(),
  aiHeaders: z.record(z.string(), z.string().max(4_000)).optional().default({}),
});

export async function POST(req: Request) {
  if (!fromExtension(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const userId = await currentUserId();
  if (!userId) return NextResponse.json({ error: "Sign in to TailR in this browser first." }, { status: 401 });
  const wait = rateLimit(`mcp:${userId}`, MCP_RATE_LIMIT);
  if (wait) return NextResponse.json({ error: `Too many tool calls. Try again in ${wait}s.` }, { status: 429, headers: { "Retry-After": String(wait) } });

  const parsed = CallSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Send { name, args }." }, { status: 400 });
  const { name, args, snapshot, aiHeaders } = parsed.data;

  let device: ReturnType<typeof deviceSource> | null = null;
  if (snapshot) {
    try {
      device = deviceSource(snapshot);
    } catch {
      return NextResponse.json({ error: "The browser workspace couldn't be read. Open TailR and let it finish loading, then try again." }, { status: 400 });
    }
  }
  const remote = device ? null : remoteSource(userId);
  const result = await runTool(name, args, {
    userId,
    scopes: [...MCP_SCOPES],
    source: device ?? remote!.source,
    noDataReason: remote?.reason ?? "",
    aiHeaders: Object.fromEntries(Object.entries(aiHeaders).filter(([k]) => AI_HEADER.test(k))),
  });
  const writes = device && Object.keys(device.writes).length ? device.writes : undefined;
  return NextResponse.json({ result, ...(writes ? { writes } : {}) });
}
