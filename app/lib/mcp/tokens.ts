/**
 * Bearer tokens for /api/mcp: personal tokens made in Settings, and the
 * access/refresh tokens OAuth issues to connected apps (app/lib/mcp/oauth.ts).
 *
 * Tokens are 32 random bytes; only their SHA-256 hash is stored, so a leaked
 * database doesn't leak usable tokens. A plain hash (not bcrypt) is right for
 * random secrets this long and lets a token be looked up by its hash.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, gt, isNull, or } from "drizzle-orm";

import { db } from "@/app/lib/db";
import { apiTokens, type ApiTokenRow } from "@/app/lib/db/schema";

export const MCP_SCOPES = ["read", "write", "ai"] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export const SCOPE_LABELS: Record<McpScope, string> = {
  read: "Read your profile, résumés, cover letters and saved answers",
  write: "Change your profile and saved answers",
  ai: "Run AI writing (résumé tailoring, cover letters, answers) with the server's AI keys or ones the app sends",
};

const PREFIX = { personal: "tlr_pat_", oauth_access: "tlr_oat_", oauth_refresh: "tlr_ort_" } as const;
export type TokenKind = keyof typeof PREFIX;

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function newSecret(kind: TokenKind) {
  return `${PREFIX[kind]}${randomBytes(32).toString("base64url")}`;
}

/** Scopes from a space-separated string, known ones only, in a fixed order. */
export function parseScopes(value: string | null | undefined): McpScope[] {
  const asked = new Set(String(value ?? "").split(/[\s,]+/).filter(Boolean));
  return MCP_SCOPES.filter((s) => asked.has(s));
}

export async function issueToken(opts: {
  userId: string;
  kind: TokenKind;
  scopes: McpScope[];
  name?: string;
  clientId?: string | null;
  ttlMs?: number | null;
}) {
  const token = newSecret(opts.kind);
  const [row] = await db
    .insert(apiTokens)
    .values({
      userId: opts.userId,
      kind: opts.kind,
      name: (opts.name ?? "").slice(0, 100),
      clientId: opts.clientId ?? null,
      tokenHash: hashToken(token),
      prefix: token.slice(0, PREFIX[opts.kind].length + 6),
      scopes: opts.scopes.join(" "),
      expiresAt: opts.ttlMs ? new Date(Date.now() + opts.ttlMs) : null,
    })
    .returning();
  return { token, row };
}

export type McpAuth = { userId: string; scopes: McpScope[]; tokenId: string; clientId: string | null };

/** The live token row for `token` of one of `kinds`, or null. */
export async function findLiveToken(token: string, kinds: TokenKind[]): Promise<ApiTokenRow | null> {
  const kind = (Object.keys(PREFIX) as TokenKind[]).find((k) => token.startsWith(PREFIX[k]));
  if (!kind || !kinds.includes(kind)) return null;
  const hash = hashToken(token);
  const row = await db.query.apiTokens.findFirst({
    where: and(
      eq(apiTokens.tokenHash, hash),
      eq(apiTokens.kind, kind),
      isNull(apiTokens.revokedAt),
      or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, new Date())),
    ),
  });
  // The lookup is by hash already; compare again in constant time for good measure.
  if (!row || !timingSafeEqual(Buffer.from(row.tokenHash), Buffer.from(hash))) return null;
  return row;
}

/** Checks an `Authorization: Bearer …` header against personal and OAuth access tokens. */
export async function authenticateBearer(header: string | null): Promise<McpAuth | null> {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header ?? "");
  if (!match) return null;
  const row = await findLiveToken(match[1], ["personal", "oauth_access"]);
  if (!row) return null;
  // At most one write a minute per token: enough for "last used" in Settings.
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
    void db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, row.id)).catch(() => {});
  }
  return { userId: row.userId, scopes: parseScopes(row.scopes), tokenId: row.id, clientId: row.clientId };
}

export async function revokeToken(userId: string, id: string) {
  const [row] = await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
    .returning();
  // Revoking an app revokes every token issued to it.
  if (row?.clientId) {
    await db
      .update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiTokens.userId, userId), eq(apiTokens.clientId, row.clientId), isNull(apiTokens.revokedAt)));
  }
  return Boolean(row);
}
