/**
 * Shared data preparation for every resume template.
 *
 * Templates differ only in LaTeX presentation — which entries appear, how they
 * are ordered, and which bullets win is identical across all of them, so that
 * logic lives here rather than being re-derived per template.
 */
import {
  achievementLines,
  joinNonEmpty,
  latexBullet,
  latexEscape,
  normalizeUrl,
} from "../jake-latex";
import type { Profile } from "../profile-model";
import { profileSkillDisplayRows } from "../profile-skills";
import {
  resumeFilteredExperience,
  resumeFilteredProjects,
} from "../resume-filter";
import { experienceSortKey, projectSortKey } from "../sort-profile";

export { achievementLines, joinNonEmpty, latexBullet, latexEscape, normalizeUrl };

export type ResumeRenderArgs = {
  profile: Profile;
  experienceIds?: string[];
  projectIds?: string[];
  /** When true, empty id lists mean no rows. When false, empty lists mean "use all". */
  subsetEnabled?: boolean;
  title?: string;
  experienceBulletsById?: Record<string, string[]>;
  projectBulletsById?: Record<string, string[]>;
  /** When true, metrics in bullets are wrapped in \textbf{}. */
  highlightMetrics?: boolean;
  /**
   * When true, rows follow the order of experienceIds/projectIds rather than
   * being sorted by date — per-resume manual ordering.
   */
  manualOrder?: boolean;
  /**
   * 0 = normal. Higher levels set bullets slightly smaller; the one-page fit
   * tries them before cutting bullets. Templates without levels ignore it.
   */
  density?: number;
};

export type ContactLink = { label: string; url: string };

export type PreparedResume = {
  profile: Profile;
  experience: ReturnType<typeof resumeFilteredExperience>;
  projects: ReturnType<typeof resumeFilteredProjects>;
  /** Raw (unescaped) values so each template can format them its own way. */
  phone: string;
  email: string;
  location: string;
  links: ContactLink[];
  skillRows: ReturnType<typeof profileSkillDisplayRows>;
  bulletsFor: (
    kind: "experience" | "project",
    id: string,
    fallback: string[],
  ) => string[];
  /** Escapes a bullet, honouring the highlightMetrics flag. */
  bullet: (text: string) => string;
};

export function prepareResume(args: ResumeRenderArgs): PreparedResume {
  const {
    profile,
    experienceIds = [],
    projectIds = [],
    subsetEnabled = false,
    experienceBulletsById = {},
    projectBulletsById = {},
    highlightMetrics = false,
    manualOrder = false,
  } = args;

  const rawExperience = resumeFilteredExperience(
    profile,
    subsetEnabled,
    experienceIds,
    manualOrder,
  );
  const rawProjects = resumeFilteredProjects(
    profile,
    subsetEnabled,
    projectIds,
    manualOrder,
  );

  // A manual order is authoritative; otherwise fall back to newest-first.
  const experience = manualOrder
    ? rawExperience
    : [...rawExperience].sort((a, b) => experienceSortKey(b) - experienceSortKey(a));

  const projects = manualOrder
    ? rawProjects
    : [...rawProjects].sort((a, b) => projectSortKey(b) - projectSortKey(a));

  const links: ContactLink[] = profile.links
    .map((l) => ({ label: (l.label || l.url).trim(), url: normalizeUrl(l.url) }))
    .filter((l) => l.url);

  return {
    profile,
    experience,
    projects,
    phone: (profile.phone ?? "").trim(),
    email: (profile.email ?? "").trim(),
    location: (profile.location ?? "").trim(),
    links,
    skillRows: profileSkillDisplayRows(profile),
    bulletsFor: (kind, id, fallback) => {
      const overrides =
        kind === "experience" ? experienceBulletsById : projectBulletsById;
      const override = overrides[id];
      return override && override.length ? override : fallback;
    },
    bullet: (text: string) =>
      highlightMetrics ? latexBullet(text) : latexEscape(text),
  };
}

/** `\href{url}{label}` with both halves escaped. */
export function hrefTex(url: string, label: string, underline = false) {
  const inner = underline
    ? String.raw`\underline{${latexEscape(label)}}`
    : latexEscape(label);
  // Web links get https:// when typed without it ("github.com/me"), which also
  // keeps javascript:, file: and the like from becoming clickable targets.
  const target = /^mailto:/i.test(url.trim()) ? url.trim() : normalizeUrl(url);
  if (!target) return inner;
  return String.raw`\href{${latexEscape(target)}}{${inner}}`;
}

/** Preamble line that makes the PDF text-extractable for ATS parsers. */
export const ATS_UNICODE_PREAMBLE = [
  String.raw`\ifdefined\pdfglyphtounicode`,
  String.raw`  \input{glyphtounicode}`,
  String.raw`\fi`,
  String.raw`\ifdefined\pdfgentounicode`,
  String.raw`  \pdfgentounicode=1`,
  String.raw`\fi`,
];
