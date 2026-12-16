import { z } from "zod";
import { selectByRequiredEvidence } from "@/app/lib/resume-selection";
import { hasUnsupportedCachePolicy, groundExperienceAnswer } from "@/app/lib/answer-fact-guard";
import { guardResumeBulletFacts } from "@/app/lib/resume-fact-guard";
import { generateGroqJson } from "@/app/lib/groq";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { currentUserId } from "@/auth";

import { parseAiOutput } from "@/app/lib/ai-output-schema";
import { renderSelectedResumeMarkdown } from "@/app/lib/resume-markdown";
import { sortedExperience, sortedProjects } from "@/app/lib/sort-profile";
import { computeResumeBulletChanges } from "../../../lib/resume-bullet-diff";
import {
  formatOllamaConnectionError,
  getOllamaConfig,
} from "@/app/lib/ollama-config";
import type { Profile } from "@/app/lib/profile-model";
import { AI_CONFIG, GEMINI_MODEL_CANDIDATES } from "@/app/lib/ai-config";
import { DEFAULT_OLLAMA_BASE_URL } from "@/app/lib/constants";
import {
  formatStoryBriefing,
  selectStories,
} from "@/app/lib/story-selection";

export const runtime = "nodejs";
export const maxDuration = 300;

const GenerateRequestSchema = z.object({
  kind: z.enum([
    "resume",
    "coverLetter",
    "applicationAnswer",
    "profileBullet",
  ]),
  mode: z.enum(["select", "bullets"]).optional().default("select"),
  /** When true with mode=bullets: AI picks best 4 exp + 2 proj AND rewrites bullets in one call. */
  selectBest: z.boolean().optional().default(false),
  template: z.string().optional(),
  jd: z.string().optional().default(""),
  coverLetterTemplate: z.string().optional().default(""),
  selectedExperienceIds: z.array(z.string()).optional().default([]),
  selectedProjectIds: z.array(z.string()).optional().default([]),
  skillsMd: z.string().optional().default(""),
  /** Free-form "about me" context: interests, values, goals, project narratives. */
  personalContext: z.string().optional().default(""),
  applicationQuestion: z.string().optional().default(""),
  draftAnswer: z.string().optional().default(""),
  /** Free-text user guidance, e.g. "use my Web Lead role and focus on leadership". */
  customInstructions: z.string().optional().default(""),
  /** Field length limits detected from the form (0 = none). */
  maxChars: z.number().optional().default(0),
  maxWords: z.number().optional().default(0),
  /** Single bullet to rewrite (Profile page; no JD). */
  profileBulletDraft: z.string().optional().default(""),
  /** Short line of context, e.g. role @ company or project name + tech. */
  profileBulletContext: z.string().optional().default(""),
  profile: z
    .object({
      name: z.string().default(""),
      email: z.string().optional().default(""),
      phone: z.string().optional().default(""),
      location: z.string().optional().default(""),
      links: z.array(z.object({ label: z.string(), url: z.string() })).default([]),
      summary: z.string().optional().default(""),
      skills: z.array(z.string()).default([]),
      skillCategories: z
        .array(
          z.object({
            id: z.string(),
            label: z.string().default(""),
            items: z.array(z.string()).default([]),
          }),
        )
        .optional()
        .default([]),
      experience: z
        .array(
          z.object({
            id: z.string(),
            company: z.string(),
            title: z.string(),
            location: z.string().optional().default(""),
            start: z.string().optional().default(""),
            end: z.string().optional().default(""),
            bullets: z.array(z.string()).default([]),
          })
        )
        .default([]),
      projects: z
        .array(
          z.object({
            id: z.string(),
            name: z.string(),
            link: z.string().optional().default(""),
            tech: z.array(z.string()).default([]),
            bullets: z.array(z.string()).default([]),
          })
        )
        .default([]),
      education: z
        .array(
          z.object({
            id: z.string(),
            school: z.string(),
            degree: z.string().optional().default(""),
            location: z.string().optional().default(""),
            start: z.string().optional().default(""),
            end: z.string().optional().default(""),
            details: z.array(z.string()).default([]),
          })
        )
        .default([]),
    })
    .loose(),
});

type GenerateInput = z.infer<typeof GenerateRequestSchema>;

function getApiKey(req: Request) {
  const headerKey = req.headers.get("x-gemini-api-key")?.trim();
  if (headerKey) return headerKey;
  const envKey = process.env.GEMINI_API_KEY?.trim();
  if (envKey) return envKey;
  return "";
}

/** Qwen / reasoning models often emit a think block before JSON. */
function stripThinkingAndNoise(raw: string): string {
  let s = raw.trim();
  const T0 = String.fromCharCode(60);
  const Tc = String.fromCharCode(60, 47);
  const think = T0 + "think" + String.fromCharCode(62);
  const thinkEnd = Tc + "think" + String.fromCharCode(62);
  const Think = T0 + "Think" + String.fromCharCode(62);
  const ThinkEnd = Tc + "Think" + String.fromCharCode(62);
  const rr = T0 + "reasoning" + String.fromCharCode(62);
  const rrEnd = Tc + "reasoning" + String.fromCharCode(62);
  s = s.replace(new RegExp(think + "[\\s\\S]*?" + thinkEnd, "gi"), "");
  s = s.replace(new RegExp(Think + "[\\s\\S]*?" + ThinkEnd, "gi"), "");
  s = s.replace(new RegExp(rr + "[\\s\\S]*?" + rrEnd, "gi"), "");
  s = s.replace(/<thinking>[\s\S]*?<\/thinking>/gi, "");
  s = s.replace(new RegExp(think + "[\\s\\S]*$", "i"), "");
  const fence = /^```(?:json)?\s*\n?([\s\S]*?)\n?```\s*$/m;
  const m = s.match(fence);
  if (m?.[1]) s = m[1].trim();
  return s.trim();
}

