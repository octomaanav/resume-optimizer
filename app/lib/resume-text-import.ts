/**
 * Reads an uploaded résumé's text (Word, Google Docs, Canva, LaTeX, etc.) into:
 *  1. `parseResumeTextToProfile()` — standalone Profile parsed directly from
 *     the PDF so new roles, projects, education and skills are kept even when
 *     they differ completely from any older saved Profile or résumé.
 *  2. `wordingFromResumeText()` — overrides keyed against matching entries in
 *     an existing Profile when IDs should stay aligned.
 */
import type { ResumeOverrides } from "./document-schemas";
import { ProfileSchema, type Profile } from "./profile-model";

const BULLET = /^\s*(?:[•●▪◦‣∙·*–—-\uf0b7\uf0a7\uf0d8\u25cb\u25a0\u25a1\u25c6\u27a2]+|o(?=\s{2,}|\s+[A-Z]))\s+/;
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const DATE = `(?:${MONTH}\\s+)?(?:19|20)\\d{2}|(?:19|20)\\d{2}[-/](?:0?[1-9]|1[0-2])|(?:0?[1-9]|1[0-2])/(?:19|20)\\d{2}`;
/** "May 2025 – Aug 2025", "Jan 2025 – Present", "Dec 2026", "2023 - 2024" at the end of a line. */
// Some PDFs (TailR's own Jake output among them) give the range's dash back as "•".
const DATE_RANGE_CORE = `(?:${DATE})\\s*(?:[–—•·-]+|to)\\s*(?:${DATE}|present|current|now)|(?:${DATE})`;
const TRAILING_DATES = new RegExp(`(?:^|\\s|\\|)(?:${DATE_RANGE_CORE})\\s*$`, "i");
const INLINE_DATES = new RegExp(`(${DATE_RANGE_CORE})`, "i");

const SECTION: Array<[RegExp, Section]> = [
  [/^(work |professional |relevant |employment )?(experience|employment|work history|career history)$/i, "experience"],
  [/^(personal |selected |academic |technical |key )?projects?$/i, "projects"],
  [/^education( (&|and) training)?$/i, "education"],
  [/^(technical |core )?skills( (&|and) (tools|technologies|interests|competencies))?$|^technologies$|^core competencies$/i, "skills"],
  [/^(professional |executive |career )?(summary|objective|profile|about( me)?)$/i, "summary"],
];
const ACHIEVEMENTS_SECTION = /^(achievements?|awards?( (&|and) honou?rs)?|honou?rs( (&|and) awards?)?)$/i;
const OTHER_SECTION = /^(certifications?|publications?|leadership|activities|volunteer(ing)?|interests|languages|coursework|involvement|references)( (&|and) [a-z]+)?$/i;

type Section = "header" | "summary" | "experience" | "projects" | "education" | "skills" | "achievements" | "other";

export type ResumeTextWording = {
  overrides: ResumeOverrides;
  /** Profile entries found in the text, for telling the user what was read. */
  matched: { experience: number; projects: number; skills: boolean };
};

export type ParsedUploadProfile = {
  profile: Profile;
  matched: { experience: number; projects: number; education: number; skills: boolean };
};

const norm = (s: string) =>
  s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9+#]+/g, " ").trim();

const endsWithDates = (line: string) => TRAILING_DATES.test(line);

function cleanPdfLigatures(s: string): string {
  return s
    .replace(/\ufb01/g, "fi")
    .replace(/\ufb02/g, "fl")
    .replace(/\ufb00/g, "ff")
    .replace(/\ufb03/g, "ffi")
    .replace(/\ufb04/g, "ffl");
}

function sectionOf(line: string): Section | null {
  const text = line.trim().replace(/:$/, "").replace(/\s+/g, " ");
  if (text.length > 45) return null;
  for (const [re, section] of SECTION) if (re.test(text)) return section;
  if (ACHIEVEMENTS_SECTION.test(text)) return "achievements";
  return OTHER_SECTION.test(text) ? "other" : null;
}

