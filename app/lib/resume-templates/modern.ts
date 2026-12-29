/**
 * "Modern" — sans-serif, left-aligned name with a coloured rule, section
 * headings underlined in the accent colour. Single column and ATS-parsable.
 */
import {
  achievementLines,
  ATS_UNICODE_PREAMBLE,
  hrefTex,
  joinNonEmpty,
  latexEscape,
  prepareResume,
  type ResumeRenderArgs,
} from "./shared";

export function renderModernResumeTex(args: ResumeRenderArgs): string {
  const r = prepareResume(args);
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
  p();
  p(String.raw`\begin{document}`);
  p();

  // ── Header ──
  p(String.raw`{\Huge\bfseries ${latexEscape(r.profile.name || "Your Name")}}`);
  p(String.raw`\vspace{2pt}`);
  p(String.raw`{\color{accent}\rule{\linewidth}{1.5pt}}`);
  p(String.raw`\vspace{4pt}`);

  const contact: string[] = [];
  if (r.phone) contact.push(latexEscape(r.phone));
  if (r.email) contact.push(hrefTex(`mailto:${r.email}`, r.email));
  if (r.location) contact.push(latexEscape(r.location));
  for (const l of r.links.slice(0, 4)) contact.push(hrefTex(l.url, l.label));
  if (contact.length) {
    p(String.raw`{\small ${contact.join(String.raw` \textbar\ `)}}`);
  }
  p();

  if (r.profile.summary?.trim()) {
    p(String.raw`\section{Summary}`);
    p(latexEscape(r.profile.summary.trim()));
    p();
  }

  if (r.experience.length) {
    p(String.raw`\section{Experience}`);
    for (const e of r.experience) {
      p(
        String.raw`\entry{${latexEscape(e.company)}}{${latexEscape(
          joinNonEmpty([e.start, e.end]),
        )}}{${latexEscape(e.title ?? "")}}{${latexEscape(e.location ?? "")}}`,
      );
      const bs = r.bulletsFor("experience", e.id, e.bullets);
      if (bs.length) {
        p(String.raw`\bullets`);
        for (const b of bs) p(String.raw`  \item ${r.bullet(b)}`);
        p(String.raw`\bulletsend`);
      }
    }
    p();
  }

  if (r.projects.length) {
    p(String.raw`\section{Projects}`);
    for (const pr of r.projects) {
      const name = pr.link
        ? hrefTex(pr.link, pr.name || "Project")
        : latexEscape(pr.name || "Project");
      const tech = (pr.tech ?? []).join(", ");
      p(
        String.raw`\entry{${name}}{${latexEscape(
          joinNonEmpty([pr.start, pr.end]),
        )}}{${latexEscape(tech)}}{${latexEscape(pr.role ?? "")}}`,
      );
      const bs = r.bulletsFor("project", pr.id, pr.bullets);
      if (bs.length) {
        p(String.raw`\bullets`);
        for (const b of bs) p(String.raw`  \item ${r.bullet(b)}`);
        p(String.raw`\bulletsend`);
      }
    }
    p();
  }

  if (r.profile.education.length) {
    p(String.raw`\section{Education}`);
    for (const ed of r.profile.education) {
      p(
        String.raw`\entry{${latexEscape(ed.school)}}{${latexEscape(
          joinNonEmpty([ed.start, ed.end]),
        )}}{${latexEscape(ed.degree ?? "")}}{${latexEscape(ed.location ?? "")}}`,
      );
      if (ed.details.length) {
        p(String.raw`\bullets`);
        for (const d of ed.details) p(String.raw`  \item ${latexEscape(d)}`);
        p(String.raw`\bulletsend`);
      }
    }
    p();
  }

  if (r.skillRows.length) {
    p(String.raw`\section{Skills}`);
    for (const row of r.skillRows) {
      p(
        String.raw`\textbf{${latexEscape(row.label)}:} ${latexEscape(
          row.line,
        )} \\[2pt]`,
      );
    }
    p();
  }

  const achievements = achievementLines(r.profile);
  if (achievements.length) {
    p(String.raw`\section{Achievements}`);
    p(String.raw`${achievements.join(String.raw` \\[2pt] `)}`);
    p();
  }

  p(String.raw`\end{document}`);
  return L.join("\n");
}
