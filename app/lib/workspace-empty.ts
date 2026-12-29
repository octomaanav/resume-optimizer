import type { Profile } from "./profile-model";
import type { WorkspacePayload } from "./document-schemas";

/**
 * True for a visitor who has never used the product on this device: no
 * profile, no documents, no applications. Drives the landing-page vs.
 * dashboard branch at `/` (see app/page.tsx and app/app-shell.tsx — both
 * must agree, so this lives in one place).
 */
export function isWorkspaceEmpty(profile: Profile, workspace: WorkspacePayload): boolean {
  return (
    !profile.name.trim() &&
    profile.experience.length === 0 &&
    profile.projects.length === 0 &&
    profile.education.length === 0 &&
    workspace.resumes.length === 0 &&
    workspace.coverLetters.length === 0 &&
    workspace.applicationAnswerDocs.length === 0 &&
    workspace.applications.length === 0
  );
}
