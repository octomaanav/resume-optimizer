import { latexEscape } from "./jake-latex";
import type { Profile } from "./profile-model";

/** Markdown emphasis and headings out; a letter is plain prose. */
const plain = (text: string) => text.replace(/\*\*(.+?)\*\*|__(.+?)__/g, "$1$2").replace(/^#{1,6}\s+/gm, "").trim();

/**
 * A one-page letter: the candidate's name and contact line, the date, then the
 * letter as written (paragraphs kept, line breaks kept inside the sign-off).
 * Every piece of user text is escaped, so it compiles as a trusted template.
 */
export function renderCoverLetterTex(profile: Pick<Profile, "name" | "email" | "phone" | "location" | "links">, letter: string, date = new Date()): string {
  const contact = [profile.phone, profile.email, profile.location, ...(profile.links ?? []).map((l) => l.url.replace(/^https?:\/\/(www\.)?/, ""))]
    .map((part) => (part ?? "").trim()).filter(Boolean).map(latexEscape).join(" \\textbar{} ");
  const paragraphs = plain(letter).split(/\n\s*\n/).map((p) =>
    p.split("\n").map((line) => latexEscape(line.trim())).filter(Boolean).join(" \\\\\n"));
  const when = date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  return String.raw`\documentclass[letterpaper,11pt]{article}
\usepackage[T1]{fontenc}
\usepackage[margin=1in]{geometry}
\usepackage[hidelinks]{hyperref}
\ifdefined\pdfgentounicode
  \pdfgentounicode=1
\fi
\pagestyle{empty}
\setlength{\parindent}{0pt}
\setlength{\parskip}{10pt}
\raggedright
\begin{document}
{\LARGE\bfseries ${latexEscape(profile.name || "")}}\\[2pt]
{\small ${contact}}

\vspace{6pt}
${latexEscape(when)}

${paragraphs.join("\n\n")}
\end{document}
`;
}

/** "Manav Sharma" → "Manav_Sharma_Cover_Letter.pdf". */
export function coverLetterFilename(name: string) {
  const base = (name ?? "").normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "_");
  return `${base ? `${base}_` : ""}Cover_Letter.pdf`;
}
