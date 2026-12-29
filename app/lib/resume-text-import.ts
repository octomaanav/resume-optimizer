/**
 * Reads an uploaded résumé's text back onto the profile it was made from.
 *
 * An uploaded PDF can't be rewritten, so tailoring builds from the profile.
 * When someone edits their résumé outside TailR and uploads it, the profile
 * still holds the old wording. This finds each profile entry in the PDF's text
 * (by company or project name) and returns that entry's wording from the PDF
 * as résumé overrides, so tailoring starts from what the upload says.
 * Entries the profile doesn't have are left out: tailoring only uses profile
 * entries, and the fact guard checks rewrites against them.
 */
import type { ResumeOverrides } from "./document-schemas";
import type { Profile } from "./profile-model";

const BULLET = /^\s*[•●▪◦‣∙·*–—-]\s+/;
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const DATE = `(?:${MONTH}\\s+)?(?:19|20)\\d{2}`;
/** "May 2025 – Aug 2025", "Jan 2025 – Present", "Dec 2026", "2023 - 2024" at the end of a line. */
// Some PDFs (TailR's own Jake output among them) give the range's dash back as "•".
const TRAILING_DATES = new RegExp(`(?:^|\\s)(?:${DATE}\\s*(?:[–—•·-]+|to)\\s*(?:${DATE}|present|current|now)|${DATE})\\s*$`, "i");
const SECTION: Array<[RegExp, Section]> = [
  [/^(work |professional |relevant )?(experience|employment|work history)$/i, "experience"],
  [/^(personal |selected |academic )?projects?$/i, "projects"],
  [/^education$/i, "education"],
  [/^(technical |core )?skills( (&|and) (tools|technologies|interests))?$|^technologies$/i, "skills"],
];
const ACHIEVEMENTS_SECTION = /^(achievements?|awards?( (&|and) honou?rs)?|honou?rs( (&|and) awards?)?)$/i;
const OTHER_SECTION = /^(certifications?|publications?|leadership|activities|volunteer(ing)?|interests|summary|objective|profile|languages|coursework|involvement)( (&|and) [a-z]+)?$/i;

type Section = "experience" | "projects" | "education" | "skills" | "achievements" | "other";

export type ResumeTextWording = {
  overrides: ResumeOverrides;
  /** Profile entries found in the text, for telling the user what was read. */
  matched: { experience: number; projects: number; skills: boolean };
};

const norm = (s: string) =>
  s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9+#]+/g, " ").trim();

const endsWithDates = (line: string) => TRAILING_DATES.test(line);

function sectionOf(line: string): Section | null {
  const text = line.trim().replace(/:$/, "");
  if (text.length > 40) return null;
  for (const [re, section] of SECTION) if (re.test(text)) return section;
  if (ACHIEVEMENTS_SECTION.test(text)) return "achievements";
  return OTHER_SECTION.test(text) ? "other" : null;
}

/** The PDF's lines with each bullet's wrapped continuation lines joined back on. */
type Line = { text: string; bullet: boolean; section: Section };