/** The PDF's lines with each bullet's wrapped continuation lines joined back on. */
type Line = { text: string; bullet: boolean; section: Section };

function toLines(text: string): Line[] {
  const out: Line[] = [];
  let section: Section = "header";
  const raw = cleanPdfLigatures(text)
    .split(/\r?\n/)
    .map((l) => l.replace(/[\t\u00a0]+/g, "  ").trim())
    .filter(Boolean);
  for (let i = 0; i < raw.length; i++) {
    const line = raw[i];
    const heading = sectionOf(line);
    if (heading) {
      section = heading;
      continue;
    }
    const bullet = BULLET.test(line);
    const prev = out[out.length - 1];
    // Never join wrapped lines inside header or skills categories.
    const canWrap =
      section !== "header" &&
      section !== "skills" &&
      !bullet &&
      prev?.bullet &&
      prev.section === section &&
      !endsWithDates(line) &&
      !line.includes(" | ") &&
      !/\s{3,}/.test(line) &&
      (/[.;]$/.test(line) || /^[a-z0-9(%$]/.test(line) || !endsWithDates(raw[i + 1] ?? ""));
    if (canWrap) {
      prev.text = prev.text.endsWith("-") && /^[a-z]/.test(line) ? prev.text.slice(0, -1) + line : `${prev.text} ${line}`;
      continue;
    }
    const cleaned = bullet ? line.replace(BULLET, "").replace(/\s{2,}/g, " ").trim() : line;
    out.push({ text: cleaned, bullet, section });
  }
  return out;
}

/** Index ranges of each entry in a section: a header line (or more) followed by bullets. */
function entryBlocks(lines: Line[], section: Section): Array<{ header: string[]; bullets: string[] }> {
  const blocks: Array<{ header: string[]; bullets: string[] }> = [];
  for (const line of lines) {
    if (line.section !== section) continue;
    const last = blocks[blocks.length - 1];
    if (line.bullet) {
      if (last) last.bullets.push(line.text);
      else blocks.push({ header: [], bullets: [line.text] });
      continue;
    }
    // Start a new block once the previous block has bullets, or already has 2+ header lines
    // where the current line looks like a new entry header (tab-separated / dates).
    if (!last || last.bullets.length || (last.header.length >= 2 && (endsWithDates(line.text) || /\s{3,}/.test(line.text)))) {
      blocks.push({ header: [line.text], bullets: [] });
    } else {
      last.header.push(line.text);
    }
  }
  return blocks;
}

const stripDates = (line: string) => line.replace(TRAILING_DATES, "").trim().replace(/[|,–—-]+$/, "").trim();

function splitDateRange(raw: string): { start: string; end: string } {
  const m = raw.match(INLINE_DATES);
  if (!m) return { start: "", end: "" };
  const span = m[1].trim();
  const parts = span.split(/\s*(?:[–—•·]+|\s+-\s+|\s+to\s+)\s*/i).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) return { start: parts[0], end: parts[1] };
  return { start: span, end: "" };
}

/** Split left & right columns preserved by wide whitespace (`  ` / `   `) from PDF X coordinates or pipes. */
function splitColumns(line: string): string[] {
  const wide = line.split(/\s{2,}/).map((p) => p.trim()).filter(Boolean);
  if (wide.length > 1) return wide;
  return [line.trim()];
}

const looksLikeTitle = (s: string) =>
  /\b(engineer|developer|architect|intern|manager|director|lead|analyst|scientist|researcher|consultant|fellow|associate|specialist|coordinator|designer|founder|cto|vp|president|assistant|instructor|teaching)\b/i.test(
    s,
  );
const looksLikeLocation = (s: string) =>
  /^remote$/i.test(s.trim()) || /^[^,]{2,35},\s*(?:[A-Z]{2}|[A-Za-z\s]{3,25})$/.test(s.trim());
