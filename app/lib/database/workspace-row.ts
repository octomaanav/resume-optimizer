import {
  WORKSPACE_LIST_KEYS,
  WorkspacePayloadSchema,
  type WorkspacePayload,
  type WorkspacePatch,
} from "@/app/lib/document-schemas";
import type { WorkspaceRow } from "@/app/lib/db/schema";

/** Row → validated WorkspacePayload. Keys match the Drizzle schema. */
export function rowToWorkspacePayload(row: WorkspaceRow): WorkspacePayload {
  return WorkspacePayloadSchema.parse({
    settings: row.settings ?? {},
    resumes: row.resumes ?? [],
    coverLetters: row.coverLetters ?? [],
    applicationAnswerDocs: row.applicationAnswerDocs ?? [],
    applications: row.applications ?? [],
    resumeOptimizations: row.resumeOptimizations ?? {},
    coverLetterOptimizations: row.coverLetterOptimizations ?? {},
    applicationAnswerOptimizations: row.applicationAnswerOptimizations ?? {},
  });
}

/** WorkspacePayload → row values for insert/update. */
export function workspacePayloadToRow(userId: string, w: WorkspacePayload) {
  return {
    id: userId,
    settings: w.settings,
    resumes: w.resumes,
    coverLetters: w.coverLetters,
    applicationAnswerDocs: w.applicationAnswerDocs,
    applications: w.applications,
    resumeOptimizations: w.resumeOptimizations,
    coverLetterOptimizations: w.coverLetterOptimizations,
    applicationAnswerOptimizations: w.applicationAnswerOptimizations,
  };
}

type ListChanges<T> = { upsert: T[]; remove: string[]; order?: string[] };

/**
 * Applies item-level edits to the stored list: removed ids go, upserted items
 * replace theirs in place, and new ones go where the client's `order` puts
 * them (else at the end). Items only the server has stay where they are.
 */
export function applyListChanges<T extends { id: string }>(list: T[], changes: ListChanges<T> | undefined): T[] {
  if (!changes) return list;
  const removed = new Set(changes.remove);
  const upserts = new Map(changes.upsert.map((item) => [item.id, item]));
  const next = list.filter((item) => !removed.has(item.id)).map((item) => upserts.get(item.id) ?? item);
  const present = new Set(next.map((item) => item.id));
  for (const item of changes.upsert) {
    if (present.has(item.id) || removed.has(item.id)) continue;
    const at = changes.order?.indexOf(item.id) ?? -1;
    // Put it before the first item the client listed after it.
    const after = at < 0 ? [] : changes.order!.slice(at + 1);
    const index = after.length ? next.findIndex((other) => after.includes(other.id)) : -1;
    if (index < 0) next.push(item); else next.splice(index, 0, item);
    present.add(item.id);
  }
  return next;
}

/**
 * Optimization records are keyed by base-document id and nothing ever
 * deletes an entry (a stale one is just orphaned when its base document is
 * removed), so it's safe — and necessary for correctness — to merge these
 * key-by-key instead of replacing the whole map. Two concurrent saves that
 * each touch a different base document's optimization (e.g. two tabs, or two
 * optimize pages open at once) would otherwise have one silently discard the
 * other's entry, since each PUT only knows about the optimization it just
 * computed, not ones saved elsewhere in the meantime.
 */
function mergeOptimizationMap<T>(
  base: Record<string, T>,
  patch: Record<string, T> | undefined,
): Record<string, T> {
  if (!patch) return base;
  return { ...base, ...patch };
}

export function mergeWorkspacePatch(
  base: WorkspacePayload,
  patch: WorkspacePatch,
): WorkspacePayload {
  return WorkspacePayloadSchema.parse({
    settings: { ...base.settings, ...patch.settings },
    // Document lists are always sent in full (deleting one means the client
    // omits it), so these stay a full replace rather than a key-merge.
    resumes: applyListChanges(patch.resumes ?? base.resumes, patch.changes?.resumes),
    coverLetters: applyListChanges(patch.coverLetters ?? base.coverLetters, patch.changes?.coverLetters),
    applicationAnswerDocs: applyListChanges(
      patch.applicationAnswerDocs ?? base.applicationAnswerDocs,
      patch.changes?.applicationAnswerDocs,
    ),
    applications: applyListChanges(patch.applications ?? base.applications, patch.changes?.applications),
    resumeOptimizations: mergeOptimizationMap(
      base.resumeOptimizations,
      patch.resumeOptimizations,
    ),
    coverLetterOptimizations: mergeOptimizationMap(
      base.coverLetterOptimizations,
      patch.coverLetterOptimizations,
    ),
    applicationAnswerOptimizations: mergeOptimizationMap(
      base.applicationAnswerOptimizations,
      patch.applicationAnswerOptimizations,
    ),
  });
}

/**
 * Turns full lists in a patch into item-level changes against `baseline`, the
 * copy the client last loaded or saved. Only items the client added, edited
 * or deleted are sent, so its stale copy of the rest can't overwrite them.
 */
export function asListChanges(patch: WorkspacePatch, baseline: WorkspacePayload): WorkspacePatch {
  const out: WorkspacePatch = { ...patch };
  const changes: NonNullable<WorkspacePatch["changes"]> = { ...patch.changes };
  for (const key of WORKSPACE_LIST_KEYS) {
    const list = patch[key] as { id: string }[] | undefined;
    if (!list) continue;
    delete out[key];
    const before = new Map((baseline[key] as { id: string }[]).map((item) => [item.id, JSON.stringify(item)]));
    const ids = new Set(list.map((item) => item.id));
    (changes as Record<string, unknown>)[key] = {
      upsert: list.filter((item) => before.get(item.id) !== JSON.stringify(item)),
      remove: [...before.keys()].filter((id) => !ids.has(id)),
      order: list.map((item) => item.id),
    };
  }
  if (Object.keys(changes).length) out.changes = changes;
  return out;
}