const OLLAMA_OPTIONS = {
  // Full context — a smaller window truncated large profiles + the prompt and
  // broke JSON output. Keep this generous for reliability.
  num_ctx: 16384,
  num_predict: 4096,
  repeat_penalty: 1.1,
  temperature: 0.2,
};

// Keep the model resident between calls to avoid a multi-second reload each
// time. This only affects load latency, never the generated output.
const OLLAMA_KEEP_ALIVE = "10m";

async function ollamaChatOnce(
  baseUrl: string,
  model: string,
  body: Record<string, unknown>
): Promise<{ ok: boolean; status: number; text: string }> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(240_000),
    });
  } catch (e) {
    return {
      ok: false,
      status: 0,
      text: formatOllamaConnectionError(baseUrl, model, e),
    };
  }
  const raw = await res.text();
  if (!res.ok) {
    return { ok: false, status: res.status, text: raw || res.statusText };
  }
  try {
    const data = JSON.parse(raw) as {
      message?: { content?: string; thinking?: string };
    };
    const msg = data.message;
    let content = msg?.content?.trim() ?? "";
    const thinking = msg?.thinking?.trim() ?? "";
    if (!content && thinking) {
      content = thinking;
    } else if (content && thinking && !content.includes("{") && thinking.includes("{")) {
      content = thinking;
    }
    return { ok: true, status: res.status, text: content };
  } catch {
    return { ok: false, status: res.status, text: raw };
  }
}

async function ollamaGenerateOnce(
  baseUrl: string,
  model: string,
  body: Record<string, unknown>
): Promise<{ ok: boolean; status: number; text: string }> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl}/api/generate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(240_000),
    });
  } catch (e) {
    return {
      ok: false,
      status: 0,
      text: formatOllamaConnectionError(baseUrl, model, e),
    };
  }
  const raw = await res.text();
  if (!res.ok) {
    return { ok: false, status: res.status, text: raw || res.statusText };
  }
  try {
    const data = JSON.parse(raw) as { response?: string };
    const content = data.response?.trim() ?? "";
    return { ok: true, status: res.status, text: content };
  } catch {
    return { ok: false, status: res.status, text: raw };
  }
}

/**
 * Qwen and similar models: use JSON mode, strip reasoning prefixes, fall back
 * to /api/generate if /api/chat returns empty (some Ollama builds differ).
 */
async function ollamaCompleteJson(
  prompt: string,
  baseUrl: string,
  model: string
): Promise<string> {
  const chatBase = {
    model,
    messages: [{ role: "user", content: prompt }],
    stream: false,
    keep_alive: OLLAMA_KEEP_ALIVE,
    options: OLLAMA_OPTIONS,
  };

  let r = await ollamaChatOnce(baseUrl, model, { ...chatBase, format: "json" });
  if (!r.ok && r.status === 400) {
    r = await ollamaChatOnce(baseUrl, model, chatBase);
  }
  if (!r.ok) {
    throw new Error(
      r.status === 0
        ? r.text
        : `Ollama /api/chat (${r.status}): ${r.text.slice(0, 800)}`,
    );
  }

  let text = stripThinkingAndNoise(r.text);
  if (!text) {
    const genBase = {
      model,
      prompt,
      stream: false,
      keep_alive: OLLAMA_KEEP_ALIVE,
      options: OLLAMA_OPTIONS,
    };
    let g = await ollamaGenerateOnce(baseUrl, model, {
      ...genBase,
      format: "json",
    });
    if (!g.ok && g.status === 400) {
      g = await ollamaGenerateOnce(baseUrl, model, genBase);
    }
    if (!g.ok) {
      throw new Error(
        g.status === 0
          ? g.text
          : `Ollama /api/generate (${g.status}): ${g.text.slice(0, 800)}`,
      );
    }
    text = stripThinkingAndNoise(g.text);
  }

  if (!text) {
    throw new Error(
      [
        "Ollama returned empty output for this model.",
        "",
        "Try:",
        "- Exact name from `ollama list` (e.g. qwen2.5:latest, not just qwen).",
        "- `ollama pull qwen2.5` (or your variant).",
        `- Base URL \`${DEFAULT_OLLAMA_BASE_URL}\` if localhost fails.`,
      ].join("\n")
    );
  }

  return text;
}

function buildPrompt(input: GenerateInput): string {
  if (input.kind === "applicationAnswer") {
    return buildApplicationAnswerPrompt(input);
  }
  if (input.kind === "profileBullet") {
    return buildProfileBulletPrompt(input);
  }
  if (input.kind === "resume") {
    return buildResumePrompt(input);
  }
  return buildCoverLetterPrompt(input);
}