const looksLikeUrl = (s: string) =>
  /(?:https?:\/\/|(?:www\.)?(?:linkedin\.com|github\.com|gitlab\.com|devpost\.com|x\.com|twitter\.com)\/|[\w-]+\.(?:com|io|dev|org|net|ai|co)\/)/i.test(
    s,
  );

function stableUploadId(prefix: string, label: string, index: number): string {
  const slug = norm(label).replace(/\s+/g, "_").slice(0, 28) || "entry";
  return `${prefix}_${index}_${slug}`;
}

/** How well a block's first header line names `name` (0 = not at all). */
function nameScore(headerLine: string, name: string): number {
  const h = norm(headerLine);
  const n = norm(name);
  if (!n) return 0;
  if (h === n) return 3;
  if (h.startsWith(`${n} `)) return 2;
  // "State University – North Campus" in the PDF, "State University - North Campus" in the profile.
  if (n.startsWith(`${h} `) || h.split(" ").slice(0, n.split(" ").length).join(" ") === n) return 1;
  return 0;
}

function claim<T extends { id: string }>(
  blocks: Array<{ header: string[]; bullets: string[] }>,
  entries: T[],
  score: (block: { header: string[] }, entry: T) => number,
): Map<string, { header: string[]; bullets: string[] }> {
  const pairs: Array<{ s: number; b: number; e: T }> = [];
  blocks.forEach((block, b) =>
    entries.forEach((e) => {
      const s = score(block, e);
      if (s > 0) pairs.push({ s, b, e });
    }),
  );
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

function parseExperienceBlock(block: { header: string[]; bullets?: string[] }): {
  company: string;
  title: string;
  location: string;
  start: string;
  end: string;
  bullets: string[];
} {
  const lines = block.header.filter(Boolean);
  let start = "";
  let end = "";
  let location = "";
  const remaining: string[] = [];

  for (const raw of lines) {
    const dm = raw.match(INLINE_DATES);
    if (dm && (!start || endsWithDates(raw))) {
      const parsed = splitDateRange(raw);
      start = start || parsed.start;
      end = end || parsed.end;
    }
    const noDate = raw.replace(INLINE_DATES, "").trim().replace(/[|,\-–—]+$/, "").trim();
    if (!noDate) continue;
    const cols = splitColumns(noDate);
    const nonLoc: string[] = [];
    for (const part of cols) {
      if (!location && looksLikeLocation(part) && (cols.length > 1 || remaining.length >= 1)) {
        location = part;
      } else {
        nonLoc.push(part);
      }
    }
    if (nonLoc.length) remaining.push(nonLoc.join(" | "));
  }

  let company = "";
  let title = "";
  if (remaining.length >= 2) {
    const first = remaining[0];
    const second = remaining[1];
    // Classic Word order ("Senior Engineer\nAcme Corp") vs Jake order ("Acme Corp\nSenior Engineer")
    if (looksLikeTitle(first) && !looksLikeTitle(second)) {
      title = first;
      company = second;
    } else {
      company = first;
      title = second;
    }
  } else if (remaining.length === 1) {
    const line = remaining[0];
    const sep = line.split(/\s*(?:\||—|–|\s+at\s+)\s*/i).map((p) => p.trim()).filter(Boolean);
    if (sep.length >= 2) {
      if (looksLikeTitle(sep[0]) && !looksLikeTitle(sep[1])) {
        title = sep[0];
        company = sep[1];
      } else {
        company = sep[0];
        title = sep[1];
      }
    } else {
      company = line;
    }
  }

  return {
    company: company.slice(0, 140),
    title: title.slice(0, 140),
    location: location.slice(0, 100),
    start,
    end,
    bullets: block.bullets ?? [],
  };
}

function parseProjectBlock(block: { header: string[]; bullets?: string[] }): {
  name: string;
  role: string;
  tech: string[];
  link: string;
  start: string;
  end: string;
  bullets: string[];
} {
  const first = block.header[0] ?? "";
  const dates = splitDateRange(block.header.join(" "));
  const cleanHeader = stripDates(first);
  const parts = cleanHeader.split("|").map((p) => p.trim()).filter(Boolean);
  const cols = parts.length > 1 ? parts : splitColumns(cleanHeader);
  const name = (cols[0] ?? cleanHeader).slice(0, 140);
  let link = "";
  const techParts: string[] = [];
  for (const part of cols.slice(1)) {
    if (!link && looksLikeUrl(part)) link = /^https?:\/\//i.test(part) ? part : `https://${part}`;
    else if (!looksLikeLocation(part)) techParts.push(part);
  }
  const tech = techParts
    .join(", ")
    .split(/,(?![^()]*\))/)
    .map((t) => t.trim())
    .filter(Boolean);
  return {
    name,
    role: "",
    tech,
    link,
    start: dates.start,
    end: dates.end,
    bullets: block.bullets ?? [],
  };
}

