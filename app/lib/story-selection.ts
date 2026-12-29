/**
 * Picks which experience or project best answers a given application question.
 *
 * The generator used to receive the whole profile and choose a story inside the
 * same call that wrote the answer, with nothing to go on but prose similarity —
 * so it reliably picked whichever bullet had the loudest metric. This module
 * makes the choice explicit, explainable and overridable.
 *
 * Everything that tunes behaviour lives in ARCHETYPES and SCORING below, so
 * adding a question type or retuning a weight never means touching the logic.
 */
import type { Profile, StoryMeta } from "./profile-model";

export type StoryKind = "experience" | "project";

export type StoryCandidate = {
  id: string;
  kind: StoryKind;
  /** Display name: company for a role, project name for a project. */
  title: string;
  subtitle: string;
  bullets: string[];
  story: StoryMeta | null;
};

/** Weights, in one place so scoring stays tunable without editing logic. */
export const SCORING = {
  originMatch: 40,
  fromScratch: 25,
  themeMatch: 12,
  keywordMatch: 6,
  /** Per populated narrative field — rewards entries with real material. */
  richness: 5,
  /** Applied when the archetype wants a story and the entry has no metadata. */
  missingMetadataPenalty: 8,
} as const;

export type ArchetypeId =
  | "initiative"
  | "ownership"
  | "challenge"
  | "failure"
  | "collaboration"
  | "leadership"
  | "technical-depth"
  | "impact"
  | "learning"
  | "motivation"
  | "idea";

export type Archetype = {
  id: ArchetypeId;
  label: string;
  /** Matched against the lowercased question. */
  patterns: RegExp[];
  /** Story origins this archetype rewards. */
  preferredOrigins?: StoryMeta["origin"][];
  /** Whether building something new is a positive signal. */
  rewardFromScratch?: boolean;
  /** Theme tags that fit this archetype. */
  themes?: string[];
  /**
   * Forward-looking archetypes are about the candidate's views, not a past
   * project — selection should not force a story on them.
   */
  needsStory: boolean;
};

