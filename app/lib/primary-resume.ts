import type { ResumeDoc } from "./document-schemas";

/**
 * The résumé autofill attaches: the one marked primary, or the most recently
 * edited one when none is (or the marked one was deleted). The Chrome
 * extension mirrors this in sidebar.js `primaryResume()`.
 */
export function primaryResume<T extends Pick<ResumeDoc, "id" | "updatedAt">>(resumes: T[], primaryResumeId = ""): T | null {
  return resumes.find((r) => r.id === primaryResumeId) ??
    [...resumes].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0] ??
    null;
}
