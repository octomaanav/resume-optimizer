/**
 * "Classic" — serif, centred header, small-caps section headings. The
 * traditional look that reads well for academic, research and finance roles.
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

export const CLASSIC_ENTRY_STYLE: EntryTemplateStyle = {
  contactSeparator: String.raw` $\cdot$ `,
  locationFirst: true,
  maxLinks: 3,
  skillRowEnd: String.raw` \\[2pt]`,
  achievementJoin: String.raw` \\[2pt] `,
};

function classicPreamble(): string[] {
  const L: string[] = [];
  const p = (s = "") => L.push(s);
  p(String.raw`% Classic — serif, centred header, small-caps sections.`);
  p(String.raw`\documentclass[letterpaper,11pt]{article}`);
  p();
  p(String.raw`\usepackage[T1]{fontenc}`);
  p(String.raw`\usepackage[margin=0.75in]{geometry}`);
  p(String.raw`\usepackage{charter}`);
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
  p(String.raw`\titleformat{\section}{\normalsize\scshape\centering}{}{0em}{}`);
  p(String.raw`  [\vspace{-7pt}\rule{\linewidth}{0.4pt}]`);
  p(String.raw`\titlespacing*{\section}{0pt}{12pt}{6pt}`);
  p();
  p(String.raw`\newcommand{\entry}[4]{%`);
  p(String.raw`  \begin{tabularx}{\linewidth}{@{}Xr@{}}`);
  p(String.raw`    \textbf{#1} & #2 \\`);
  p(String.raw`    \textit{#3} & \textit{#4} \\`);
  p(String.raw`  \end{tabularx}\vspace{2pt}}`);
  p();
  p(String.raw`\newcommand{\bullets}{\begin{itemize}[leftmargin=1.5em,itemsep=1pt,topsep=2pt,parsep=0pt]}`);
  p(String.raw`\newcommand{\bulletsend}{\end{itemize}\vspace{4pt}}`);
  return L;
}

export function renderClassicTokenizedSource(profile?: Profile): string {
  const L = [...classicPreamble(), "", String.raw`\begin{document}`, ""];
  const p = (s = "") => L.push(s);
  p(String.raw`% Live placeholders below (use the token chips above to insert)`);
  p(String.raw`% pull directly from your Profile and Customize edits. Edit \titlespacing* or add \vspace{6pt} freely.`);
  p(String.raw`\begin{center}`);
  p(String.raw`  {\LARGE\scshape {{NAME}}}\\[4pt]`);
  p(String.raw`  {\small {{CONTACT}}}`);
  p(String.raw`\end{center}`);
  p();
  if (profile?.summary?.trim()) {
    p(String.raw`\section{Summary}`);
    p("{{SUMMARY}}");
    p();
  }
  if (!profile || profile.education.length > 0) {
    p(String.raw`\section{Education}`);
    p("{{EDUCATION}}");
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

export function renderClassicResumeTex(args: ResumeRenderArgs): string {
  const parts = renderEntryParts(args, CLASSIC_ENTRY_STYLE);
  const L = [...classicPreamble(), "", String.raw`\begin{document}`, ""];
  const p = (s = "") => L.push(s);

  p(String.raw`\begin{center}`);
  p(String.raw`  {\LARGE\scshape ${parts.name}}\\[4pt]`);
  if (parts.contact) p(String.raw`  {\small ${parts.contact}}`);
  p(String.raw`\end{center}`);
  p();

  if (parts.summary) {
    p(String.raw`\section{Summary}`);
    p(parts.summary);
    p();
  }
  if (parts.education) {
    p(String.raw`\section{Education}`);
    p(parts.education);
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