function parseEducationBlock(block: { header: string[]; bullets: string[] }): {
  school: string;
  degree: string;
  location: string;
  start: string;
  end: string;
  details: string[];
} {
  const all = [...block.header, ...block.bullets];
  let start = "";
  let end = "";
  let location = "";
  const remaining: string[] = [];
  for (const raw of block.header) {
    const dm = raw.match(INLINE_DATES);
    if (dm && !start) {
      const d = splitDateRange(raw);
      start = d.start;
      end = d.end;
    }
    const noDate = raw.replace(INLINE_DATES, "").trim().replace(/[|,–—-]+$/, "").trim();
    if (!noDate) continue;
    const cols = splitColumns(noDate);
    const left: string[] = [];
    for (const c of cols) {
      if (!location && looksLikeLocation(c) && (cols.length > 1 || remaining.length >= 1)) location = c;
      else left.push(c);
    }
    if (left.length) remaining.push(left.join(", "));
  }
  const school = (remaining[0] ?? all[0] ?? "").slice(0, 140);
  const degree = (remaining[1] ?? "").slice(0, 160);
  const details = [...remaining.slice(2), ...block.bullets].filter(Boolean);
  return { school, degree, location, start, end, details };
}

function extractHeaderContact(headerLines: string[]): {
  name: string;
  email: string;
  phone: string;
  location: string;
  links: Array<{ label: string; url: string }>;
} {
  let name = "";
  let email = "";
  let phone = "";
  let location = "";
  const links: Array<{ label: string; url: string }> = [];
  const seenUrls = new Set<string>();

  for (const line of headerLines) {
    const emailMatch = line.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    if (emailMatch && !email) email = emailMatch[0];
    const phoneMatch = line.match(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b|\+\d[\d\s.-]{8,14}\d/);
    if (phoneMatch && !phone) phone = phoneMatch[0].trim();

    const segments = line.split(/\s*(?:\||•|·|\s{2,})\s*/).map((s) => s.trim()).filter(Boolean);
    for (const seg of segments) {
      if (/linkedin\.com\/in\//i.test(seg) || /github\.com\//i.test(seg) || /https?:\/\//i.test(seg) || /^www\.[\w-]+\./i.test(seg)) {
        const cleanUrl = seg.replace(/^[<(]+|[>),.;]+$/g, "");
        const url = /^https?:\/\//i.test(cleanUrl) ? cleanUrl : `https://${cleanUrl}`;
        if (!seenUrls.has(url.toLowerCase())) {
          seenUrls.add(url.toLowerCase());
          const label = /linkedin\.com/i.test(url) ? "LinkedIn" : /github\.com/i.test(url) ? "GitHub" : cleanUrl.replace(/^https?:\/\/(www\.)?/i, "");
          links.push({ label, url });
        }
      } else if (!location && !/@/.test(seg) && !phoneMatch?.[0]?.includes(seg) && looksLikeLocation(seg)) {
        location = seg;
      }
    }

    if (!name && !emailMatch && !phoneMatch && !looksLikeUrl(line) && !looksLikeLocation(line)) {
      const candidate = line.replace(/\s{2,}.*$/, "").trim();
      if (candidate.length >= 2 && candidate.length <= 60 && candidate.split(/\s+/).length <= 5) {
        name = candidate;
      }
    }
  }
  return { name, email, phone, location, links: links.slice(0, 5) };
}

