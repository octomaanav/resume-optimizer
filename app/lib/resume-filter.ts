import type { Profile } from "./profile-model";

/**
 * Returns the rows for one resume.
 *
 * `preserveIdOrder` makes the selected-id array the authoritative order, which
 * is what per-resume manual reordering relies on. Without it the profile's own
 * order is kept and templates sort by date, as before.
 */
function pick<T extends { id: string }>(
  rows: T[],
  subsetEnabled: boolean,
  selectedIds: string[],
  preserveIdOrder: boolean,
): T[] {
  const useIds = subsetEnabled || selectedIds.length > 0;
  if (!useIds) return rows;

  if (preserveIdOrder) {
    const byId = new Map(rows.map((r) => [r.id, r]));
    const ordered = selectedIds
      .map((id) => byId.get(id))
      .filter((r): r is T => Boolean(r));
    // Anything selected-but-missing from the order list still appears, last.
    const seen = new Set(ordered.map((r) => r.id));
    const rest = rows.filter((r) => selectedIds.includes(r.id) && !seen.has(r.id));
    return [...ordered, ...rest];
  }

  return rows.filter((r) => selectedIds.includes(r.id));
}

/** Experience rows for a resume: subset mode = strict id list; legacy = empty ids ⇒ all. */
export function resumeFilteredExperience(
  profile: Profile,
  subsetEnabled: boolean,
  selectedIds: string[],
  preserveIdOrder = false,
) {
  return pick(profile.experience, subsetEnabled, selectedIds, preserveIdOrder);
}

/** Project rows for a resume (same semantics as experience). */
export function resumeFilteredProjects(
  profile: Profile,
  subsetEnabled: boolean,
  selectedIds: string[],
  preserveIdOrder = false,
) {
  return pick(profile.projects, subsetEnabled, selectedIds, preserveIdOrder);
}
