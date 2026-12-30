/**
 * "Modern" — sans-serif, left-aligned name with a coloured rule, section
 * headings underlined in the accent colour. Single column and ATS-parsable.
 */
import type { Profile } from "../profile-model";
import {
  achievementLines,
  ATS_UNICODE_PREAMBLE,
  renderEntryParts,
  type EntryTemplateStyle,
  type ResumeRenderArgs,
} from "./shared";
import { profileSkillDisplayRows } from "../profile-skills";

export const MODERN_ENTRY_STYLE: EntryTemplateStyle = {
  contactSeparator: String.raw` \textbar\ `,
  maxLinks: 4,
  skillRowEnd: String.raw` \\[2pt]`,
  achievementJoin: String.raw` \\[2pt] `,
};

function modernPreamble(): string[] {
  const L: string[] = [];
  const p = (s = "") => L.push(s);
  p(String.raw`% Modern — single column, sans-serif, accent rules.`);
  p(String.raw`\documentclass[letterpaper,10pt]{article}`);
  p();
  p(String.raw`\usepackage[T1]{fontenc}`);
  p(String.raw`\usepackage[margin=0.5in]{geometry}`);
  p(String.raw`\usepackage{helvet}`);
  p(String.raw`\renewcommand{\familydefault}{\sfdefault}`);
  p(String.raw`\usepackage{titlesec}`);
  p(String.raw`\usepackage{enumitem}`);
  p(String.raw`\usepackage{xcolor}`);
  p(String.raw`\usepackage[hidelinks]{hyperref}`);
  p(String.raw`\usepackage{tabularx}`);
  ATS_UNICODE_PREAMBLE.forEach(p);
  p();
  p(String.raw`\definecolor{accent}{HTML}{1F4E79}`);
  p(String.raw`\pagestyle{empty}`);
  p(String.raw`\setlength{\parindent}{0pt}`);
  p(String.raw`\raggedright`);
  p();
  p(String.raw`\titleformat{\section}`);
  p(String.raw`  {\normalfont\large\bfseries\color{accent}}{}{0em}{}`);
  p(String.raw`  [\vspace{-6pt}{\color{accent}\rule{\linewidth}{0.8pt}}]`);
  p(String.raw`\titlespacing*{\section}{0pt}{10pt}{6pt}`);
  p();
  p(String.raw`\newcommand{\entry}[4]{%`);
  p(String.raw`  \begin{tabularx}{\linewidth}{@{}Xr@{}}`);
  p(String.raw`    \textbf{#1} & \textbf{#2} \\`);
  p(String.raw`    \textit{\small #3} & \textit{\small #4} \\`);
  p(String.raw`  \end{tabularx}\vspace{2pt}}`);
  p();
  p(String.raw`\newcommand{\bullets}{\begin{itemize}[leftmargin=1.4em,itemsep=1pt,topsep=2pt,parsep=0pt]}`);
  p(String.raw`\newcommand{\bulletsend}{\end{itemize}\vspace{4pt}}`);
  return L;
}

export function renderModernTokenizedSource(profile?: Profile): string {
  const L = [...modernPreamble(), "", String.raw`\begin{document}`, ""];
  const p = (s = "") => L.push(s);
  p(String.raw`% Live placeholders below (use the token chips above to insert)`);
  p(String.raw`% pull directly from your Profile and Customize edits. Edit \titlespacing* or add \vspace{6pt} freely.`);
  p(String.raw`{\Huge\bfseries {{NAME}}}`);
  p(String.raw`\vspace{2pt}`);
  p(String.raw`{\color{accent}\rule{\linewidth}{1.5pt}}`);
  p(String.raw`\vspace{4pt}`);
  p(String.raw`{\small {{CONTACT}}}`);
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

export function renderModernResumeTex(args: ResumeRenderArgs): string {
  const parts = renderEntryParts(args, MODERN_ENTRY_STYLE);
  const L = [...modernPreamble(), "", String.raw`\begin{document}`, ""];
  const p = (s = "") => L.push(s);

  p(String.raw`{\Huge\bfseries ${parts.name}}`);
  p(String.raw`\vspace{2pt}`);
  p(String.raw`{\color{accent}\rule{\linewidth}{1.5pt}}`);
  p(String.raw`\vspace{4pt}`);
  if (parts.contact) p(String.raw`{\small ${parts.contact}}`);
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