function parseSkillLines(lines: Line[]): Array<{ id: string; label: string; items: string[] }> {
  const categories: Array<{ id: string; label: string; items: string[] }> = [];
  let idx = 0;
  for (const line of lines) {
    if (line.section !== "skills") continue;
    const text = line.text.replace(/\s{2,}/g, " ").trim();
    const labeled = text.match(/^([^:]{2,40}):\s*(.+)$/);
    if (labeled) {
      const items = labeled[2].split(/,(?![^()]*\))|\s*\|\s*|\s*•\s*/).map((s) => s.trim()).filter(Boolean);
      if (items.length) categories.push({ id: `upload_skills_${idx++}`, label: labeled[1].trim(), items });
    } else {
      const items = text.split(/,(?![^()]*\))|\s*\|\s*|\s*•\s*/).map((s) => s.trim()).filter(Boolean);
      if (items.length) categories.push({ id: `upload_skills_${idx++}`, label: categories.length === 0 ? "Skills" : `Skills ${idx}`, items });
    }
  }
  return categories;
}

/**
 * Parses an uploaded résumé's text into a complete standalone `Profile`
 * containing ONLY the roles, projects, education and skills present in the
 * uploaded PDF. Existing profile IDs are preserved only for entries that match;
 * old profile entries absent from the PDF are NOT carried over.
 */
