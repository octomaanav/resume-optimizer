import { and, count, desc, eq, gt, isNull, or } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

import { currentUserId } from "@/auth";
import { MAX_PERSONAL_TOKENS } from "@/app/lib/constants";
import { db } from "@/app/lib/db";
import { apiTokens } from "@/app/lib/db/schema";
import { cloudWorkspacesEnabled } from "@/app/lib/database/cloud-workspace";
import { mcpResourceUrl, publicOrigin } from "@/app/lib/mcp/oauth";
import { issueToken, MCP_SCOPES, parseScopes } from "@/app/lib/mcp/tokens";

export const runtime = "nodejs";

const live = (userId: string) =>
  and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt), or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, new Date())));

/** Settings → AI apps & MCP: personal tokens and connected OAuth apps. */
export async function GET(req: Request) {
  const userId = await currentUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rows = await db.select().from(apiTokens).where(live(userId)).orderBy(desc(apiTokens.createdAt));

  const personal = rows.filter((r) => r.kind === "personal").map((r) => ({
    id: r.id, name: r.name, prefix: r.prefix, scopes: parseScopes(r.scopes), createdAt: r.createdAt, lastUsedAt: r.lastUsedAt, expiresAt: r.expiresAt,
  }));
  // One entry per connected app: its refresh token is the connection; access tokens show use.
  const apps = new Map<string, { id: string; name: string; scopes: string[]; connectedAt: Date; lastUsedAt: Date | null }>();
  for (const r of rows.filter((r) => r.kind !== "personal" && r.clientId)) {
    const app = apps.get(r.clientId!) ?? { id: r.id, name: r.name, scopes: parseScopes(r.scopes), connectedAt: r.createdAt, lastUsedAt: null };
    if (r.createdAt < app.connectedAt) app.connectedAt = r.createdAt;
    const used = r.lastUsedAt ?? (r.kind === "oauth_access" ? r.createdAt : null);
    if (used && (!app.lastUsedAt || used > app.lastUsedAt)) app.lastUsedAt = used;
    apps.set(r.clientId!, app);
  }
  return NextResponse.json({
    mcpUrl: mcpResourceUrl(publicOrigin(req)),
    cloudWorkspaces: cloudWorkspacesEnabled(),
    scopes: MCP_SCOPES,
    personal,
    apps: [...apps.values()],
  });
}

const CreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  scopes: z.array(z.enum(MCP_SCOPES)).min(1),
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
});

/** Makes a personal token. The token itself is returned once and never stored. */
export async function POST(req: Request) {
  const userId = await currentUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (req.headers.get("origin") && req.headers.get("origin") !== publicOrigin(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const parsed = CreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Give the token a name and at least one permission." }, { status: 400 });
  const [{ n }] = await db.select({ n: count() }).from(apiTokens).where(and(live(userId), eq(apiTokens.kind, "personal")));
  if (n >= MAX_PERSONAL_TOKENS) return NextResponse.json({ error: `You can have ${MAX_PERSONAL_TOKENS} tokens at once. Revoke one you no longer use.` }, { status: 400 });
  const { name, scopes, expiresInDays } = parsed.data;
  const { token, row } = await issueToken({ userId, kind: "personal", name, scopes, ttlMs: expiresInDays ? expiresInDays * 86_400_000 : null });
  return NextResponse.json({ token, id: row.id, prefix: row.prefix }, { status: 201, headers: { "Cache-Control": "no-store" } });
}
