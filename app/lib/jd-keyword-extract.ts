import { relevantJdText } from "./jd-sections";
import { KEYWORD_CONCEPTS, type KeywordConcept } from "./jd-keyword-concepts";
import type { Profile } from "./profile-model";
import { profileSkillsFlat } from "./profile-skills";

/*
 * This module is also bundled into the Chrome extension
 * (`npm run build:extension`), so keep it free of server-only imports.
 */

const MAX_KEYWORDS = 40;

export type KeywordMatch = {
  /** Every keyword found in the JD, most informative first. */
  keywords: string[];
  matched: string[];
  missing: string[];
  /** 0–100, or null when the JD yielded no keywords. */
  score: number | null;
};

const wordCount = (s: string) => s.trim().split(/\s+/).length;

/** Links and addresses contain product names that aren't requirements. */
function stripLinks(text: string): string {
  return text
    .replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, " ")
    .replace(/\S+@\S+\.\S+/g, " ");
}

type Span = { start: number; end: number; concept: KeywordConcept };

/** All occurrences, minus those sitting inside a longer term ("SQL" in "SQL Server"). */
function countOccurrences(text: string): Map<KeywordConcept, number> {
  const spans: Span[] = [];
  for (const concept of KEYWORD_CONCEPTS) {
    for (const pattern of concept.patterns) {
      for (const m of text.matchAll(pattern)) {
        spans.push({ start: m.index, end: m.index + m[0].length, concept });
      }
    }
  }
  spans.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);

  const counts = new Map<KeywordConcept, number>();
  const taken = new Uint8Array(text.length);
  for (const { start, end, concept } of spans) {
    let free = true;
    for (let i = start; i < end; i++) if (taken[i]) { free = false; break; }
    if (!free) continue;
    taken.fill(1, start, end);
    counts.set(concept, (counts.get(concept) ?? 0) + 1);
  }
  return counts;
}

function rankConcepts(jd: string): KeywordConcept[] {
  // Scope to requirement-bearing sections; the company blurb, benefits and EEO
  // text contribute product and legal nouns that read as skills but aren't.
  const text = stripLinks(relevantJdText(jd ?? ""));
  if (!text.trim()) return [];

  // Specificity first: a single "smart contracts" says more than four
  // mentions of "ownership".
  const score = (concept: KeywordConcept, hits: number) =>
    (wordCount(concept.label) - 1) * 8 +
    Math.min(concept.label.length, 20) +
    Math.min(hits, 4) * 3 -
    (concept.soft ? 40 : 0);

  return [...countOccurrences(text)]
    .map(([concept, hits]) => ({ concept, score: score(concept, hits) }))
    .sort((a, b) => b.score - a.score || a.concept.label.localeCompare(b.concept.label))
    .slice(0, MAX_KEYWORDS)
    .map((row) => row.concept);
}

/**
 * Inclusion-only extraction against the curated allowlist.
 *
 * Deliberately does NOT harvest arbitrary capitalised tokens: a JD is full of
 * all-caps noise (NYC, EEO, E-Verify, DEX in a legal footer) and harvesting it
 * produces a keyword list that is mostly locations and legal boilerplate.
 * Every term returned here is one somebody curated as resume-relevant.
 */
export function extractJdKeywordsDeterministic(jd: string): string[] {
  return rankConcepts(jd).map((c) => c.label);
}

type MatchableProfile = Partial<
  Pick<Profile, "summary" | "skills" | "skillCategories" | "experience" | "projects" | "education">
>;

/** Compares a JD with a profile. Spelling variants count; inferred skills don't. */
export function matchJdKeywords(jd: string, profile: MatchableProfile | null | undefined): KeywordMatch {
  const concepts = rankConcepts(jd);
  if (!concepts.length) return { keywords: [], matched: [], missing: [], score: null };

  const projects = profile?.projects ?? [];
  const skillItems = [
    ...profileSkillsFlat({
      skills: profile?.skills ?? [],
      skillCategories: (profile?.skillCategories ?? []).map((c) => ({ ...c, items: c.items ?? [] })),
    } as unknown as Profile),
    ...projects.flatMap((p) => p.tech ?? []),
  ];
  // Listed skills are unambiguous, so "go" or "express" counts in any casing.
  const listed = new Set(
    skillItems
      .flatMap((s) => [s, ...s.split(/[,;|()/]|\s+[-–—]\s+/)])
      .map((s) => s.trim().toLowerCase().replace(/\s+/g, " "))
      .filter(Boolean),
  );
  // One line each, so a phrase can't match across two unrelated entries.
  const text = [
    ...skillItems,
    profile?.summary ?? "",
    ...(profile?.experience ?? []).flatMap((e) => [e.title, ...(e.bullets ?? [])]),
    ...projects.flatMap((p) => [p.name, p.role, ...(p.bullets ?? [])]),
    ...(profile?.education ?? []).flatMap((e) => [e.degree, ...(e.details ?? [])]),
  ]
    .filter(Boolean)
    .join(" \n\u0000 ")
    .replace(/\*\*/g, "");

  const has = (c: KeywordConcept) =>
    c.aliases.some((a) => listed.has(a)) || c.patterns.some((re) => text.search(re) !== -1);

  const matched: string[] = [];
  const missing: string[] = [];
  for (const c of concepts) (has(c) ? matched : missing).push(c.label);

  return {
    keywords: concepts.map((c) => c.label),
    matched,
    missing,
    score: Math.round((matched.length / concepts.length) * 100),
  };
}