export const ARCHETYPES: readonly Archetype[] = [
  {
    id: "initiative",
    label: "Initiative",
    patterns: [
      /\binitiative\b/,
      /\b(started|launched|kicked off|set up)\b.*\b(yourself|on your own|from scratch)\b/,
      /\bself[-\s]?(start|motivat|direct)/,
      /\bwent above and beyond\b/,
      /\bsaw a (problem|gap|need)\b/,
      /\bnobody (asked|told)\b/,
    ],
    preferredOrigins: ["self-initiated"],
    rewardFromScratch: true,
    themes: ["ownership", "initiative", "autonomy", "ambiguity"],
    needsStory: true,
  },
  {
    id: "ownership",
    label: "Ownership",
    patterns: [
      /\bown(ed|ership)?\b/,
      /\bresponsib(le|ility)\b/,
      /\bend[-\s]to[-\s]end\b/,
      /\bdrove\b|\bdrive\b/,
      /\bmost impressive\b/,
      /\bproud(est)?\b/,
      /\bbest (thing|work|project)\b/,
    ],
    preferredOrigins: ["self-initiated", "team-formed"],
    rewardFromScratch: true,
    themes: ["ownership", "scope", "impact", "craft"],
    needsStory: true,
  },
  {
    id: "challenge",
    label: "Challenge",
    patterns: [
      /\bchalleng(e|ing)\b/,
      /\bdifficult\b/,
      /\bhard(est)?\b/,
      /\bobstacle\b/,
      /\bstuck\b/,
      /\bproblem you (faced|solved|encountered)\b/,
    ],
    themes: ["ambiguity", "debugging", "persistence", "craft"],
    needsStory: true,
  },
  {
    id: "failure",
    label: "Failure",
    patterns: [
      /\bfail(ure|ed)?\b/,
      /\bmistake\b/,
      /\bwent wrong\b/,
      /\bregret\b/,
      /\bwould you do differently\b/,
      /\bsetback\b/,
    ],
    themes: ["failure", "recovery", "humility"],
    needsStory: true,
  },
  {
    id: "collaboration",
    label: "Collaboration",
    patterns: [
      /\bteam(work|mate)?\b/,
      /\bcollaborat/,
      /\bconflict\b/,
      /\bdisagree/,
      /\bcross[-\s]functional\b/,
      /\bworked with\b/,
    ],
    preferredOrigins: ["team-formed"],
    themes: ["teamwork", "conflict", "communication", "teaching"],
    needsStory: true,
  },
  {
    id: "leadership",
    label: "Leadership",
    patterns: [
      /\blead(ership)?\b/,
      /\bmentor(ed|ing|ship)?\b/,
      /\bmanag(e|ed|ing)\b/,
      /\btaught\b/,
      /\bonboard/,
    ],
    themes: ["leadership", "mentorship", "teaching", "ownership"],
    needsStory: true,
  },
  {
    id: "technical-depth",
    label: "Technical depth",
    patterns: [
      /\btechnical(ly)? (challeng|complex|interesting|hard)/,
      /\barchitect(ure|ed)?\b/,
      /\bdesign decision\b/,
      /\btrade[-\s]?off/,
      /\bscal(e|ing|ability)\b/,
      /\bperformance\b/,
      /\bdebug/,
    ],
    themes: ["architecture", "scale", "performance", "craft", "debugging"],
    needsStory: true,
  },
  {
    id: "impact",
    label: "Impact",
    patterns: [
      /\bimpact(ful)?\b/,
      /\bdifference\b/,
      /\bresult(s|ed)?\b/,
      /\bmeasur(e|ed|able)\b/,
      /\bwho (used|benefit)/,
    ],
    themes: ["impact", "adoption", "scale"],
    needsStory: true,
  },
  {
    id: "learning",
    label: "Learning",
    patterns: [
      /\blearn(ed|ing)?\b/,
      /\bgrew\b|\bgrowth\b/,
      /\bnew (skill|language|technology|domain)\b/,
      /\bpicked up\b/,
      /\bout of your (depth|comfort)\b/,
    ],
    themes: ["learning", "ambiguity", "humility"],
    needsStory: true,
  },
  {
    id: "motivation",
    label: "Motivation",
    patterns: [
      /\bwhy (do you|are you|this|us)\b/,
      /\bwhat (draws|attracts|excites)\b/,
      /\binterest(ed)? in\b/,
      /\bhope to (gain|get|learn)\b/,
      /\bcareer goal/,
      /\bwhere do you see yourself\b/,
      /^why\s+[\w&.'-]+(?:\s+[\w&.'-]+)?\s*\??$/, // "Why Gauntlet?"
      /\bwhat (?:kinds? of |sorts? of |types? of )?(?:problems?|work|things?|projects?|roles?|impact) (?:do|would) you (?:want|like|hope|wish)\b/,
      /\bwhat do you (?:want|hope|wish) to (?:build|work on|learn|do|solve|achieve|get)\b/,
      /\bwhat (?:motivates|inspires|drives) you\b/,
      /\bwhat are you (?:looking for|hoping|most interested)\b/,
    ],
    needsStory: false,
  },
  {
    id: "idea",
    label: "Idea",
    patterns: [
      /\bwhat would you build\b/,
      /\bpitch\b/,
      /\bif (money|resources|time|constraints)\b/,
      /\bimagine\b/,
      /\bpropose\b/,
    ],
    needsStory: false,
  },
];

/** Words too common to carry signal when matching a question to a story. */
const QUESTION_STOPWORDS = new Set([
  "what", "whats", "the", "and", "you", "your", "yourself", "have", "has",
  "about", "most", "that", "this", "with", "for", "its", "tell", "describe",
  "give", "share", "time", "example", "built", "build", "own", "owned",
  "project", "experience", "work", "worked", "something", "thing", "can",
  "would", "could", "how", "why", "when", "which", "were", "was", "are",
]);