function buildProfileBulletPrompt(input: GenerateInput) {
  const draft = (input.profileBulletDraft ?? "").trim();
  const ctx = (input.profileBulletContext ?? "").trim();
  const skillsMd = input.skillsMd ?? "";
  return [
    "You are an expert resume editor trained on Google-style resume guidance.",
    "Goal: rewrite ONE resume bullet using the XYZ formula when it fits the facts:",
    '  "Accomplished [X] as measured by [Y], by doing [Z]"',
    "- X: the strongest outcome or scope (what changed).",
    "- Y: quantified or concrete evidence (metric, scale, baseline→result, adoption, latency). Use numbers ONLY if they are clearly implied or stated in the draft or profile—never invent metrics.",
    "- Z: how you did it (actions, tools, methods, collaboration).",
    "If a truthful numeric Y is not available, use a concrete non-numeric Y (e.g. role of system, user group, production scope) or a tight single-line bullet that still leads with impact—do not fabricate percentages or dollar amounts.",
    "",
    "Hard rules:",
    "- Output exactly ONE bullet line. No markdown, no quotes wrapping the whole line, no leading bullet character.",
    "- Past tense, strong verb, concise (aim for one line).",
    "- Do not add employers, titles, dates, or degrees not already supported by the draft/profile.",
    "- Return ONLY valid JSON. No markdown fences. No backticks.",
    "",
    "Return JSON schema:",
    "{",
    '  "optimizedBullet": string',
    "}",
    "",
    "Context for this bullet (role, company, project, dates—may be empty):",
    ctx || "(none)",
    "",
    "Current bullet draft:",
    draft,
    "",
    "Full profile JSON (for factual grounding only):",
    JSON.stringify(input.profile),
    "",
    "skills.md (optional):",
    skillsMd,
    "",
    "Now produce the JSON result.",
  ].join("\n");
}

/**
 * Trims a long personal-context blob down to the sections most relevant to the
 * question. Splits on markdown headings and scores each section by word overlap
 * with the question; returns whole text when it already fits the budget.
 */
