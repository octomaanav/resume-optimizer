/**
 * Reads and writes a user's cloud profile and workspace. Used by
 * /api/database/{profiles,workspace}/me and the MCP tools, so both go through
 * the same locking and the same API-key stripping.
 */
import { eq } from "drizzle-orm";

import { db, type DbOrTx } from "@/app/lib/db";
import { profiles, userWorkspace } from "@/app/lib/db/schema";
import { profileToRow, rowToProfile } from "@/app/lib/database/profiles-row";
import { mergeWorkspacePatch, rowToWorkspacePayload, workspacePayloadToRow } from "@/app/lib/database/workspace-row";
import type { WorkspacePatch, WorkspacePayload } from "@/app/lib/document-schemas";
import type { Profile } from "@/app/lib/profile-model";
import { withoutApiKeys } from "@/app/lib/storage-policy";

/**
 * Postgres text and jsonb reject the NUL character, which text copied out of
 * a PDF can carry. Left in, it fails the whole save; it is never meaningful.
 */
export function withoutNulChars<T>(value: T): T {
  if (typeof value === "string") return (value.includes("\u0000") ? value.replace(/\u0000/g, "") : value) as T;
  if (Array.isArray(value)) return value.map(withoutNulChars) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [withoutNulChars(k), withoutNulChars(v)])) as T;
  }
  return value;
}

export const cloudWorkspacesEnabled = () => process.env.NEXT_PUBLIC_CLOUD_WORKSPACES_ENABLED !== "false";

/** Reads the user's workspace row, creating an empty one on first access. */
export async function loadOrCreateWorkspaceRow(client: DbOrTx, userId: string) {
  let row = await client.query.userWorkspace.findFirst({ where: eq(userWorkspace.id, userId) });
  if (!row) {
    [row] = await client.insert(userWorkspace).values({ id: userId }).onConflictDoNothing().returning();
    row ??= await client.query.userWorkspace.findFirst({ where: eq(userWorkspace.id, userId) });
  }
  return row ?? null;
}

/** The workspace without API keys (they never live in the database). */
export async function loadCloudWorkspace(userId: string): Promise<WorkspacePayload> {
  const row = await loadOrCreateWorkspaceRow(db, userId);
  if (!row) throw new Error("Workspace not found");
  const payload = rowToWorkspacePayload(row);
  return { ...payload, settings: withoutApiKeys(payload.settings) };
}

/**
 * Applies a partial patch. Read-modify-write is one transaction: SELECT … FOR
 * UPDATE holds the row, so a concurrent patch merges on top of this one
 * instead of the same stale snapshot (each top-level key is a full replace).
 * Pass a function to compute the patch from the current, locked workspace.
 */
export async function patchCloudWorkspace(
  userId: string,
  patch: WorkspacePatch | ((current: WorkspacePayload) => WorkspacePatch),
): Promise<WorkspacePayload> {
  return db.transaction(async (tx) => {
    await loadOrCreateWorkspaceRow(tx, userId);
    const [locked] = await tx.select().from(userWorkspace).where(eq(userWorkspace.id, userId)).for("update");
    if (!locked) throw new Error("Workspace read failed");
    const current = rowToWorkspacePayload(locked);
    // A function patch is computed from the locked row, so it can't be stale.
    const merged = mergeWorkspacePatch(current, withoutNulChars(typeof patch === "function" ? patch(current) : patch));
    merged.settings = withoutApiKeys(merged.settings);
    const next = workspacePayloadToRow(userId, merged);
    await tx.insert(userWorkspace).values(next).onConflictDoUpdate({ target: userWorkspace.id, set: { ...next, updatedAt: new Date() } });
    return merged;
  });
}

/** The profile, creating an empty row on first access. */
export async function loadCloudProfile(userId: string): Promise<Profile> {
  let row = await db.query.profiles.findFirst({ where: eq(profiles.id, userId) });
  if (!row) {
    [row] = await db.insert(profiles).values({ id: userId }).onConflictDoNothing().returning();
    // A concurrent request may have inserted it first.
    row ??= await db.query.profiles.findFirst({ where: eq(profiles.id, userId) });
  }
  if (!row) throw new Error("Profile could not be created");
  return rowToProfile(row);
}

export async function saveCloudProfile(userId: string, profile: Profile) {
  const row = profileToRow(userId, withoutNulChars(profile));
  await db.insert(profiles).values(row).onConflictDoUpdate({ target: profiles.id, set: { ...row, updatedAt: new Date() } });
}