function toLines(text: string): Line[] {
  const out: Line[] = [];
  let section: Section = "other";
  const raw = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  for (let i = 0; i < raw.length; i++) {
    const line = raw[i];
    const heading = sectionOf(line);
    if (heading) { section = heading; continue; }
    const bullet = BULLET.test(line);
    const prev = out[out.length - 1];
    // A wrapped bullet line: follows a bullet, isn't a bullet, and isn't an entry
    // header. Headers end with dates, or the line after them does ("Company" then
    // "Title  Dates"); a line that ends a sentence or starts mid-sentence is a wrap.
    const wraps = !endsWithDates(line) && !line.includes(" | ") &&
      (/[.;]$/.test(line) || /^[a-z0-9(%$]/.test(line) || !endsWithDates(raw[i + 1] ?? ""));
    if (!bullet && prev?.bullet && prev.section === section && wraps) {
      prev.text = prev.text.endsWith("-") && /^[a-z]/.test(line) ? prev.text.slice(0, -1) + line : `${prev.text} ${line}`;
      continue;
    }
    out.push({ text: bullet ? line.replace(BULLET, "") : line, bullet, section });
  }
  return out;
}

/** Index ranges of each entry in a section: a header line (or two) followed by bullets. */
function entryBlocks(lines: Line[], section: Section): Array<{ header: string[]; bullets: string[] }> {
  const blocks: Array<{ header: string[]; bullets: string[] }> = [];
  for (const line of lines) {
    if (line.section !== section) continue;
    const last = blocks[blocks.length - 1];
    if (line.bullet) {
      if (last) last.bullets.push(line.text);
      continue;
    }
    if (!last || last.bullets.length) blocks.push({ header: [line.text], bullets: [] });
    else last.header.push(line.text);
  }
  return blocks;
}

const stripDates = (line: string) => line.replace(TRAILING_DATES, "").trim();

/** How well a block's first header line names `name` (0 = not at all). */
function nameScore(headerLine: string, name: string): number {
  const h = norm(headerLine);
  const n = norm(name);
  if (!n) return 0;
  if (h === n) return 3;
  if (h.startsWith(`${n} `)) return 2;
  // "University at Buffalo – SUNY" in the PDF, "University at Buffalo - SUNY" in the profile.
  if (n.startsWith(`${h} `) || h.split(" ").slice(0, n.split(" ").length).join(" ") === n) return 1;
  return 0;
}

function claim<T extends { id: string }>(
  blocks: Array<{ header: string[]; bullets: string[] }>,
  entries: T[],
  score: (block: { header: string[] }, entry: T) => number,
): Map<string, { header: string[]; bullets: string[] }> {
  const pairs: Array<{ s: number; b: number; e: T }> = [];
  blocks.forEach((block, b) => entries.forEach((e) => {
    const s = score(block, e);
    if (s > 0) pairs.push({ s, b, e });
  }));
  pairs.sort((x, y) => y.s - x.s);
  const usedBlocks = new Set<number>();
  const found = new Map<string, { header: string[]; bullets: string[] }>();
  for (const { b, e } of pairs) {
    if (usedBlocks.has(b) || found.has(e.id)) continue;
    usedBlocks.add(b);
    found.set(e.id, blocks[b]);
  }
  return found;
}

/** The PDF's wording for every profile entry it contains. */
export function wordingFromResumeText(profile: Profile, text: string): ResumeTextWording {
  const lines = toLines(text);
  const overrides: ResumeOverrides = { experience: {}, projects: {}, education: {} };

  const jobs = claim(entryBlocks(lines, "experience"), profile.experience, (block, job) => {
    const company = nameScore(block.header[0], job.company);
    if (!company) return 0;
    // Two jobs at one company: the title on the next line decides.
    const titleLine = norm(stripDates(block.header[1] ?? block.header[0]));
    const title = norm(job.title);
    const titleHit = title && (titleLine.startsWith(title) || title.startsWith(titleLine)) ? 2 : 0;
    return company * 2 + titleHit;
  });
  for (const [id, block] of jobs) {
    if (!block.bullets.length) continue;
    const entry: ResumeOverrides["experience"][string] = { bullets: block.bullets };
    // Jake's layout: "Company   Location" then "Title   Dates".
    const title = block.header[1] && endsWithDates(block.header[1]) ? stripDates(block.header[1]) : "";
    if (title && title.length <= 120) entry.title = title;
    overrides.experience[id] = entry;
  }

  const projects = claim(entryBlocks(lines, "projects"), profile.projects, (block, project) =>
    nameScore(block.header[0].split("|")[0], project.name));
  for (const [id, block] of projects) {
    if (!block.bullets.length) continue;
    const entry: ResumeOverrides["projects"][string] = { bullets: block.bullets };
    // "Name | Tech, Tech | GitHub   Dates"
    const parts = stripDates(block.header[0]).split("|").map((p) => p.trim());
    const tech = (parts[1] ?? "").split(",").map((t) => t.trim()).filter(Boolean);
    if (tech.length >= 2) entry.tech = tech;
    overrides.projects[id] = entry;
  }

  const categories = lines
    .filter((l) => l.section === "skills")
    .map((l) => l.text.match(/^([^:]{2,40}):\s*(.+)$/))
    .filter((m): m is RegExpMatchArray => Boolean(m))
    .map((m, i) => ({ id: `upload_skills_${i}`, label: m[1].trim(), items: m[2].split(/,(?![^()]*\))/).map((s) => s.trim()).filter(Boolean) }))
    .filter((c) => c.items.length);
  if (categories.length) overrides.profileHeader = { skillCategories: categories };

  // PDF text has no bold, so the profile's own (bolded) Achievements win while
  // they say the same thing; the PDF's lines are used only when they differ.
  const achievements = lines.filter((l) => l.section === "achievements").map((l) => l.text).join("\n");
  const plain = (t: string) => norm(t.replace(/\*\*/g, ""));
  if (achievements && plain(achievements) !== plain(profile.achievements ?? "")) {
    overrides.profileHeader = { ...overrides.profileHeader, achievements };
  }

  return {
    overrides,
    matched: { experience: Object.keys(overrides.experience).length, projects: Object.keys(overrides.projects).length, skills: categories.length > 0 },
  };
}

/** A fingerprint of the profile entries the wording is keyed by, to know when to read again. */
export function profileEntryKey(profile: Pick<Profile, "experience" | "projects">): string {
  // Ids only, so typing in the profile doesn't trigger a read per keystroke.
  const text = [...profile.experience.map((e) => e.id), ...profile.projects.map((p) => p.id)].join("|");
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
