/**
 * "Compact" — 9pt, tight margins, minimal vertical rhythm. For people with
 * more content than fits a roomier layout. Still one column and ATS-parsable.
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

export function renderCompactResumeTex(args: ResumeRenderArgs): string {
  const r = prepareResume(args);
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
  p();
  p(String.raw`\begin{document}`);
  p();

  p(String.raw`\begin{center}`);
  p(String.raw`  {\LARGE\bfseries ${latexEscape(r.profile.name || "Your Name")}}\\[2pt]`);
  const contact: string[] = [];
  if (r.phone) contact.push(latexEscape(r.phone));
  if (r.email) contact.push(hrefTex(`mailto:${r.email}`, r.email));
  if (r.location) contact.push(latexEscape(r.location));
  for (const l of r.links.slice(0, 4)) contact.push(hrefTex(l.url, l.label));
  if (contact.length) p(String.raw`  {\small ${contact.join(String.raw` $\cdot$ `)}}`);
  p(String.raw`\end{center}`);
  p(String.raw`\vspace{-4pt}`);
  p();

  if (r.profile.summary?.trim()) {
    p(String.raw`\section{Summary}`);
    p(String.raw`{\small ${latexEscape(r.profile.summary.trim())}}`);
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
      p(
        String.raw`\entry{${name}}{${latexEscape(
          joinNonEmpty([pr.start, pr.end]),
        )}}{${latexEscape((pr.tech ?? []).join(", "))}}{${latexEscape(pr.role ?? "")}}`,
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
      p(String.raw`\textbf{${latexEscape(row.label)}:} ${latexEscape(row.line)} \\`);
    }
    p();
  }

  const achievements = achievementLines(r.profile);
  if (achievements.length) {
    p(String.raw`\section{Achievements}`);
    p(String.raw`{\small ${achievements.join(String.raw` \\ `)}}`);
    p();
  }

  p(String.raw`\end{document}`);
  return L.join("\n");
}
