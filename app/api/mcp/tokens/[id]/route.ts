import { NextResponse } from "next/server";

import { currentUserId } from "@/auth";
import { publicOrigin } from "@/app/lib/mcp/oauth";
import { revokeToken } from "@/app/lib/mcp/tokens";

export const runtime = "nodejs";

/** Revokes a personal token, or disconnects an app (every token issued to it). */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await currentUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (req.headers.get("origin") && req.headers.get("origin") !== publicOrigin(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return (await revokeToken(userId, id)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