function selectRelevantContext(
  context: string,
  question: string,
  budget: number,
): string {
  const text = context.trim();
  if (!text || text.length <= budget) return text;

  const sections = text
    .split(/\n(?=#{1,6}\s)/g)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sections.length <= 1) return text.slice(0, budget) + "\n[...trimmed]";

  const stop = new Set([
    "what", "the", "a", "an", "and", "or", "you", "your", "have", "has",
    "is", "are", "was", "were", "about", "most", "that", "this", "with",
    "of", "to", "in", "on", "for", "it", "its", "tell", "us", "me", "describe",
  ]);
  const qWords = new Set(
    question
      .toLowerCase()
      .split(/[^a-z0-9+#]+/)
      .filter((w) => w.length > 2 && !stop.has(w)),
  );

  const scored = sections.map((sec) => {
    const lower = sec.toLowerCase();
    let score = 0;
    for (const w of qWords) if (lower.includes(w)) score += 1;
    return { sec, score };
  });

  scored.sort((a, b) => b.score - a.score);

  const kept: string[] = [];
  let used = 0;
  for (const { sec } of scored) {
    if (used + sec.length > budget) continue;
    kept.push(sec);
    used += sec.length + 1;
  }

  // Nothing scored or everything oversized — fall back to a hard trim.
  if (kept.length === 0) return text.slice(0, budget) + "\n[...trimmed]";

  return kept.join("\n\n");
}

/**
 * Strips trailing self-assessment sentences from a generated answer.
 *
 * The prompt forbids closers like "this demonstrates my ability to..." but
 * smaller local models ignore the rule often enough that it is worth enforcing
 * deterministically. Only trailing sentences are removed, and only while
 * something substantive remains.
 */
const SLOP_CLOSER_RE =
  /^(this|that|it|the (project|experience|work))\b[^.]*\b(demonstrat|showcas|highlight|reflect|underscore|illustrat|taught me|showed me|reinforc|prov(?:es|ed)|speaks to|is a testament)/i;

function stripSlopCloser(answer: string): string {
  const text = (answer ?? "").trim();
  if (!text) return text;

  // Split on sentence ends, keeping the punctuation attached.
  const parts = text.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g);
  if (!parts || parts.length < 2) return text;

  const kept = [...parts];
  while (kept.length > 1) {
    const last = kept[kept.length - 1].trim();
    if (!SLOP_CLOSER_RE.test(last)) break;
    kept.pop();
  }

  const out = kept.join("").trim();
  return out.length >= 40 ? out : text;
}

function buildApplicationAnswerPrompt(input: GenerateInput) {
  const q = (input.applicationQuestion ?? "").trim();
  const draft = (input.draftAnswer ?? "").trim();
  const personalContext = (input.personalContext ?? "").trim();
  const jd = (input.jd ?? "").trim();
  const skillsMd = input.skillsMd ?? "";
  const instructions = (input.customInstructions ?? "").trim();
  const hasJd = Boolean(jd);
  const maxChars = input.maxChars ?? 0;
  const maxWords = input.maxWords ?? 0;

  /*
   * Always enforce a ceiling. With no form-supplied limit the prompt used to
   * carry only a soft "keep it tight" hint at the very end, which smaller
   * models ignore — the result was thousand-word answers that restated the
   * personal-context blob instead of answering the question.
   */
  const DEFAULT_MAX_WORDS = AI_CONFIG.answerDefaultMaxWords;

  /*
   * A 7KB "about me" blob is mostly irrelevant to any single question, and
   * handing all of it to a small model invites it to summarise the blob rather
   * than answer. Keep it whole when it is short; otherwise pick the markdown
   * sections that overlap the question and drop the rest.
   */
  const budgetedContext = selectRelevantContext(
    personalContext,
    q,
    AI_CONFIG.personalContextBudget,
  );

  /*
   * Rank which experience/project actually answers this question before the
   * model writes anything, so the choice is driven by story metadata rather
   * than by whichever bullet happens to carry the loudest metric.
   */
  const storyBriefing = formatStoryBriefing(
    selectStories(input.profile as Profile, q),
    AI_CONFIG.storyCandidateLimit,
  );

  // Build the length instruction. Aim slightly under the hard cap for safety.
  let lengthRule: string | null = null;
  if (maxChars > 0) {
    const target = Math.max(40, Math.floor(maxChars * 0.9));
    lengthRule = `- LENGTH LIMIT (hard): the answer MUST be at most ${maxChars} characters including spaces — the form rejects anything longer. Aim for about ${target} characters. Be concise; do not pad.`;
  } else if (maxWords > 0) {
    const target = Math.max(15, Math.floor(maxWords * 0.9));
    lengthRule = `- LENGTH LIMIT (hard): the answer MUST be at most ${maxWords} words — aim for about ${target} words. Be concise; do not pad.`;
  } else {
    lengthRule = `- LENGTH LIMIT (hard): the answer MUST be at most ${DEFAULT_MAX_WORDS} words. Most strong answers are 120-180 words. Do not pad, and do not write an essay.`;
  }

  const lines: Array<string | null> = [
    "You are helping a candidate write a thoughtful, genuine, first-person answer to an application essay question. Write the way a sharp, reflective person actually speaks — natural and specific, NOT like a resume.",
    "",
    "STEP 1 — Work out what the question is REALLY asking, and answer THAT. Do not default to recapping a past project. Common types:",
    "  (a) Experience / behavioral — 'tell us about a time…', 'a project you're proud of', 'a challenge you faced', 'describe something you built'. → Tell ONE real story from the candidate's background.",
    "  (b) Forward-looking / motivation — 'what problems do you want to solve?', 'why this program/company?', 'what do you hope to gain?', 'where do you see yourself'. → This is about the candidate's genuine INTERESTS, VALUES, and VISION for the future. Do NOT force in a past project. Reference background only briefly, and only if it adds credibility.",
    "  (c) Idea / creative — 'what would you build?', 'pitch a project', 'what excites you'. → Propose a specific, genuine, creative IDEA: the problem it solves and why it's interesting. Focus on the idea, not past accomplishments. A light nod to relevant skills is fine; do NOT turn it into a resume recap.",
    "",
    "STEP 2 — Answer EVERY part of a multi-part question. E.g. 'what problems? how would attending help? what else do you want?' must address all three.",
    "",
    "For EXPERIENCE questions: describe ONE stated problem, the candidate’s stated actions, and the stated result. Add decisions, tradeoffs, difficulties, or lessons ONLY when the candidate explicitly supplied them in personal context. If that context is absent, a short factual explanation is enough; never invent a story to make it sound more personal.",
    "",
    "For FORWARD-LOOKING and IDEA questions: lead with the candidate's actual interests and ideas. Be concrete about the kinds of problems, systems, or domains that excite them. Only weave in background if the question explicitly asks how their experience prepares them. It is completely fine — expected, even — for these answers to NOT mention any specific past project.",
    "",
    "Universal: be specific and personal, never generic brochure filler ('I am passionate about leveraging technology to make an impact'). Sound like a real person with real opinions.",
  ];

  if (instructions) {
    lines.push(
      "",
      "USER INSTRUCTIONS (HIGHEST PRIORITY — follow these closely; they may tell you which experience/angle to use or what to emphasize):",
      instructions,
    );
  }

  lines.push(
    "",
    "Hard rules:",
    lengthRule,
    "- Profile bullets are factual source material. For experience answers without extra context, a concise paraphrase of those facts is preferable to an invented story. Never merge details across different roles. Forward-looking answers should focus on the candidate’s stated interests and goals.",
    "- Ground each experience story in ONE role/project. Do not combine a dashboard problem from one employer with latency results from another. Never invent implementation decisions (such as a cache TTL or invalidation policy), personal motivations, difficulties, or lessons absent from the profile/personal context. When those details are missing, describe only the stated problem, actions, and outcome.",
    "- Pick exactly ONE entry (project or role) from the profile and name it explicitly — \"I built CarbonProxy\", not \"a project where I built a system\". Never blend facts from two different entries; every detail must come from the entry you chose.",
    "- Use ALL the bullets of the entry you picked, not just the first one. They describe different facets of the same system — combine them into one coherent picture of what the thing IS and what it does.",
    "- Lead with what the thing IS at a systems level (what it does, for whom, and why that is hard) BEFORE any metric. A metric with no system description around it is meaningless to a reader.",
    "- Never open with hedging like \"I recall a project where\", \"One thing I built was\", or \"I would say that\". State it directly.",
    "- Never close with a self-assessment sentence — no \"this demonstrates my ability to...\", \"this showcases my skills in...\", \"this taught me the importance of...\". End on something concrete: what it enabled, what you would do next, or what you actually learned that was specific and surprising.",
    "- NEVER reproduce sentences from the personal context verbatim or near-verbatim. If your answer could be assembled by copying from it, start over and write a real answer to the question instead.",
    "- Answer ONLY the question asked. Do not append your background, strengths, communication style, long-term goals or motivations unless the question explicitly asks for them.",
    "- Use AT MOST ONE number/metric, and only if it genuinely strengthens the point. Prefer plain narrative over metric lists ('saved 100+ hours, cut costs $1,000, reduced overhead 70%').",
    "- Copy any metric exactly as stated in the profile; do not calculate percentages or convert units. For motivation or forward-looking questions, omit past-project metrics unless the question explicitly asks for measured results.",
    "- Avoid resume-speak and buzzwords (spearheaded, leveraged, utilized, robust, seamless, fully featured). Write plainly and specifically.",
    "- Do not invent the candidate's PAST facts — employers, titles, degrees, dates, awards, or metrics they didn't state. (Proposing NEW or hypothetical ideas for 'what would you build' questions is encouraged and is not fabrication.)",
    hasJd
      ? "- Mirror relevant job-description language only where it genuinely matches the candidate's real experience."
      : null,
    lengthRule
      ? "- If the focused example does not fit the length limit, keep the single most relevant point and cut the rest — never exceed the limit."
      : "- Respect any word/character limit stated in the question. Otherwise keep it tight: one focused paragraph unless the question clearly invites more.",
    "- Plain prose suitable for a job-application text box. No markdown headings or bullet lists unless the question explicitly asks for them.",
    "- Return ONLY valid JSON. No markdown fences. No backticks.",
    "",
    "Return JSON schema:",
    "{",
    '  "optimizedAnswer": string',
    "}",
    "",
    "Application question / prompt:",
    q,
    "",
    "Candidate template answer (base draft; may be empty):",
    draft,
    "",
    storyBriefing
      ? "STORY SELECTION (computed from the candidate's own story metadata — trust this ranking):\n" +
        storyBriefing
      : null,
    "",
    "Candidate profile JSON (experiences, projects, skills, education — factual source of truth):",
    JSON.stringify(input.profile),
    "",
    personalContext
      ? "Personal context / about me — REFERENCE MATERIAL ONLY, in the candidate's own words. Use it to learn their voice, values and motivations, and to pick WHICH story to tell. It is NOT a draft answer: never copy sentences or paragraphs out of it, and never summarise the whole thing. Most of it is irrelevant to any one question — take only the part that answers THIS question:\n" +
        budgetedContext
      : "Personal context: (none provided — rely on the profile and template.)",
    "",
    "skills.md (optional extra context):",
    skillsMd,
    "",
    hasJd
      ? "Job description (use to choose emphasis and vocabulary):\n" + jd
      : "Job description: (none provided.)",
    "",
    "REMINDER — the question you must answer, and nothing else:",
    q,
    "",
    "Now produce the JSON result.",
  );

  return lines.filter((l) => l !== null).join("\n");
}

function buildResumePrompt(input: GenerateInput) {
  const p = input.profile;
  const jd = input.jd ?? "";
  const skillsMd = input.skillsMd ?? "";

  if (input.mode === "bullets") {
    // Combined select+rewrite path used by the Chrome extension
    if (input.selectBest) {
      const allExp = p.experience ?? [];
      const allProj = p.projects ?? [];
      return [
        "You are an expert resume optimizer.",
        "Goal: from ALL the user's experiences and projects, pick the best ones for the job description, then rewrite their bullets to match.",
        "",
        "Hard rules:",
        "- You MUST select EXACTLY 4 experiences (or all of them if fewer than 4 exist) and EXACTLY 2 projects (or all if fewer than 2 exist). Never return fewer IDs than the available count up to those limits.",
        "- Only use IDs that appear in the input JSON — do NOT invent or modify IDs.",
        "- Select entries whose SOURCE BULLETS collectively demonstrate the JD required qualifications. Cover distinct requirements before adding redundant experience; a skill in the profile skills list alone is not work evidence. Prefer relevant source evidence over recency. Never rewrite an unrelated entry to manufacture relevance.",
        "- Do not invent companies, titles, dates, degrees, or metrics. Copy numerical values exactly; do not derive or round new percentages.",
        "- Keep each bullet impact-first (action + scope + outcome + tech).",
        "- Write exactly 3 bullets per selected entry. Keep complete source facts; 1–2 lines per bullet is fine.",
        "- Keep each ID attached to its own employer/project. Never transfer facts, tools or metrics between entries, even if another entry is a closer JD match.",
        "- Do not add outcome clauses such as improving reliability, reducing latency, boosting coverage or showing gains unless that outcome is explicitly in that entry. A benchmark alone does not establish a gain.",
        "- Keep the original bullet order. Before returning, compare each rewritten bullet with its source bullet at the same index. If unsupported, use the original source bullet instead.",
        "- Return ONLY valid JSON matching the schema. No backticks.",
        "",
        "Return JSON schema:",
        "{",
        '  "selectedExperienceIds": string[],',
        '  "selectedProjectIds": string[],',
        '  "experienceBulletsById": { [experienceId: string]: string[] },',
        '  "projectBulletsById": { [projectId: string]: string[] },',
        '  "bulletRationaleByKey": { [key: string]: string }',
        "}",
        "",
        "bulletRationaleByKey (optional but strongly preferred):",
        "- For each bullet you materially rewrote, add one short entry (max ~140 chars) explaining how it aligns with the JD.",
        "- Keys: \"e:<experienceId>:<0-based bulletIndex>\" or \"p:<projectId>:<index>\".",
        "",
        "All experience objects (JSON):",
        JSON.stringify(allExp),
        "",
        "All project objects (JSON):",
        JSON.stringify(allProj),
        "",
        "skills.md (optional extra context):",
        skillsMd,
        "",
        "Job description:",
        jd,
        "",
        "Now produce the JSON result.",
      ].join("\n");
    }

    const exp = (p.experience ?? []).filter((e) =>
      (input.selectedExperienceIds ?? []).includes(e.id)
    );
    const proj = (p.projects ?? []).filter((pr) =>
      (input.selectedProjectIds ?? []).includes(pr.id)
    );

    return [
      "You are an expert resume bullet optimizer.",
      "Goal: rewrite bullets for the selected experiences/projects to best match the job description.",
      "",
      "Hard rules:",
      "- Do not invent companies, titles, dates, degrees, or metrics. Copy numerical values exactly; do not derive or round new percentages.",
      "- Keep each bullet impact-first (action + scope + outcome + tech).",
      "- Preserve truthiness. If a metric is not provided, do not add a number.",
      "- Write exactly 3 bullets per selected entry. Keep complete source facts; 1–2 lines per bullet is fine.",
        "- Keep each ID attached to its own employer/project. Never transfer facts, tools or metrics between entries, even if another entry is a closer JD match.",
        "- Do not add outcome clauses such as improving reliability, reducing latency, boosting coverage or showing gains unless that outcome is explicitly in that entry. A benchmark alone does not establish a gain.",
        "- Keep the original bullet order. Before returning, compare each rewritten bullet with its source bullet at the same index. If unsupported, use the original source bullet instead.",
      "- Return ONLY valid JSON matching the schema. No backticks.",
      "",
      "Return JSON schema:",
      "{",
      '  "experienceBulletsById": { [experienceId: string]: string[] },',
      '  "projectBulletsById": { [projectId: string]: string[] },',
      '  "bulletRationaleByKey": { [key: string]: string }',
      "}",
      "",
      "bulletRationaleByKey (optional but strongly preferred):",
      "- For each bullet you materially rewrote, add one short entry (max ~140 chars) explaining how it aligns with the JD (keywords, scope, or domain).",
      "- Keys must be exactly: \"e:<experienceId>:<0-based bulletIndex>\" or \"p:<projectId>:<index>\".",
      "- Omit keys for bullets that are unchanged from the input.",
      "",
      "Selected experience objects (JSON):",
      JSON.stringify(exp, null, 2),
      "",
      "Selected project objects (JSON):",
      JSON.stringify(proj, null, 2),
      "",
      "skills.md (optional extra context):",
      skillsMd,
      "",
      "Job description:",
      jd,
      "",
      "Now produce the JSON result.",
    ].join("\n");
  }

  return [
    "You are an expert resume optimizer.",
    "Goal: from the user's full profile, select the most relevant experiences/projects for the job description and output a tailored resume in the Jake's Resume template style as Markdown.",
    "",
    "Hard rules:",
    "- Do not invent companies, titles, dates, degrees, or metrics. You may lightly rephrase bullets but keep facts consistent.",
    "- Omit any missing dates, links, phone, location, summary, and education. Do not substitute invented values, example URLs, [optional], or other placeholders. Include only facts explicitly present in the profile.",
    "- Prefer impact + scope + tech stack. Keep bullets concise.",
    "- You MUST select exactly 4 experiences (or all of them if the profile has fewer than 4) and exactly 2 projects (or all if fewer than 2). Never return fewer than the available count up to those limits.",
    "- Return ONLY valid JSON matching the schema described below. No backticks.",
    "",
    "Return JSON schema:",
    "{",
    '  "title": string,',
    '  "selectedExperienceIds": string[],',
    '  "selectedProjectIds": string[],',
    '  "outputMarkdown": string',
    "}",
    "",
    "User profile JSON:",
    JSON.stringify(p),
    "",
    "skills.md (optional extra context):",
    skillsMd,
    "",
    "Job description:",
    jd,
    "",
    "Now produce the JSON result.",
  ].join("\n");
}

function buildCoverLetterPrompt(input: GenerateInput) {
  const p = input.profile;
  const jd = input.jd ?? "";
  const skillsMd = input.skillsMd ?? "";
  const baseTemplate = (input.coverLetterTemplate ?? "").trim();

  return [
    "You are an expert cover letter writer.",
    "Goal: write a tailored cover letter in Markdown that fits the job description.",
    "The outputMarkdown field must be a LETTER: a salutation, three short prose paragraphs, and a sign-off with the candidate's actual name. It must NOT be a resume/CV, a template, or a list of profile fields.",
    baseTemplate
      ? "The user provided a base cover letter template. Improve and tailor it for this role; keep their voice and structure where sensible."
      : "Write from scratch using the profile.",
    "",
    "Hard rules:",
    "- Do not invent facts (companies, degrees, awards).",
    "- If company name is not explicitly present in the JD, infer a reasonable placeholder like COMPANY_NAME.",
    "- Keep it 200-350 words, skimmable, confident, and specific.",
    "- Use the candidate's actual provided details. Omit missing contact details; never output [Your Name], [Your Email], or other unfilled placeholders.",
    "- Do not include Skills, Experience, Projects, or Education headings. Weave relevant facts into prose paragraphs addressed to the hiring team.",
    "- Return ONLY valid JSON matching the schema described below. No backticks.",
    "",
    "Return JSON schema:",
    "{",
    '  "title": string,',
    '  "companyName": string,',
    '  "outputMarkdown": string',
    "}",
    "",
    "User profile JSON:",
    JSON.stringify(p),
    "",
    baseTemplate ? "Base cover letter template (Markdown):\n" + baseTemplate : "",
    "",
    "skills.md (optional extra context):",
    skillsMd,
    "",
    "Job description:",
    jd,
    "",
    "Now write the completed cover LETTER (not a resume). Return JSON with title, companyName, and outputMarkdown containing the salutation, letter paragraphs, and candidate sign-off.",
  ].join("\n");
}

function extractRetryAfterSeconds(message: string): number | null {
  const m1 = message.match(/retryDelay"\s*:\s*"(\d+)s"/);
  if (m1?.[1]) return Number(m1[1]);
  const m2 = message.match(/Please retry in\s+(\d+)(?:\.\d+)?s/i);
  if (m2?.[1]) return Number(m2[1]);
  return null;
}

function isQuotaExceededZero(message: string) {
  return (
    message.includes("429") &&
    message.includes("Quota exceeded") &&
    message.includes("limit: 0")
  );
}

function parseJsonFromModelText(text: string): unknown {
  const cleaned = stripThinkingAndNoise(text);
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("Model did not return JSON.");
  }
  const jsonText = cleaned.slice(start, end + 1);
  return JSON.parse(jsonText) as unknown;
}

export async function POST(req: Request) {
  if (!(await currentUserId())) {
    return new Response("Unauthorized", { status: 401 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return new Response("Invalid JSON body.", { status: 400 });
  }

  const parsed = GenerateRequestSchema.safeParse(body);
  if (!parsed.success) {
    return new Response(parsed.error.message, { status: 400 });
  }

  const input = parsed.data;

  if (input.kind === "applicationAnswer") {
    if (!(input.applicationQuestion ?? "").trim()) {
      return new Response("applicationQuestion is required for applicationAnswer.", {
        status: 400,
      });
    }
  }

  if (input.kind === "profileBullet") {
    if (!(input.profileBulletDraft ?? "").trim()) {
      return new Response("profileBulletDraft is required for profileBullet.", {
        status: 400,
      });
    }
  }

  const requestedProvider = req.headers.get("x-ai-provider")?.trim();
  const provider = requestedProvider === "ollama" || requestedProvider === "groq" ? requestedProvider : "gemini";

  const prompt = buildPrompt(input);

  let text = "";
  if (provider === "groq") {
    const result = await generateGroqJson(req, prompt);
    if (result instanceof Response) return result;
    text = result;
  } else if (provider === "ollama") {
    if (process.env.ALLOW_OLLAMA === "false") return new Response("Ollama is disabled on this hosted deployment. Run the app locally to use device-local Ollama.", { status: 403 });
    try {
      const { baseUrl, model } = getOllamaConfig(req);
      text = await ollamaCompleteJson(prompt, baseUrl, model);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return new Response(msg, { status: 502 });
    }
  } else {
    const apiKey = getApiKey(req);
    if (!apiKey) {
      return new Response(
        "Missing Gemini API key. Set it in Settings (sent as x-gemini-api-key) or server env GEMINI_API_KEY.",
        { status: 401 }
      );
    }

    const genAI = new GoogleGenerativeAI(apiKey);
    const modelCandidates = GEMINI_MODEL_CANDIDATES();

    const errors: string[] = [];
    for (const modelId of modelCandidates) {
      try {
        const model = genAI.getGenerativeModel({ model: modelId });
        const result = await model.generateContent(prompt);
        text = result.response.text();
        break;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        errors.push(`${modelId}: ${msg}`);

        if (isQuotaExceededZero(msg)) {
          return new Response(
            [
              "Gemini quota is unavailable for this API key/project (free-tier limit is 0).",
              "",
              "Fix:",
              "- In Google AI Studio / Google Cloud, enable billing / a paid plan for the Gemini API project, OR",
              "- Use an API key from a project that has non-zero Gemini API quota, OR",
              "- Switch to Ollama in Settings for local models.",
              "",
              `Details: ${msg}`,
            ].join("\n"),
            { status: 402 }
          );
        }

        if (msg.includes("429") && msg.includes("retry")) {
          const retryAfter = extractRetryAfterSeconds(msg);
          return new Response(
            [
              "Gemini rate-limited this request.",
              retryAfter ? `Retry after: ${retryAfter}s` : "Retry after a short wait.",
              "",
              `Details: ${msg}`,
            ].join("\n"),
            {
              status: 429,
              headers: retryAfter ? { "Retry-After": String(retryAfter) } : undefined,
            }
          );
        }
      }
    }

    if (!text) {
      return new Response(
        [
          "Gemini request failed for all configured models.",
          "",
          "Tried:",
          ...errors.map((e) => `- ${e}`),
          "",
          "Fix:",
          "- Set a working model ID in GEMINI_MODEL, or",
          "- Use Ollama in Settings for local inference.",
        ].join("\n"),
        { status: 502 }
      );
    }
  }

  try {
    const json = parseAiOutput(parseJsonFromModelText(text), input);
    if (input.kind === "applicationAnswer" && "optimizedAnswer" in json &&
        hasUnsupportedCachePolicy(json.optimizedAnswer,
          JSON.stringify(input.profile) + input.personalContext + input.draftAnswer)) {
      return new Response("Generated answer added an unsupported cache-policy detail. Regenerate the answer, or add the actual implementation facts to Personal Context.", { status: 422 });
    }
    if (input.kind === "applicationAnswer" && "optimizedAnswer" in json) {
      const grounded = groundExperienceAnswer(json.optimizedAnswer, input.applicationQuestion,
        input.profile as Profile, input.personalContext, input.draftAnswer, input.maxChars);
      if (!grounded) return new Response("No complete source-backed answer fits this field. Add a concise factual draft and try again.", { status: 422 });
      json.optimizedAnswer = grounded;
    }
    if (input.kind === "resume" && (input.mode === "select" || input.selectBest) && "selectedExperienceIds" in json && "selectedProjectIds" in json) {
      const knownExperienceIds = new Set(input.profile.experience.map(entry => entry.id));
      const knownProjectIds = new Set(input.profile.projects.map(entry => entry.id));
      if (json.selectedExperienceIds.some(id => !knownExperienceIds.has(id)) ||
          json.selectedProjectIds.some(id => !knownProjectIds.has(id))) {
        throw new Error("Model selected unknown profile entries.");
      }
      // Honor the model's ranking, then fill omitted slots with recent profile
      // entries so a partial model response cannot silently drop available rows.
      json.selectedExperienceIds = [...new Set([
        ...json.selectedExperienceIds,
        ...sortedExperience(input.profile as Profile).map(entry => entry.id),
      ])].slice(0, 4);
      json.selectedProjectIds = [...new Set([
        ...json.selectedProjectIds,
        ...sortedProjects(input.profile as Profile).map(entry => entry.id),
      ])].slice(0, 2);
      const ranked = selectByRequiredEvidence(input.profile as Profile, input.jd,
        json.selectedExperienceIds, json.selectedProjectIds);
      json.selectedExperienceIds = ranked.experienceIds;
      json.selectedProjectIds = ranked.projectIds;
      if ("experienceBulletsById" in json && "projectBulletsById" in json) {
        const experienceBullets = json.experienceBulletsById as Record<string, string[]>;
        const projectBullets = json.projectBulletsById as Record<string, string[]>;
        json.experienceBulletsById = Object.fromEntries(ranked.experienceIds.map(id => [id,
          experienceBullets[id] ?? input.profile.experience.find(entry => entry.id === id)!.bullets]));
        json.projectBulletsById = Object.fromEntries(ranked.projectIds.map(id => [id,
          projectBullets[id] ?? input.profile.projects.find(entry => entry.id === id)!.bullets]));
      }
      if ("outputMarkdown" in json) {
        json.outputMarkdown = renderSelectedResumeMarkdown(input.profile as Profile, json.selectedExperienceIds, json.selectedProjectIds);
      }
    }
    if (input.kind === "resume" && input.mode === "bullets" && json && typeof json === "object") {
      const o = json as Record<string, unknown>;
      const expMap =
        o.experienceBulletsById &&
        typeof o.experienceBulletsById === "object" &&
        !Array.isArray(o.experienceBulletsById)
          ? (o.experienceBulletsById as Record<string, string[]>)
          : {};
      const projMap =
        o.projectBulletsById &&
        typeof o.projectBulletsById === "object" &&
        !Array.isArray(o.projectBulletsById)
          ? (o.projectBulletsById as Record<string, string[]>)
          : {};
      o.metricWarnings = guardResumeBulletFacts(input.profile as Profile, expMap, projMap);
      const ratRaw = o.bulletRationaleByKey;
      const rat =
        ratRaw && typeof ratRaw === "object" && !Array.isArray(ratRaw)
          ? (ratRaw as Record<string, string>)
          : {};
      const effectiveExpIds = input.selectBest && Array.isArray(o.selectedExperienceIds)
        ? (o.selectedExperienceIds as string[])
        : (input.selectedExperienceIds ?? []);
      const effectiveProjIds = input.selectBest && Array.isArray(o.selectedProjectIds)
        ? (o.selectedProjectIds as string[])
        : (input.selectedProjectIds ?? []);
      o.bulletChanges = computeResumeBulletChanges(
        input.profile as Profile,
        effectiveExpIds,
        effectiveProjIds,
        expMap,
        projMap,
        rat,
      );
      delete o.bulletRationaleByKey;
    }
    if (
      input.kind === "applicationAnswer" &&
      json &&
      typeof json === "object"
    ) {
      const o = json as Record<string, unknown>;
      if (typeof o.optimizedAnswer === "string") {
        o.optimizedAnswer = stripSlopCloser(o.optimizedAnswer);
      }
    }
    return Response.json(json);
  } catch {
    // Model returned something that isn't usable JSON. Surface a short, friendly
    // message instead of dumping the entire raw output (often the echoed prompt).
    const snippet = stripThinkingAndNoise(text).replace(/\s+/g, " ").slice(0, 160);
    return new Response(
      `The model didn't return a usable answer. Try again${snippet ? ` (got: "${snippet}…")` : ""}.`,
      { status: 502 },
    );
  }
}