export function parseResumeTextToProfile(text: string, fallbackProfile?: Profile): ParsedUploadProfile {
  const lines = toLines(text);
  const headerLines = lines.filter((l) => l.section === "header").map((l) => l.text);
  const contact = extractHeaderContact(headerLines);

  const summary = lines
    .filter((l) => l.section === "summary")
    .map((l) => l.text)
    .join(" ")
    .trim();

  const expBlocks = entryBlocks(lines, "experience");
  const projBlocks = entryBlocks(lines, "projects");
  const eduBlocks = entryBlocks(lines, "education");

  // Reuse existing profile IDs when the same company/title appears, so overrides/diffing stay clean.
  const matchedExp = fallbackProfile
    ? claim(expBlocks, fallbackProfile.experience, (block, job) => {
        const parsed = parseExperienceBlock(block);
        const companyHit = nameScore(parsed.company || block.header[0] || "", job.company) || nameScore(block.header.join(" "), job.company);
        if (!companyHit) return 0;
        const t1 = norm(parsed.title);
        const t2 = norm(job.title);
        const titleHit = t1 && t2 && (t1.startsWith(t2) || t2.startsWith(t1)) ? 2 : 0;
        return companyHit * 2 + titleHit;
      })
    : new Map();
  const blockToExpId = new Map<{ header: string[]; bullets: string[] }, string>();
  for (const [id, blk] of matchedExp) blockToExpId.set(blk, id);

  const usedExpIds = new Set<string>();
  const experience = expBlocks
    .map((blk, i) => {
      const p = parseExperienceBlock(blk);
      if (!p.company && !p.title && !p.bullets.length) return null;
      let id = blockToExpId.get(blk);
      if (!id || usedExpIds.has(id)) id = stableUploadId("upload_exp", p.company || p.title || "role", i);
      while (usedExpIds.has(id)) id += "_x";
      usedExpIds.add(id);
      return { id, company: p.company || "Company", title: p.title || "Role", location: p.location, start: p.start, end: p.end, type: "", bullets: p.bullets };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  const matchedProj = fallbackProfile
    ? claim(projBlocks, fallbackProfile.projects, (block, project) => {
        const parsed = parseProjectBlock(block);
        return nameScore(parsed.name || block.header[0]?.split("|")[0] || "", project.name);
      })
    : new Map();
  const blockToProjId = new Map<{ header: string[]; bullets: string[] }, string>();
  for (const [id, blk] of matchedProj) blockToProjId.set(blk, id);

  const usedProjIds = new Set<string>();
  const projects = projBlocks
    .map((blk, i) => {
      const p = parseProjectBlock(blk);
      if (!p.name && !p.bullets.length) return null;
      let id = blockToProjId.get(blk);
      if (!id || usedProjIds.has(id)) id = stableUploadId("upload_proj", p.name || "project", i);
      while (usedProjIds.has(id)) id += "_x";
      usedProjIds.add(id);
      return { id, role: p.role, name: p.name || "Project", link: p.link, location: "", start: p.start, end: p.end, tech: p.tech, bullets: p.bullets };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  const education = eduBlocks
    .map((blk, i) => {
      const e = parseEducationBlock(blk);
      if (!e.school && !e.degree) return null;
      return { id: stableUploadId("upload_edu", e.school || "school", i), ...e };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  const skillCategories = parseSkillLines(lines);
  const skills = skillCategories.flatMap((c) => c.items);
  const achievements = lines
    .filter((l) => l.section === "achievements")
    .map((l) => l.text)
    .join("\n")
    .slice(0, 2000);

  const profile = ProfileSchema.parse({
    name: contact.name || fallbackProfile?.name || "",
    email: contact.email || fallbackProfile?.email || "",
    phone: contact.phone || fallbackProfile?.phone || "",
    location: contact.location || fallbackProfile?.location || "",
    links: contact.links.length ? contact.links : fallbackProfile?.links ?? [],
    summary,
    achievements,
    skills,
    skillCategories,
    experience,
    projects,
    education,
  });

  return {
    profile,
    matched: {
      experience: experience.length,
      projects: projects.length,
      education: education.length,
      skills: skillCategories.length > 0,
    },
  };
}

/** The PDF's wording for every existing profile entry it contains (preserves matching entry IDs). */
export function wordingFromResumeText(profile: Profile, text: string): ResumeTextWording {
  const lines = toLines(text);
  const overrides: ResumeOverrides = { experience: {}, projects: {}, education: {} };

  const jobs = claim(entryBlocks(lines, "experience"), profile.experience, (block, job) => {
    const parsed = parseExperienceBlock(block);
    const company = nameScore(parsed.company || block.header[0] || "", job.company) || nameScore(block.header.join(" "), job.company);
    if (!company) return 0;
    const titleLine = norm(parsed.title || stripDates(block.header[1] ?? block.header[0] ?? ""));
    const title = norm(job.title);
    const titleHit = title && (titleLine.startsWith(title) || title.startsWith(titleLine)) ? 2 : 0;
    return company * 2 + titleHit;
  });
  for (const [id, block] of jobs) {
    if (!block.bullets.length) continue;
    const entry: ResumeOverrides["experience"][string] = { bullets: block.bullets };
    const parsed = parseExperienceBlock(block);
    const title = parsed.title || (block.header[1] && endsWithDates(block.header[1]) ? stripDates(block.header[1]) : "");
    if (title && title.length <= 120) entry.title = title;
    overrides.experience[id] = entry;
  }

  const projects = claim(entryBlocks(lines, "projects"), profile.projects, (block, project) =>
    nameScore((block.header[0] ?? "").split("|")[0] ?? "", project.name));
  for (const [id, block] of projects) {
    if (!block.bullets.length) continue;
    const entry: ResumeOverrides["projects"][string] = { bullets: block.bullets };
    const parts = stripDates(block.header[0] ?? "").split("|").map((p) => p.trim());
    const tech = (parts[1] ?? "").split(",").map((t) => t.trim()).filter(Boolean);
    if (tech.length >= 2) entry.tech = tech;
    overrides.projects[id] = entry;
  }

  const categories = parseSkillLines(lines);
  if (categories.length) overrides.profileHeader = { skillCategories: categories };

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
