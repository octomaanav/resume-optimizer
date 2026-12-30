import type { Profile } from "./profile-model";
import { profileSkillDisplayRows } from "./profile-skills";
import {
  resumeFilteredExperience,
  resumeFilteredProjects,
} from "./resume-filter";
import { experienceSortKey, projectSortKey } from "./sort-profile";

/** About how many characters fit on the one-line contact header at \\small. */
const CONTACT_LINE_CHARS = 130;

/** Bullet font per `density` level: 9pt (\small at 10pt), then 8.7pt, then 8.4pt. */
export const JAKE_ITEM_FONTS = [String.raw`\small`, String.raw`\fontsize{8.7}{10.2}\selectfont`, String.raw`\fontsize{8.4}{9.9}\selectfont`];

const LATEX_SPECIALS: Record<string, string> = {
  "\\": "\\textbackslash{}",
  "{": "\\{",
  "}": "\\}",
  $: "\\$",
  "&": "\\&",
  "#": "\\#",
  _: "\\_",
  "%": "\\%",
  "~": "\\textasciitilde{}",
  "^": "\\textasciicircum{}",
};

export function latexEscape(input: string) {
  return input
    // One pass, so the braces of \textbackslash{} are not escaped a second time.
    .replace(/[\\{}$&#_%~^]/g, (c) => LATEX_SPECIALS[c])
    // Smart punctuation (common in AI and pasted text) has no glyph in the T1
    // fonts and is silently dropped ("I’m" → "Im"); use the LaTeX spellings.
    .replace(/[‘’‛′]/g, "'")
    .replace(/“/g, "``")
    .replace(/[”″]/g, "''")
    .replaceAll("—", "---")
    .replaceAll("–", "--")
    .replaceAll("…", "\\ldots{}")
    .replaceAll(" ", "~");
}

export function joinNonEmpty(parts: Array<string | undefined>) {
  return parts.map((p) => (p ?? "").trim()).filter(Boolean).join(" • ");
}

// Regex mirrors the one in jake-preview.tsx and sidebar.js — keep in sync.
const METRIC_RE =
  /\*\*(.+?)\*\*|\$[\d,.]+[KMBkm]?\b|\b\d+(?:[,.]\d+)*(?:\+?%|[xX]\b|\+(?!\d)|\+?[KMBkm]\b|\s*ms\b|\s*s\b|\s*min\b|\s*hrs?\b|\s*hours?\b|\s*days?\b|\s*weeks?\b|\s*months?\b|\s*years?\b|\s+(?:users?|customers?|clients?|engineers?|developers?|teams?|services?|microservices?|features?|requests?|repos?|endpoints?|deployments?|countries?|markets?|applications?)\b)|(?:\d{1,3})(?:,\d{3})+(?:\.\d+)?\b/g;

// Escapes a bullet string for LaTeX, wrapping detected metrics in \textbf{}.
// Must operate on raw text BEFORE latexEscape so the regex patterns still match.
export function latexBullet(text: string): string {
  const re = new RegExp(METRIC_RE.source, METRIC_RE.flags);
  let result = "";
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    result += latexEscape(text.slice(lastIndex, match.index));
    const display = match[1] ?? match[0]; // match[1] = inner text of **bold**
    result += `\\textbf{${latexEscape(display)}}`;
    lastIndex = match.index + match[0].length;
  }
  result += latexEscape(text.slice(lastIndex));
  return result;
}

/**
 * The Achievements section's lines, escaped: one per non-blank line of
 * `profile.achievements`. Only "**bold**" is bolded (numbers here are places,
 * not metrics), and " | " between items prints as a bar. Empty when blank.
 */
export function achievementLines(profile: Pick<Profile, "achievements">): string[] {
  return (profile.achievements ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(inlineMarkup);
}

/** One line of free text: "**bold**" bolded, " | " between items printed as a bar, the rest escaped. */
export function inlineMarkup(line: string): string {
  return line
    .split(/\s+\|\s+/)
    .map((item) => item.split(/\*\*(.+?)\*\*/).map((part, i) => (i % 2 ? String.raw`\textbf{${latexEscape(part)}}` : latexEscape(part))).join(""))
    .join(" $|$ ");
}

/** "May 2025 -- Aug 2025" (an en dash in print), or the one date there is. */
function dateRange(start?: string, end?: string): string {
  return [start, end].map((d) => (d ?? "").trim()).filter(Boolean).join(" – ");
}

/** What a project link is called on the page: its site, when it's a known one. */
function linkLabel(url: string): string {
  if (/github\.com/i.test(url)) return "GitHub";
  if (/gitlab\.com/i.test(url)) return "GitLab";
  if (/devpost\.com/i.test(url)) return "Devpost";
  return "Link";
}

export function normalizeUrl(url: string) {
  const u = url.trim();
  if (!u) return "";
  if (/^https?:\/\//i.test(u)) return u;
  return `https://${u}`;
}

function joinWithBars(parts: string[]) {
  return parts.filter(Boolean).join(" $|$ ");
}

export type ResumeTexParts = {
  name: string;
  contact: string;
  summary: string;
  education: string;
  experience: string;
  experienceItems: string;
  projects: string;
  projectItems: string;
  skills: string;
  achievements: string;
};

export type JakeRenderArgs = {
  profile: Profile;
  experienceIds?: string[];
  projectIds?: string[];
  /** When true, empty id lists mean no rows. When false, empty lists mean "use all". */
  subsetEnabled?: boolean;
  title?: string;
  experienceBulletsById?: Record<string, string[]>;
  projectBulletsById?: Record<string, string[]>;
  /** When true, metrics and numbers in bullet points are wrapped in \textbf{}. */
  highlightMetrics?: boolean;
  /** When true, rows follow experienceIds/projectIds order instead of dates. */
  manualOrder?: boolean;
  /** Bullet text size level, see JAKE_ITEM_FONTS. */
  density?: number;
};

function jakePreambleLines(density = 0): string[] {
  const lines: string[] = [];
  const L = (t = "") => lines.push(t);
  // The Jake Gutierrez layout with tighter spacing: 10pt, 0.45in/0.35in
  // margins, compact headings. Bullet type can step down (`density`) so the
  // one-page fit keeps bullets before it cuts any.
  L(String.raw`%-------------------------`);
  L(String.raw`% Resume in LaTeX`);
  L(String.raw`% Author: Jake Gutierrez`);
  L(String.raw`% Based on: https://github.com/sb2nov/resume`);
  L(String.raw`% License: MIT`);
  L(String.raw`%-------------------------`);
  L();
  L(String.raw`\documentclass[letterpaper,10pt]{article}`);
  L();
  L(String.raw`\usepackage[letterpaper,top=0.35in,bottom=0.35in,left=0.45in,right=0.45in]{geometry}`);
  L(String.raw`\usepackage{latexsym}`);
  L(String.raw`\usepackage{titlesec}`);
  L(String.raw`\usepackage{marvosym}`);
  L(String.raw`\usepackage[usenames,dvipsnames]{color}`);
  L(String.raw`\usepackage{enumitem}`);
  L(String.raw`\usepackage[hidelinks]{hyperref}`);
  L(String.raw`\usepackage[english]{babel}`);
  L(String.raw`\usepackage{tabularx}`);
  L(String.raw`\usepackage{lmodern}`);
  L(String.raw`\ifdefined\pdfglyphtounicode`);
  L(String.raw`  \input{glyphtounicode}`);
  L(String.raw`\fi`);
  L();
  L(String.raw`\pagestyle{empty}`);
  L(String.raw`\urlstyle{same}`);
  L(String.raw`\raggedbottom`);
  L(String.raw`\raggedright`);
  L(String.raw`\setlength{\tabcolsep}{0pt}`);
  L(String.raw`\setlength{\parindent}{0pt}`);
  L(String.raw`\setlength{\parskip}{0pt}`);
  L(String.raw`\renewcommand{\baselinestretch}{0.97}`);
  L(String.raw`\renewcommand{\arraystretch}{0.95}`);
  L();
  L(String.raw`\titleformat{\section}{\scshape\raggedright\large}{}{0em}{}[\color{black}\titlerule]`);
  L(String.raw`\titlespacing*{\section}{0pt}{4pt}{2pt}`);
  L();
  L(String.raw`% Machine-readable PDF for ATS parsers (pdfTeX only)`);
  L(String.raw`\ifdefined\pdfgentounicode`);
  L(String.raw`  \pdfgentounicode=1`);
  L(String.raw`\fi`);
  L();
  L(String.raw`\newcommand{\resumeItemFont}{${JAKE_ITEM_FONTS[Math.min(Math.max(density, 0), JAKE_ITEM_FONTS.length - 1)]}}`);
  L(String.raw`\newcommand{\resumeItem}[1]{`);
  L(String.raw`  \item {\resumeItemFont #1}`);
  L(String.raw`}`);
  L(String.raw`\newcommand{\resumeSubheading}[4]{`);
  L(String.raw`  \item \vspace{3pt}`);
  L(String.raw`  \begin{tabular*}{\linewidth}[t]{l@{\extracolsep{\fill}}r}`);
  L(String.raw`    \textbf{#1} & \small #2 \\`);
  L(String.raw`    \textit{\small #3} & \textit{\small #4} \\`);
  L(String.raw`  \end{tabular*}`);
  L(String.raw`  \vspace{-5pt}`);
  L(String.raw`}`);
  L(String.raw`\newcommand{\resumeProjectHeading}[2]{`);
  L(String.raw`  \item \vspace{2pt}`);
  L(String.raw`  \begin{tabular*}{\linewidth}[t]{l@{\extracolsep{\fill}}r}`);
  L(String.raw`    \small #1 & \textit{\small #2} \\`);
  L(String.raw`  \end{tabular*}`);
  L(String.raw`  \par\vspace{-1pt}`);
  L(String.raw`}`);
  L(String.raw`\newcommand{\resumeSubHeadingListStart}{\begin{itemize}[leftmargin=0in, label={}, itemsep=1pt, topsep=0pt, parsep=0pt, partopsep=0pt]}`);
  L(String.raw`\newcommand{\resumeSubHeadingListEnd}{\end{itemize}\vspace{-2pt}}`);
  L(String.raw`\newcommand{\resumeItemListStart}{\begin{itemize}[leftmargin=0.20in, label=\textbullet, itemsep=0pt, topsep=2pt, parsep=0pt, partopsep=0pt]}`);
  L(String.raw`\newcommand{\resumeItemListEnd}{\end{itemize}\vspace{-1pt}}`);
  return lines;
}

export function renderJakeParts(args: JakeRenderArgs): ResumeTexParts {
  const {
    profile,
    experienceIds = [],
    projectIds = [],
    subsetEnabled = false,
    experienceBulletsById = {},
    projectBulletsById = {},
    highlightMetrics = false,
  } = args;

  const manualOrder = args.manualOrder ?? false;
  let exp = resumeFilteredExperience(
    profile,
    subsetEnabled,
    experienceIds,
    manualOrder,
  );
  let proj = resumeFilteredProjects(profile, subsetEnabled, projectIds, manualOrder);
  if (!manualOrder) {
    exp = [...exp].sort((a, b) => experienceSortKey(b) - experienceSortKey(a));
    proj = [...proj].sort((a, b) => projectSortKey(b) - projectSortKey(a));
  }

  const contactParts: string[] = [];
  if ((profile.phone ?? "").trim()) contactParts.push(latexEscape(profile.phone ?? ""));
  if ((profile.email ?? "").trim()) {
    const email = (profile.email ?? "").trim();
    contactParts.push(
      String.raw`\href{mailto:${latexEscape(email)}}{${latexEscape(email)}}`
    );
  }
  const linkParts: string[] = [];
  const linkLabels: string[] = [];
  for (const link of profile.links.slice(0, 3)) {
    const url = normalizeUrl(link.url);
    if (!url) continue;
    const label = (link.label || link.url).trim();
    linkLabels.push(label);
    linkParts.push(
      String.raw`\href{${latexEscape(url)}}{${latexEscape(label)}}`
    );
  }
  // The city goes in only while the contact line still fits on one line: a
  // second line costs a bullet further down the page.
  const location = (profile.location ?? "").trim();
  const visible = [profile.phone, profile.email, location, ...linkLabels].map((t) => (t ?? "").trim()).filter(Boolean);
  if (location && visible.join(" | ").length <= CONTACT_LINE_CHARS) {
    contactParts.push(latexEscape(location));
  }
  contactParts.push(...linkParts);

  const skillRows = profileSkillDisplayRows(profile);

  // A bullet with its own **bold** keeps exactly that emphasis; others get
  // their numbers bolded when highlightMetrics is on.
  const bulletTex = (b: string) => {
    const text = b.trim();
    if (text.includes("**")) return text.split(/\*\*(.+?)\*\*/).map((part, i) => (i % 2 ? String.raw`\textbf{${latexEscape(part)}}` : latexEscape(part))).join("");
    return highlightMetrics ? latexBullet(text) : latexEscape(text);
  };

  let education = "";
  if (profile.education.length > 0) {
    const eduLines: string[] = [String.raw`\resumeSubHeadingListStart`];
    for (const ed of profile.education) {
      eduLines.push(String.raw`  \resumeSubheading`);
      eduLines.push(String.raw`    {${latexEscape(ed.school)}}{${latexEscape(ed.location ?? "")}}`);
      // A degree shows when it ends (graduation), not the whole span.
      eduLines.push(String.raw`    {${latexEscape(ed.degree ?? "")}}{${latexEscape((ed.end || ed.start || "").trim())}}`);
      const details = ed.details.map((d) => d.trim()).filter(Boolean);
      if (details.length > 0) {
        eduLines.push(String.raw`  \vspace{3pt}`);
        eduLines.push(""); // a paragraph break, so the line doesn't start with a space
        eduLines.push(String.raw`  {\small ${details.map(inlineMarkup).join(String.raw` \\ `)}\par}`);
      }
    }
    eduLines.push(String.raw`\resumeSubHeadingListEnd`);
    education = eduLines.join("\n");
  }

  let experienceItems = "";
  let experience = "";
  if (exp.length > 0) {
    const itemLines: string[] = [];
    for (const e of exp) {
      itemLines.push(String.raw`  \resumeSubheading`);
      itemLines.push(String.raw`    {${latexEscape(e.company)}}{${latexEscape(e.location ?? "")}}`);
      itemLines.push(String.raw`    {${latexEscape(e.title)}}{${latexEscape(dateRange(e.start, e.end))}}`);
      const bullets = experienceBulletsById[e.id] ?? e.bullets;
      if (bullets.length > 0) {
        itemLines.push(String.raw`  \resumeItemListStart`);
        for (const b of bullets) itemLines.push(`    \\resumeItem{${bulletTex(b)}}`);
        itemLines.push(String.raw`  \resumeItemListEnd`);
      }
      itemLines.push("");
    }
    experienceItems = itemLines.join("\n").replace(/\n$/, "");
    experience = `${String.raw`\resumeSubHeadingListStart`}\n${itemLines.join("\n")}${String.raw`\resumeSubHeadingListEnd`}`;
  }

  let projectItems = "";
  let projects = "";
  if (proj.length > 0) {
    const itemLines: string[] = [];
    for (const p of proj) {
      const tech = latexEscape(p.tech.join(", "));
      const url = p.link?.trim() ? normalizeUrl(p.link) : "";
      const left = [
        String.raw`\textbf{${latexEscape(p.name)}}`,
        tech ? String.raw`\textit{${tech}}` : "",
        url ? String.raw`\href{${latexEscape(url)}}{\underline{${linkLabel(url)}}}` : "",
      ].filter(Boolean).join(" $|$ ");
      itemLines.push(String.raw`  \resumeProjectHeading`);
      itemLines.push(String.raw`    {${left}}{${latexEscape(dateRange(p.start, p.end))}}`);
      const bullets = projectBulletsById[p.id] ?? p.bullets;
      if (bullets.length > 0) {
        itemLines.push(String.raw`  \resumeItemListStart`);
        for (const b of bullets) itemLines.push(`    \\resumeItem{${bulletTex(b)}}`);
        itemLines.push(String.raw`  \resumeItemListEnd`);
      }
      itemLines.push("");
    }
    projectItems = itemLines.join("\n").replace(/\n$/, "");
    projects = `${String.raw`\resumeSubHeadingListStart`}\n${itemLines.join("\n")}${String.raw`\resumeSubHeadingListEnd`}`;
  }

  const skills = skillRows.length > 0
    ? `${String.raw`{\small`}\n${skillRows.map((row) => `  ${row.label ? String.raw`\textbf{${latexEscape(row.label)}:} ` : ""}${latexEscape(row.line)}`).join(" \\\\\n")}\n${String.raw`\par}`}`
    : "";

  const achievementList = achievementLines(profile);
  const achievements = achievementList.length > 0
    ? `${String.raw`{\small`}\n${achievementList.map((l) => `  ${l}`).join(" \\\\\n")}\n${String.raw`\par}`}`
    : "";

  return {
    name: latexEscape(profile.name || "Your Name"),
    contact: joinWithBars(contactParts),
    summary: (profile.summary ?? "").trim() ? latexEscape(profile.summary!.trim()) : "",
    education,
    experience,
    experienceItems,
    projects,
    projectItems,
    skills,
    achievements,
  };
}

/** Jake template source with {{...}} placeholders so custom spacing/macros keep profile & Customize entries synced. */
export function renderJakeTokenizedSource(profile?: Pick<Profile, "education" | "experience" | "projects" | "skills" | "skillCategories" | "achievements">): string {
  const lines = [...jakePreambleLines(0), "", String.raw`\begin{document}`, ""];
  const L = (t = "") => lines.push(t);
  L(String.raw`% Live placeholders below (use the token chips above to insert)`);
  L(String.raw`% pull directly from your Profile and Customize edits. Edit \titlespacing* above or add \vspace{6pt} between sections freely.`);
  L(String.raw`{\centering`);
  L(String.raw`  {\fontsize{20}{22}\selectfont \textbf{\scshape {{NAME}}}\par}`);
  L(String.raw`  \vspace{2pt}`);
  L(String.raw`  {\small {{CONTACT}}\par}`);
  L(String.raw`}`);
  L(String.raw`\vspace{-2pt}`);
  L();
  if (!profile || profile.education.length > 0) {
    L(String.raw`\section{Education}`);
    L("{{EDUCATION}}");
    L();
  }
  L(String.raw`\section{Experience}`);
  L("{{EXPERIENCE}}");
  L();
  if (!profile || profile.projects.length > 0) {
    L(String.raw`\section{Projects}`);
    L("{{PROJECTS}}");
    L();
  }
  if (!profile || profileSkillDisplayRows(profile as Profile).length > 0) {
    L(String.raw`\section{Technical Skills}`);
    L("{{SKILLS}}");
    L();
  }
  if (profile && achievementLines(profile).length > 0) {
    L(String.raw`\section{Achievements}`);
    L("{{ACHIEVEMENTS}}");
    L();
  }
  L(String.raw`\end{document}`);
  L("");
  return lines.join("\n");
}

export function renderJakeResumeTex(args: JakeRenderArgs) {
  const parts = renderJakeParts(args);
  const lines = [...jakePreambleLines(args.density ?? 0), "", String.raw`\begin{document}`, ""];
  const L = (t = "") => lines.push(t);

  // ----------HEADING----------
  L(String.raw`{\centering`);
  L(String.raw`  {\fontsize{20}{22}\selectfont \textbf{\scshape ${parts.name}}\par}`);
  L(String.raw`  \vspace{2pt}`);
  if (parts.contact) L(String.raw`  {\small ${parts.contact}\par}`);
  L(String.raw`}`);
  L(String.raw`\vspace{-2pt}`);
  L();

  if (parts.education) {
    L(String.raw`\section{Education}`);
    L(parts.education);
    L();
  }
  if (parts.experience) {
    L(String.raw`\section{Experience}`);
    L(parts.experience);
    L();
  }
  if (parts.projects) {
    L(String.raw`\section{Projects}`);
    L(parts.projects);
    L();
  }
  if (parts.skills) {
    L(String.raw`\section{Technical Skills}`);
    L(parts.skills);
    L();
  }
  if (parts.achievements) {
    L(String.raw`\section{Achievements}`);
    L(parts.achievements);
    L();
  }

  lines.push(String.raw`\end{document}`);
  lines.push("");

  return lines.join("\n");
}
