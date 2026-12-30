/**
 * Live placeholder support for custom LaTeX templates.
 *
 * Users can edit spacing, margins, section order, macros, or add manual static
 * entries right in their LaTeX while keeping {{EXPERIENCE}}, {{PROJECTS}},
 * {{EDUCATION}}, {{SKILLS}}, {{NAME}}, {{CONTACT}}, etc. synced with their
 * Profile, Customize overrides, and JD tailoring.
 */
import { renderJakeParts, renderJakeTokenizedSource } from "../jake-latex";
import type { Profile } from "../profile-model";
import { CLASSIC_ENTRY_STYLE, renderClassicTokenizedSource } from "./classic";
import { COMPACT_ENTRY_STYLE, renderCompactTokenizedSource } from "./compact";
import { MODERN_ENTRY_STYLE, renderModernTokenizedSource } from "./modern";
import { renderEntryParts, type ResumeRenderArgs, type ResumeTexParts } from "./shared";

export const TEMPLATE_TOKENS = [
  { token: "{{NAME}}", label: "Name" },
  { token: "{{CONTACT}}", label: "Contact" },
  { token: "{{EDUCATION}}", label: "Education" },
  { token: "{{EXPERIENCE}}", label: "Experience" },
  { token: "{{PROJECTS}}", label: "Projects" },
  { token: "{{SKILLS}}", label: "Skills" },
  { token: "{{ACHIEVEMENTS}}", label: "Achievements" },
  { token: "{{SUMMARY}}", label: "Summary" },
] as const;

const TOKEN_RE = /\{\{(NAME|CONTACT|SUMMARY|EDUCATION|EXPERIENCE|EXPERIENCE_ITEMS|PROJECTS|PROJECTS_ITEMS|SKILLS|ACHIEVEMENTS)\}\}/g;

/** Splits a TeX line at its first unescaped `%` so comments never get expanded into multi-line TeX. */
function splitTexComment(line: string): [string, string] {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "%") {
      let slashes = 0;
      for (let j = i - 1; j >= 0 && line[j] === "\\"; j--) slashes++;
      if (slashes % 2 === 0) return [line.slice(0, i), line.slice(i)];
    }
  }
  return [line, ""];
}

export function hasTemplateTokens(latex: string): boolean {
  for (const line of latex.split(/\r?\n/)) {
    const [code] = splitTexComment(line);
    TOKEN_RE.lastIndex = 0;
    if (TOKEN_RE.test(code)) return true;
  }
  return false;
}

export function renderTokenizedTemplate(templateId: string, profile?: Profile): string {
  switch (templateId) {
    case "modern":
      return renderModernTokenizedSource(profile);
    case "compact":
      return renderCompactTokenizedSource(profile);
    case "classic":
      return renderClassicTokenizedSource(profile);
    case "jake":
    default:
      return renderJakeTokenizedSource(profile);
  }
}

function partsForCustomLatex(customLatex: string, templateId: string, args: ResumeRenderArgs): ResumeTexParts {
  // Match the document's own macros when present, falling back to the selected template.
  if (/\\newcommand\{\\resumeSubheading\}/.test(customLatex)) {
    return renderJakeParts(args);
  }
  if (/\\newcommand\{\\bullets\}/.test(customLatex)) {
    if (templateId === "compact") return renderEntryParts(args, COMPACT_ENTRY_STYLE);
    if (templateId === "classic") return renderEntryParts(args, CLASSIC_ENTRY_STYLE);
    if (templateId === "modern") return renderEntryParts(args, MODERN_ENTRY_STYLE);
    return renderEntryParts(args, MODERN_ENTRY_STYLE);
  }
  if (templateId === "jake" && !/\\newcommand\{\\entry\}/.test(customLatex)) {
    return renderJakeParts(args);
  }
  const style = templateId === "compact" ? COMPACT_ENTRY_STYLE : templateId === "classic" ? CLASSIC_ENTRY_STYLE : MODERN_ENTRY_STYLE;
  const parts = renderEntryParts(args, style);
  // Blank slate defines \entry without \bullets/\bulletsend: expand those macros so tokens compile cleanly there too.
  const expandBullets = (s: string) =>
    s
      .replace(/\\bulletsend/g, String.raw`\end{itemize}\vspace{2pt}`)
      .replace(/\\bullets/g, String.raw`\begin{itemize}[leftmargin=1.4em,itemsep=1pt,topsep=2pt]`);
  return {
    ...parts,
    education: expandBullets(parts.education),
    experience: expandBullets(parts.experience),
    experienceItems: expandBullets(parts.experienceItems),
    projects: expandBullets(parts.projects),
    projectItems: expandBullets(parts.projectItems),
  };
}

/**
 * Replaces live {{...}} placeholders with freshly rendered, escaped LaTeX
 * blocks. Static custom documents without placeholders are returned unchanged.
 */
export function resolveCustomLatex(customLatex: string, templateId: string, args: ResumeRenderArgs): string {
  if (!hasTemplateTokens(customLatex)) return customLatex;
  const parts = partsForCustomLatex(customLatex, templateId, args);
  const map: Record<string, string> = {
    NAME: parts.name,
    CONTACT: parts.contact,
    SUMMARY: parts.summary,
    EDUCATION: parts.education,
    EXPERIENCE: parts.experience,
    EXPERIENCE_ITEMS: parts.experienceItems,
    PROJECTS: parts.projects,
    PROJECTS_ITEMS: parts.projectItems,
    SKILLS: parts.skills,
    ACHIEVEMENTS: parts.achievements,
  };
  return customLatex
    .split(/\r?\n/)
    .map((line) => {
      const [code, comment] = splitTexComment(line);
      return code.replace(TOKEN_RE, (_match, key: string) => map[key] ?? "") + comment;
    })
    .join("\n");
}
