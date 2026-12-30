/**
 * Resume template registry.
 *
 * Adding a template means writing a renderer with the ResumeRenderArgs
 * signature and adding one entry here — the schema, pickers and PDF routes all
 * read from this list rather than hardcoding ids.
 */
import { renderJakeResumeTex } from "../jake-latex";
import { renderClassicResumeTex } from "./classic";
import { renderCompactResumeTex } from "./compact";
import { renderModernResumeTex } from "./modern";
import type { ResumeRenderArgs } from "./shared";

export type { ResumeRenderArgs } from "./shared";
export {
  hasTemplateTokens,
  renderTokenizedTemplate,
  resolveCustomLatex,
  TEMPLATE_TOKENS,
} from "./custom";

export const RESUME_TEMPLATE_IDS = [
  "jake",
  "modern",
  "compact",
  "classic",
] as const;

export type ResumeTemplateId = (typeof RESUME_TEMPLATE_IDS)[number];

export type ResumeTemplateMeta = {
  id: ResumeTemplateId;
  label: string;
  blurb: string;
  /** Short "best for" hint shown under the name in the picker. */
  bestFor: string;
  render: (args: ResumeRenderArgs) => string;
};

export const RESUME_TEMPLATES: readonly ResumeTemplateMeta[] = [
  {
    id: "jake",
    label: "Jake",
    blurb:
      "The widely-used Jake Gutierrez layout. Small-caps section rules, tight spacing, serif body.",
    bestFor: "Software roles, the safe default",
    render: renderJakeResumeTex,
  },
  {
    id: "modern",
    label: "Modern",
    blurb:
      "Sans-serif with a coloured rule under your name and accent section headings. Roomier than Jake.",
    bestFor: "Product, design-adjacent and startup roles",
    render: renderModernResumeTex,
  },
  {
    id: "compact",
    label: "Compact",
    blurb:
      "9pt type and half-inch margins. Fits noticeably more on one page without dropping entries.",
    bestFor: "Long histories that must stay one page",
    render: renderCompactResumeTex,
  },
  {
    id: "classic",
    label: "Classic",
    blurb:
      "Serif with a centred header and small-caps sections. Education leads, ahead of experience.",
    bestFor: "Academic, research and finance roles",
    render: renderClassicResumeTex,
  },
];

const BY_ID = new Map(RESUME_TEMPLATES.map((t) => [t.id, t]));

export function isResumeTemplateId(v: unknown): v is ResumeTemplateId {
  return typeof v === "string" && BY_ID.has(v as ResumeTemplateId);
}

export function resumeTemplateMeta(id: string): ResumeTemplateMeta {
  return BY_ID.get(id as ResumeTemplateId) ?? RESUME_TEMPLATES[0];
}

/** Renders with the named template, falling back to Jake for unknown ids. */
export function renderResumeTex(
  templateId: string,
  args: ResumeRenderArgs,
): string {
  return resumeTemplateMeta(templateId).render(args);
}

/**
 * Starting point for `latexMode: "custom"`.
 *
 * A complete, compilable document rather than an empty box — an empty editor
 * gives no clue which packages the Tectonic compiler accepts, and a failed
 * first compile is a bad first experience.
 */
export const BLANK_LATEX_STARTER = String.raw`% Custom resume — edit freely.
% This document is compiled as-is; nothing from your profile is injected.
% Tectonic fetches packages on demand, so most CTAN packages work.

\documentclass[letterpaper,10pt]{article}

\usepackage[T1]{fontenc}
\usepackage[margin=0.6in]{geometry}
\usepackage{titlesec}
\usepackage{enumitem}
\usepackage[hidelinks]{hyperref}
\usepackage{tabularx}

% Makes the PDF text-extractable for applicant tracking systems.
\ifdefined\pdfgentounicode
  \pdfgentounicode=1
\fi

\pagestyle{empty}
\setlength{\parindent}{0pt}
\raggedright

\titleformat{\section}{\large\bfseries}{}{0em}{}[\vspace{-6pt}\rule{\linewidth}{0.6pt}]
\titlespacing*{\section}{0pt}{10pt}{6pt}

\newcommand{\entry}[4]{%
  \begin{tabularx}{\linewidth}{@{}Xr@{}}
    \textbf{#1} & #2 \\
    \textit{\small #3} & \textit{\small #4} \\
  \end{tabularx}\vspace{2pt}}

\begin{document}

\begin{center}
  {\LARGE\bfseries Your Name}\\[3pt]
  {\small your@email.com $\cdot$ (555) 555-5555 $\cdot$ City, ST}
\end{center}

\section{Experience}

\entry{Company}{Jan 2024 -- Present}{Job Title}{City, ST}
\begin{itemize}[leftmargin=1.4em,itemsep=1pt,topsep=2pt]
  \item Accomplished X as measured by Y by doing Z.
\end{itemize}

\section{Projects}

\entry{Project Name}{2024}{TypeScript, Postgres}{}
\begin{itemize}[leftmargin=1.4em,itemsep=1pt,topsep=2pt]
  \item What it does and what you built.
\end{itemize}

\section{Education}

\entry{University}{2022 -- 2026}{B.S. Computer Science}{City, ST}

\section{Skills}

\textbf{Languages:} TypeScript, Python \\[2pt]
\textbf{Tools:} Docker, Postgres

\end{document}
`;
