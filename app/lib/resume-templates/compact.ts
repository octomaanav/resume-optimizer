/**
 * "Compact" — 9pt, tight margins, minimal vertical rhythm. For people with
 * more content than fits a roomier layout. Still one column and ATS-parsable.
 */
import type { Profile } from "../profile-model";
import { profileSkillDisplayRows } from "../profile-skills";
import {
  achievementLines,
  ATS_UNICODE_PREAMBLE,
  renderEntryParts,
  type EntryTemplateStyle,
  type ResumeRenderArgs,
} from "./shared";

export const COMPACT_ENTRY_STYLE: EntryTemplateStyle = {
  contactSeparator: String.raw` $\cdot$ `,
  maxLinks: 4,
  wrapSmallBody: true,
  skillRowEnd: String.raw` \\`,
  achievementJoin: String.raw` \\ `,
};

function compactPreamble(): string[] {
  const L: string[] = [];
  const p = (s = "") => L.push(s);
  p(String.raw`% Compact — dense single column for content-heavy resumes.`);
  p(String.raw`\documentclass[letterpaper,9pt]{extarticle}`);
  p();
  p(String.raw`\usepackage[T1]{fontenc}`);
  p(String.raw`\usepackage[margin=0.4in]{geometry}`);
  p(String.raw`\usepackage{titlesec}`);
  p(String.raw`\usepackage{enumitem}`);
  p(String.raw`\usepackage[hidelinks]{hyperref}`);
  p(String.raw`\usepackage{tabularx}`);
  ATS_UNICODE_PREAMBLE.forEach(p);
  p();
  p(String.raw`\pagestyle{empty}`);
  p(String.raw`\setlength{\parindent}{0pt}`);
  p(String.raw`\raggedright`);
  p();
  p(String.raw`\titleformat{\section}{\normalsize\bfseries\uppercase}{}{0em}{}`);
  p(String.raw`  [\vspace{-7pt}\rule{\linewidth}{0.5pt}]`);
  p(String.raw`\titlespacing*{\section}{0pt}{7pt}{3pt}`);
  p();
  p(String.raw`\newcommand{\entry}[4]{%`);
  p(String.raw`  \begin{tabularx}{\linewidth}{@{}Xr@{}}`);
  p(String.raw`    \textbf{#1}\ \textnormal{\small #3} & \small #2\ \textit{#4} \\`);
  p(String.raw`  \end{tabularx}}`);
  p();
  p(String.raw`\newcommand{\bullets}{\begin{itemize}[leftmargin=1.1em,itemsep=0pt,topsep=1pt,parsep=0pt]}`);
  p(String.raw`\newcommand{\bulletsend}{\end{itemize}\vspace{2pt}}`);
  return L;
}

export function renderCompactTokenizedSource(profile?: Profile): string {
  const L = [...compactPreamble(), "", String.raw`\begin{document}`, ""];
  const p = (s = "") => L.push(s);
  p(String.raw`% Live placeholders below (use the token chips above to insert)`);
  p(String.raw`% pull directly from your Profile and Customize edits. Edit \titlespacing* or add \vspace{6pt} freely.`);
  p(String.raw`\begin{center}`);
  p(String.raw`  {\LARGE\bfseries {{NAME}}}\\[2pt]`);
  p(String.raw`  {\small {{CONTACT}}}`);
  p(String.raw`\end{center}`);
  p(String.raw`\vspace{-4pt}`);
  p();
  if (profile?.summary?.trim()) {
    p(String.raw`\section{Summary}`);
    p("{{SUMMARY}}");
    p();
  }
  p(String.raw`\section{Experience}`);
  p("{{EXPERIENCE}}");
  p();
  if (!profile || profile.projects.length > 0) {
    p(String.raw`\section{Projects}`);
    p("{{PROJECTS}}");
    p();
  }
  if (!profile || profile.education.length > 0) {
    p(String.raw`\section{Education}`);
    p("{{EDUCATION}}");
    p();
  }
  if (!profile || profileSkillDisplayRows(profile).length > 0) {
    p(String.raw`\section{Skills}`);
    p("{{SKILLS}}");
    p();
  }
  if (profile && achievementLines(profile).length > 0) {
    p(String.raw`\section{Achievements}`);
    p("{{ACHIEVEMENTS}}");
    p();
  }
  p(String.raw`\end{document}`);
  return L.join("\n");
}

export function renderCompactResumeTex(args: ResumeRenderArgs): string {
  const parts = renderEntryParts(args, COMPACT_ENTRY_STYLE);
  const L = [...compactPreamble(), "", String.raw`\begin{document}`, ""];
  const p = (s = "") => L.push(s);

  p(String.raw`\begin{center}`);
  p(String.raw`  {\LARGE\bfseries ${parts.name}}\\[2pt]`);
  if (parts.contact) p(String.raw`  {\small ${parts.contact}}`);
  p(String.raw`\end{center}`);
  p(String.raw`\vspace{-4pt}`);
  p();

  if (parts.summary) {
    p(String.raw`\section{Summary}`);
    p(parts.summary);
    p();
  }
  if (parts.experience) {
    p(String.raw`\section{Experience}`);
    p(parts.experience);
    p();
  }
  if (parts.projects) {
    p(String.raw`\section{Projects}`);
    p(parts.projects);
    p();
  }
  if (parts.education) {
    p(String.raw`\section{Education}`);
    p(parts.education);
    p();
  }
  if (parts.skills) {
    p(String.raw`\section{Skills}`);
    p(parts.skills);
    p();
  }
  if (parts.achievements) {
    p(String.raw`\section{Achievements}`);
    p(parts.achievements);
    p();
  }

  p(String.raw`\end{document}`);
  return L.join("\n");
}
