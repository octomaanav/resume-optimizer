import type { Profile } from "./profile-model";

/**
 * The separate things one application question asks. Boards often put a short
 * label over a longer description ("Tell us why you're a fit" + "Why are you
 * interested? What is your experience with…?"); each of those is its own part
 * and the answer has to cover all of them.
 */
export function questionParts(question: string): string[] {
  const seen = new Set<string>();
  return String(question || "")
    .split(/\n+|(?<=\?)\s+/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length > 3 && !seen.has(p.toLowerCase()) && seen.add(p.toLowerCase()))
    .slice(0, 6);
}

const GENERIC = new Set([
  "built", "build", "building", "using", "system", "systems", "across", "while", "their", "which", "users", "based",
  "reduced", "improved", "increased", "developed", "designed", "created", "implemented", "through", "within", "between",
  "about", "after", "before", "under", "other", "every", "would", "could", "should", "there", "these", "those", "where",
]);

const words = (text: string) => new Set(
  String(text || "").toLowerCase().match(/[a-z][a-z0-9+#.-]{4,}/g)?.map((w) => w.replace(/[.-]+$/, "")).filter((w) => !GENERIC.has(w)) ?? [],
);

/**
 * Profile entries the form's other answers already tell. An entry counts as
 * told when an answer names it, or reuses a good share of its distinctive words
 * ("inspection", "voice-driven", "pipeline"…) without naming it.
 */
export function entriesUsedIn(profile: Profile, otherAnswers: string[]): Set<string> {
  const used = new Set<string>();
  const text = otherAnswers.join("\n").toLowerCase();
  if (!text.trim()) return used;
  const answerWords = words(text);
  const entries = [
    ...profile.experience.map((e) => ({ id: e.id, name: e.company, bullets: e.bullets })),
    ...profile.projects.map((p) => ({ id: p.id, name: p.name, bullets: p.bullets })),
  ];
  for (const entry of entries) {
    const name = (entry.name || "").trim().toLowerCase();
    if (name.length >= 3 && new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(text)) {
      used.add(entry.id);
      continue;
    }
    const own = words(entry.bullets.join(" "));
    const shared = [...own].filter((w) => answerWords.has(w)).length;
    if (shared >= 4 && shared / Math.max(own.size, 1) >= 0.2) used.add(entry.id);
  }
  return used;
}

/** Words that say nothing about what a part of a question is about. */
const QUESTION_FILLER = new Set([
  "what", "your", "with", "have", "this", "that", "about", "tell", "share", "describe", "explain", "give", "example",
  "time", "when", "where", "which", "would", "could", "role", "position", "company", "team", "interested", "interest",
  "experience", "experiences", "work", "working", "worked", "most", "thing", "things", "done", "were", "there", "their",
  "they", "them", "please", "some", "kind", "like", "want", "think", "know", "something", "anything", "technically",
]);

/**
 * Parts of the question an answer never touches: none of the part's own
 * subject words ("older adults", "care management") appear in it. Parts made
 * only of general words ("Why are you interested in this role?") are never
 * flagged, since there is nothing specific to look for.
 */
export function unansweredParts(parts: string[], answer: string): string[] {
  if (parts.length < 2) return [];
  const said = String(answer || "").toLowerCase();
  const stem = (w: string) => w.replace(/(?:ies|es|s|ing|ed)$/, "");
  const saidStems = new Set((said.match(/[a-z]{4,}/g) ?? []).map(stem));
  return parts.filter((part) => {
    const subject = (part.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !QUESTION_FILLER.has(w));
    return subject.length > 0 && !subject.some((w) => saidStems.has(stem(w)));
  });
}
