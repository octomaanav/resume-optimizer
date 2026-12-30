import type { ResumeDoc, ResumeOverrides } from "./document-schemas";
import { emptyResumeOverrides } from "./document-schemas";
import { ProfileSchema, type Profile } from "./profile-model";
import { activeUpload, extractedProfileHasContent, resumeOverridesFor } from "./resume-upload";

function mergeRecord<T extends Record<string, unknown>>(
  base: T,
  patch: Partial<T> | undefined,
): T {
  if (!patch) return base;
  const out = { ...base } as Record<string, unknown>;
  for (const key of Object.keys(patch) as (keyof T)[]) {
    const v = patch[key];
    if (v !== undefined) (out as Record<string, unknown>)[key as string] = v;
  }
  return out as T;
}

function normOverrides(doc: ResumeDoc): ResumeOverrides {
  return resumeOverridesFor(doc) ?? emptyResumeOverrides();
}

/**
 * Profile + this resume’s `overrides` (or, for an uploaded Word/PDF resume,
 * its own standalone extracted profile with only blank contact info falling back
 * to the global profile). Never mutates global profile.
 */
export function mergeProfileForResume(profile: Profile, doc: ResumeDoc): Profile {
  const upload = activeUpload(doc);
  const extracted = upload?.extractedProfile;
  const useExtractedBase = Boolean(upload && (extractedProfileHasContent(extracted) || upload.editedManually));
  const baseProfile: Profile = useExtractedBase && extracted
    ? ProfileSchema.parse({
        ...extracted,
        name: extracted.name || profile.name,
        email: extracted.email || profile.email,
        phone: extracted.phone || profile.phone,
        location: extracted.location || profile.location,
        links: extracted.links.length ? extracted.links : profile.links,
      })
    : profile;

  const o = useExtractedBase ? (doc.overrides ?? emptyResumeOverrides()) : normOverrides(doc);
  const h = o.profileHeader;

  let next: Profile = { ...baseProfile };
  if (h) {
    if (h.name !== undefined) next = { ...next, name: h.name };
    if (h.email !== undefined) next = { ...next, email: h.email };
    if (h.phone !== undefined) next = { ...next, phone: h.phone };
    if (h.location !== undefined) next = { ...next, location: h.location };
    if (h.summary !== undefined) next = { ...next, summary: h.summary };
    if (h.achievements !== undefined) next = { ...next, achievements: h.achievements };
    if (h.skills !== undefined) next = { ...next, skills: h.skills };
    if (h.skillCategories !== undefined) {
      next = { ...next, skillCategories: h.skillCategories };
    }
  }

  return ProfileSchema.parse({
    ...next,
    experience: baseProfile.experience.map((e) =>
      mergeRecord(e, o.experience[e.id]),
    ),
    projects: baseProfile.projects.map((p) =>
      mergeRecord(p, o.projects[p.id]),
    ),
    education: baseProfile.education.map((ed) =>
      mergeRecord(ed, o.education[ed.id]),
    ),
    links: baseProfile.links,
  });
}
