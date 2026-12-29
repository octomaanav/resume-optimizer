/**
 * Job-description section segmentation.
 *
 * A posting is mostly not about the job. The company blurb, benefits, and EEO
 * boilerplate carry product and legal nouns that read as skills but are useless
 * on a résumé — Uniswap's opening paragraph alone yields "liquidity", "wallet",
 * "Layer 2", "Ethereum" and "DEX", none of which the role actually asks for.
 *
 * Scoping extraction to requirement-bearing sections removes that noise without
 * a denylist. A denylist would be wrong here: for a protocol-engineering role
 * those same terms are exactly what belongs on the résumé. Position in the
 * posting is what distinguishes them, not the words themselves.
 */

export type SectionRelevance = "include" | "exclude" | "unknown";

export type JdSection = {
  heading: string;
  body: string;
  relevance: SectionRelevance;
};

/** Sections that state what the job needs or involves. */
const INCLUDE_PATTERNS: RegExp[] = [
  /^what (you'?ll|you will) (do|be doing|work on|build|own|need|bring)/,
  /^(what )?(we|we'?re|we are) (look|looking) for/,
  /^what (we|we'?re|we are) (look|looking) for/,
  /^what you('?ll)? (bring|need|have|do)/,
  /^(your |key |core |primary |main )?(responsibilities|duties|accountabilities)/,
  /^essential (functions|duties|skills)/,
  /^(job |position |role )?(description|summary|requirements|responsibilities|duties|qualifications)$/,
  /^(the |your |about (the |this |your )?)?(role|position|job|opportunity)$/,
  /^(in this role|your (role|impact|mission))/,
  /^day[-\s]?to[-\s]?day/,
  /^((basic|minimum|preferred|required|desired|additional|key|technical)\s+)*(qualifications|requirements|skills|experience|competencies)\b/,
  /^nice[-\s]to[-\s]haves?/,
  /^(bonus|plus(es)?)( points| if| skills)?\b/,
  /^must[-\s]haves?/,
  /^(preferred|desired|required)(,|$| (but|not)\b)/,
  /^(who you are|about you$|you are\b|you have\b|you might be|you may be)/,
  /^(our |the |your )?(tech |technology |technical )?(stack|tools|toolkit)$/,
  /^what success looks like/,
];

/** Sections that describe the company, perks, or legal boilerplate. */
const EXCLUDE_PATTERNS: RegExp[] = [
  /^about (us|the company|our (company|team|mission))/,
  // "About Acme" — but not "About 5 years of…" or "About the role".
  /^about\b(?!\s+\d)(?!.*\b(role|position|job|opportunity|you|years?)\b)/,
  /^(who we are|our (mission|story|values|culture|team|benefits))/,
  /^why (join|work|us|you'?ll love)/,
  /^what (we|we'?ll) offer/,
  /^(benefits|perks|compensation|salary|pay)(\s+(and|&|\/)\s+\w+|\s+(range|package|transparency|details))*$/,
  /^equal (employment )?opportunity/,
  /^eeo\b/,
  /^(diversity|inclusion|belonging)(,|\s+(and|&)|$)/,
  /^(legal|disclosure|disclaimer|privacy|notice)( (notice|statement|policy))?$/,
  /^((how to|the) apply|(our )?(application|interview|hiring) process)/,
  /^how to apply/,
  /^life at\b/,
  /^company (overview|description)/,
  /^overview$/,
  /^e-?verify/,
];

/** Normalises a candidate heading for pattern matching. */
function normalizeHeading(line: string): string {
  return line
    .trim()
    // Most postings use typographic apostrophes: "What you’ll do".
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .replace(/[*_]+/g, "")
    .replace(/[\s:：]+$/, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/**
 * A heading is a short standalone line that isn't prose. Bullets and sentences
 * are excluded so a line like "Requirements are listed below." isn't treated as
 * a section break.
 */
function looksLikeHeading(line: string): boolean {
  const raw = line.trim();
  if (!raw || raw.length > 80) return false;
  if (/^[-–—•*]\s/.test(raw)) return false; // list item
  if (/[.!,;]$/.test(raw)) return false; // sentence
  // Headings are short. Scraped list items have no bullet, so "Required to
  // work across time zones with…" must not open a section.
  return raw.split(/\s+/).length <= 8;
}

function classify(heading: string): SectionRelevance {
  if (INCLUDE_PATTERNS.some((re) => re.test(heading))) return "include";
  if (EXCLUDE_PATTERNS.some((re) => re.test(heading))) return "exclude";
  return "unknown";
}

/** Splits a JD into headed sections. Text before the first heading is "intro". */
export function segmentJd(jd: string): JdSection[] {
  const lines = (jd ?? "").replace(/\r\n?/g, "\n").split("\n");
  const sections: JdSection[] = [];

  let heading = "";
  let relevance: SectionRelevance = "unknown";
  let buffer: string[] = [];

  const flush = () => {
    const body = buffer.join("\n").trim();
    if (heading || body) sections.push({ heading, body, relevance });
    buffer = [];
  };

  for (const line of lines) {
    if (!looksLikeHeading(line)) {
      buffer.push(line);
      continue;
    }
    const normalized = normalizeHeading(line);
    const verdict = classify(normalized);
    if (verdict === "unknown") {
      // Not a recognised section break — keep it as body text.
      buffer.push(line);
      continue;
    }
    flush();
    heading = normalized;
    relevance = verdict;
  }
  flush();

  return sections;
}

/** Below this, an "included" section is too thin to trust on its own. */
const MIN_INCLUDED_CHARS = 120;

/**
 * The portion of a JD worth mining for keywords.
 *
 * Uses the requirement-bearing sections when they're recognised. Otherwise
 * everything except the sections known to be boilerplate, so an unusually
 * headed posting still produces keywords rather than none.
 */
export function relevantJdText(jd: string): string {
  const text = jd ?? "";
  if (!text.trim()) return "";

  const sections = segmentJd(text);
  const join = (list: JdSection[]) =>
    list.map((s) => `${s.heading}\n${s.body}`).join("\n\n").trim();

  const included = join(sections.filter((s) => s.relevance === "include"));
  if (included.length >= MIN_INCLUDED_CHARS) return included;

  return join(sections.filter((s) => s.relevance !== "exclude")) || text;
}