function questionTokens(question: string): Set<string> {
  return new Set(
    question
      .toLowerCase()
      .split(/[^a-z0-9+#]+/)
      .filter((w) => w.length > 2 && !QUESTION_STOPWORDS.has(w)),
  );
}

/** Archetypes whose patterns match, most specific first. */
export function classifyQuestion(question: string): Archetype[] {
  const q = (question ?? "").toLowerCase();
  if (!q.trim()) return [];
  return ARCHETYPES.filter((a) => a.patterns.some((re) => re.test(q)));
}

/** Flattens a profile into scorable story candidates. */
export function storyCandidates(profile: Profile): StoryCandidate[] {
  const experiences: StoryCandidate[] = (profile.experience ?? []).map((e) => ({
    id: e.id,
    kind: "experience",
    title: e.company || e.title || "Role",
    subtitle: [e.title, e.start, e.end].filter(Boolean).join(" · "),
    bullets: e.bullets ?? [],
    story: e.story ?? null,
  }));

  const projects: StoryCandidate[] = (profile.projects ?? []).map((p) => ({
    id: p.id,
    kind: "project",
    title: p.name || "Project",
    subtitle: [p.role, (p.tech ?? []).join(", ")].filter(Boolean).join(" · "),
    bullets: p.bullets ?? [],
    story: p.story ?? null,
  }));

  return [...experiences, ...projects];
}

export type ScoredStory = {
  candidate: StoryCandidate;
  score: number;
  /** Human-readable reasons, shown in the UI so the pick is auditable. */
  reasons: string[];
};

export type StorySelection = {
  archetypes: Archetype[];
  /** True when the question is forward-looking and needs no past story. */
  storyOptional: boolean;
  ranked: ScoredStory[];
};

/** Scores every candidate against the question. */
export function selectStories(
  profile: Profile,
  question: string,
): StorySelection {
  const archetypes = classifyQuestion(question);
  const needsStory = archetypes.length === 0 || archetypes.some((a) => a.needsStory);
  const tokens = questionTokens(question);

  const ranked = storyCandidates(profile)
    .map((candidate): ScoredStory => {
      const reasons: string[] = [];
      let score = 0;
      const st = candidate.story;

      for (const a of archetypes) {
        if (!a.needsStory) continue;

        if (st && a.preferredOrigins?.includes(st.origin)) {
          score += SCORING.originMatch;
          reasons.push(`${st.origin.replace("-", " ")} — fits ${a.label.toLowerCase()}`);
        }

        if (a.rewardFromScratch && st?.fromScratch) {
          score += SCORING.fromScratch;
          reasons.push("built from scratch");
        }

        const themeHits = (st?.themes ?? []).filter((t) =>
          (a.themes ?? []).includes(t.toLowerCase()),
        );
        if (themeHits.length) {
          score += themeHits.length * SCORING.themeMatch;
          reasons.push(`themes: ${themeHits.join(", ")}`);
        }
      }

      // Literal overlap between the question and the entry's own words.
      const haystack = [
        candidate.title,
        candidate.subtitle,
        ...candidate.bullets,
        st?.problem ?? "",
        st?.tradeoff ?? "",
        st?.hardest ?? "",
        st?.lesson ?? "",
      ]
        .join(" ")
        .toLowerCase();

      let hits = 0;
      for (const t of tokens) if (haystack.includes(t)) hits += 1;
      if (hits) {
        score += hits * SCORING.keywordMatch;
        reasons.push(`${hits} keyword match${hits === 1 ? "" : "es"}`);
      }

      // Entries with real narrative material make better answers.
      const filled = st
        ? [st.problem, st.tradeoff, st.hardest, st.lesson].filter((v) => v.trim())
            .length
        : 0;
      if (filled) {
        score += filled * SCORING.richness;
        reasons.push(`${filled} narrative field${filled === 1 ? "" : "s"} filled`);
      } else if (needsStory) {
        score -= SCORING.missingMetadataPenalty;
      }

      return { candidate, score, reasons };
    })
    .sort((a, b) => b.score - a.score || a.candidate.title.localeCompare(b.candidate.title));

  return { archetypes, storyOptional: !needsStory, ranked };
}

/** Compact text block describing the top candidates, for prompt injection. */
export function formatStoryBriefing(
  selection: StorySelection,
  limit: number,
): string {
  if (selection.storyOptional) {
    return "This question is forward-looking — it asks about views or ideas, not a past project. Do NOT force a story in.";
  }

  const top = selection.ranked.filter((r) => r.score > 0).slice(0, limit);
  if (top.length === 0) return "";

  const lines = [
    `Question type: ${selection.archetypes.map((a) => a.label).join(", ") || "general"}.`,
    "Ranked story candidates (best first). Use the TOP one unless the user's instructions say otherwise:",
  ];

  for (const [i, r] of top.entries()) {
    const st = r.candidate.story;
    lines.push("", `${i + 1}. ${r.candidate.title} (${r.candidate.kind}) — ${r.reasons.join("; ")}`);
    if (st?.problem) lines.push(`   Problem: ${st.problem}`);
    if (st?.tradeoff) lines.push(`   Tradeoff: ${st.tradeoff}`);
    if (st?.hardest) lines.push(`   Hardest: ${st.hardest}`);
    if (st?.lesson) lines.push(`   Lesson: ${st.lesson}`);
  }

  return lines.join("\n");
}
