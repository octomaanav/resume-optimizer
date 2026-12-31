import { z } from "zod";
import { rankEntriesForJd, selectByRequiredEvidence, termsShownIn } from "@/app/lib/resume-selection";
import { relevantJdText, segmentJd } from "@/app/lib/jd-sections";
import { extractJdKeywordsDeterministic } from "@/app/lib/jd-keyword-extract";
import { hasUnsupportedCachePolicy } from "@/app/lib/answer-fact-guard";
import { polishAnswer, sentencesOf, writingTells } from "@/app/lib/answer-style";
import { contentWords, guardResumeBulletFacts } from "@/app/lib/resume-fact-guard";
import { companyFromJd, dropSentences, finishLetter, flattenText, sentencesOf as letterSentences, unsupportedLetterClaims, type LetterEntry } from "@/app/lib/cover-letter-guard";
import { generateOpenAiCompatibleJson } from "@/app/lib/openai-compatible";
import { AI_PROVIDERS, isAiProviderId, missingKeyMessage } from "@/app/lib/ai-providers";
import { generateAnthropicJson } from "@/app/lib/anthropic";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { rateLimit } from "@/app/lib/rate-limit";

import { aiOutputJsonSchema, aiOutputTokenLimit, parseAiOutput, restoreMissingBullets } from "@/app/lib/ai-output-schema";
import { renderSelectedResumeMarkdown } from "@/app/lib/resume-markdown";
import { sortedExperience, sortedProjects } from "@/app/lib/sort-profile";
import { computeResumeBulletChanges } from "@/app/lib/resume-bullet-diff";
import {
  formatOllamaConnectionError,
  getOllamaConfig,
  OLLAMA_DISABLED_MESSAGE,
  ollamaAllowed,
} from "@/app/lib/ollama-config";
import type { Profile } from "@/app/lib/profile-model";
import { AI_CONFIG, GEMINI_MODEL_CANDIDATES } from "@/app/lib/ai-config";
import { AI_GENERATE_RATE_LIMIT, ANSWER_JD_CHARS, COVER_LETTER_EXPERIENCE_COUNT, COVER_LETTER_PROJECT_COUNT, DEFAULT_OLLAMA_BASE_URL, OLLAMA_KEEP_ALIVE, TAILORED_BULLETS_PER_ENTRY } from "@/app/lib/constants";
import { selectStories } from "@/app/lib/story-selection";
import { entriesUsedIn, questionParts, unansweredParts } from "@/app/lib/answer-question";
import { echoedExample } from "@/app/lib/answer-prompt";
import { jdForLetter, letterStyleProblems } from "@/app/lib/cover-letter-prompt";
import { AI_SYSTEM_INSTRUCTION, instructionsFor, outputFormatFor, usesCustomPrompt } from "@/app/lib/ai-prompts";
import { AiPromptsSchema, ResumeOverridesSchema, type ResumeDoc } from "@/app/lib/document-schemas";
import { mergeProfileForResume } from "@/app/lib/merge-profile-for-resume";
import { ProfileSchema } from "@/app/lib/profile-model";

/** Long pasted text is cut to `max` characters rather than rejected. */
const clipped = (max: number) => z.string().optional().default("").transform((text) => text.slice(0, max));

export const GenerateRequestSchema = z.object({
  kind: z.enum([
    "resume",
    "coverLetter",
    "applicationAnswer",
    "profileBullet",
  ]),
  mode: z.enum(["select", "bullets"]).optional().default("select"),
  /** When true with mode=bullets: AI picks best 4 exp + 2 proj AND rewrites bullets in one call. */
  selectBest: z.boolean().optional().default(false),
  /**
   * The base résumé's own edits (the primary résumé's Customize tab). Tailoring
   * starts from the profile with these applied, like that résumé shows it.
   */
  baseResumeOverrides: ResumeOverridesSchema.optional(),
  template: z.string().optional(),
  jd: clipped(60_000),
  coverLetterTemplate: clipped(20_000),
  selectedExperienceIds: z.array(z.string()).optional().default([]),
  selectedProjectIds: z.array(z.string()).optional().default([]),
  skillsMd: clipped(20_000),
  /** Free-form "about me" context: interests, values, goals, project narratives. */
  personalContext: clipped(100_000),
  applicationQuestion: z.string().max(5_000).optional().default(""),
  draftAnswer: z.string().max(20_000).optional().default(""),
  /** Answers already written in the form's other fields; their stories aren't retold. */
  otherAnswers: z.array(z.string().max(2000)).max(6).optional().default([]),
  /** Free-text user guidance, e.g. "use my Backend Intern role and focus on ownership". */
  customInstructions: z.string().max(5_000).optional().default(""),
  /** The user's own prompt and skill per task (Settings → Prompts & skills); blank = built-in. */
  aiPrompts: AiPromptsSchema.optional().default({}),
  /** Field length limits detected from the form (0 = none). */
  maxChars: z.number().int().min(0).max(100_000).catch(0).optional().default(0),
  maxWords: z.number().int().min(0).max(20_000).catch(0).optional().default(0),
  /** Single bullet to rewrite (Profile page; no JD). */
  profileBulletDraft: z.string().max(5_000).optional().default(""),
  /** Short line of context, e.g. role @ company or project name + tech. */
  profileBulletContext: z.string().max(2_000).optional().default(""),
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

export type GenerateInput = z.infer<typeof GenerateRequestSchema>;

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
 * Qwen and similar models: constrain output to the schema, strip reasoning prefixes, fall back
 * to /api/generate if /api/chat returns empty (some Ollama builds differ).
 */
async function ollamaCompleteJson(
  prompt: string,
  baseUrl: string,
  model: string,
  schema: Record<string, unknown>,
  maxTokens: number,
  temperature = OLLAMA_OPTIONS.temperature,
): Promise<string> {
  const options = { ...OLLAMA_OPTIONS, num_predict: maxTokens, temperature };
  const chatBase = {
    model,
    messages: [{ role: "system", content: AI_SYSTEM_INSTRUCTION }, { role: "user", content: prompt }],
    stream: false,
    keep_alive: OLLAMA_KEEP_ALIVE,
    options,
  };

  // Reasoning models (qwen3 etc.) otherwise spend a minute or more thinking per
  // answer. The 400 retry below drops both flags for builds that reject them.
  let r = await ollamaChatOnce(baseUrl, model, {
    ...chatBase,
    format: schema,
    think: false,
  });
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
      system: AI_SYSTEM_INSTRUCTION,
      prompt,
      stream: false,
      keep_alive: OLLAMA_KEEP_ALIVE,
      options,
    };
    let g = await ollamaGenerateOnce(baseUrl, model, {
      ...genBase,
      format: schema,
      think: false,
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

export function buildPrompt(input: GenerateInput): string {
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
    instructionsFor(input.aiPrompts, "bullet"),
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
    outputFormatFor("bullet"),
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
  jd = "",
  toldNames: string[] = [],
): string {
  // Story sections about work another answer already tells are left out, so the
  // model isn't handed the same story again.
  const told = toldNames.map((n) => n.trim().toLowerCase()).filter((n) => n.length >= 3);
  const sections = context.trim()
    .split(/\n(?=#{1,6}\s)/g)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((sec) => !(/^#{1,6}\s/.test(sec) && told.some((n) => sec.split("\n")[0].toLowerCase().includes(n))));
  const text = sections.join("\n\n");
  if (!text || text.length <= budget) return text;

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

  // The question decides most; the posting breaks ties, so "Why Gauntlet?"
  // pulls the notes about what the company actually does.
  const jdWords = contentWords(jd);
  const scored = sections.map((sec) => {
    const lower = sec.toLowerCase();
    let score = 0;
    for (const w of qWords) if (lower.includes(w)) score += 3;
    for (const w of contentWords(sec)) if (jdWords.has(w)) score += 0.25;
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
/** The company an answer is about: from the question ("Why Gauntlet?"), else the posting. */
export function answerCompany(input: GenerateInput): string {
  const q = (input.applicationQuestion ?? "").trim();
  const named = q.match(/\b(?:at|join|with|for|about|choose|why)\s+((?:[A-Z][\w&.'-]*)(?:\s+[A-Z][\w&.'-]*){0,2})\s*\??\s*$/)?.[1]
    ?? q.match(/\b(?:at|join)\s+((?:[A-Z][\w&.'-]*)(?:\s+[A-Z][\w&.'-]*){0,2})\b/)?.[1];
  return (named && !/^(?:I|We|You|The|This|Our|Your)$/.test(named) ? named.replace(/[.'’]s?$/, "") : "") ||
    companyFromJd(input.jd ?? "");
}

/** The posting minus legal and benefits boilerplate, short enough for a small model. */
function jdForAnswer(jd: string): string {
  const kept = segmentJd(jd).filter((s) => s.relevance !== "exclude")
    .map((s) => [s.heading, s.body].filter(Boolean).join("\n")).join("\n\n").trim();
  return (kept || jd).slice(0, ANSWER_JD_CHARS);
}

/** An entry as the model sees it: name, role and its own facts. */
function entryBlock(p: Profile, id: string): string {
  const e = p.experience.find((x) => x.id === id);
  if (e) return [`${e.company} (${e.title})`, ...e.bullets.map((b) => `- ${b}`)].join("\n");
  const pr = p.projects.find((x) => x.id === id);
  if (!pr) return "";
  return [`${pr.name} (project${pr.tech?.length ? `; ${pr.tech.join(", ")}` : ""})`, ...pr.bullets.map((b) => `- ${b}`)].join("\n");
}

export function buildApplicationAnswerPrompt(input: GenerateInput, feedback = "") {
  const p = input.profile as Profile;
  const q = (input.applicationQuestion ?? "").trim();
  const draft = (input.draftAnswer ?? "").trim();
  const jd = (input.jd ?? "").trim();
  const instructions = (input.customInstructions ?? "").trim();
  const maxChars = input.maxChars ?? 0;
  const maxWords = input.maxWords ?? 0;
  const company = answerCompany(input);

  // Only the material this question needs. Sending the whole profile, all the
  // notes and the full posting made answers slow and let the model blend jobs.
  const parts = questionParts(q);
  const others = (input.otherAnswers ?? []).map((a) => a.trim()).filter(Boolean);
  // Stories the form's other answers already tell go last, so each answer brings something new.
  const told = entriesUsedIn(p, others);
  const fresh = (list: string[]) => [...list.filter((id) => !told.has(id)), ...list.filter((id) => told.has(id))];
  const selection = selectStories(p, q);
  const scored = selection.ranked.filter((r) => r.score > 0).map((r) => r.candidate.id);
  const storyIds = fresh(scored.length ? scored : selection.ranked.map((r) => r.candidate.id)).slice(0, 2);
  const jdIds = (() => {
    if (!jd) return [];
    const untold = <T extends { id: string }>(list: T[]) => (list.some((e) => !told.has(e.id)) ? list.filter((e) => !told.has(e.id)) : list);
    const pool: Profile = { ...p, experience: untold(p.experience), projects: untold(p.projects) };
    const r = rankEntriesForJd(pool, jd, sortedExperience(pool).map((e) => e.id), sortedProjects(pool).map((e) => e.id), { experience: 1, projects: 1 });
    return [...r.experienceIds, ...r.projectIds];
  })();
  const ids = [...new Set(selection.storyOptional ? jdIds : [...storyIds, ...jdIds])].slice(0, selection.storyOptional ? 2 : 3);
  const entries = ids.map((id) => entryBlock(p, id)).filter(Boolean);
  const toldNames = [...p.experience, ...p.projects].filter((e) => told.has(e.id)).map((e) => ("company" in e ? e.company : e.name) ?? "");
  const notes = selectRelevantContext((input.personalContext ?? "").trim(), q, AI_CONFIG.personalContextBudget, jd, toldNames);
  const length = maxChars > 0
    ? `At most ${maxChars} characters (aim for about ${Math.floor(maxChars * 0.85)}).`
    : maxWords > 0
      ? `At most ${maxWords} words (aim for about ${Math.floor(maxWords * 0.85)}).`
      : "None given.";

  const block = (title: string, body: string) => (body.trim() ? `${title}:\n${body.trim()}` : "");
  return [
    instructionsFor(input.aiPrompts, "answer"),
    "",
    "Each fact in RELEVANT WORK belongs to the entry it is listed under; never move a number or tool to another job or project.",
    "",
    block("QUESTION", parts.length > 1 ? `${q}\n\nIts parts, all to be answered:\n${parts.map((part, i) => `${i + 1}. ${part}`).join("\n")}` : q),
    block("RELEVANT WORK", entries.join("\n\n")),
    block("NOTES", notes),
    block(`JOB DESCRIPTION${company ? ` (${company})` : ""}`, jd ? jdForAnswer(jd) : ""),
    block("OTHER ANSWERS", others.map((a) => `- ${a.slice(0, 500)}`).join("\n")),
    block("DRAFT", draft),
    block("LENGTH", length),
    block("CANDIDATE'S REQUEST", instructions),
    feedback ? `\n${feedback}` : "",
    outputFormatFor("answer"),
  ].filter(Boolean).join("\n\n");
}

/** Strips prompt scaffolding a small model may echo ("Source bullet 2:", "[1]", "- "). */
function cleanBullet(bullet: string) {
  return String(bullet ?? "").trim()
    .replace(/^(?:(?:source|rewritten)?\s*bullet\s*\d+\s*[:.)-]\s*|\[\d+\]\s*|[-*•]\s+)+/i, "")
    .replace(/\s*\(emphasi[sz]e:[^)]*\)\s*/gi, " ")
    .replace(/\s+/g, " ").trim();
}

/** Long postings bury the requirements; small models do better with less to read. */
const JD_PROMPT_CHARS = 3500;

/**
 * Rewrite-only prompt for entries already chosen (by the user or by
 * rankEntriesForJd). Each entry lists the job skills its own text shows, so the
 * model knows what it may surface; without that, small models either copy the
 * source verbatim or borrow skills from the posting.
 */
function buildBulletRewritePrompt(input: GenerateInput) {
  const p = input.profile;
  const jd = input.jd ?? "";
  const ids = new Set([...(input.selectedExperienceIds ?? []), ...(input.selectedProjectIds ?? [])]);
  const { supportedTerms } = rankEntriesForJd(p as Profile, jd);
  const block = (key: string, heading: string, entry: { id: string; bullets: string[] }) => [
    `### ${key} = "${entry.id}"`,
    heading,
    `Job skills this entry shows: ${(supportedTerms[entry.id] ?? []).join(", ") || "none listed; reframe toward the job's responsibilities"}`,
    ...entry.bullets.slice(0, TAILORED_BULLETS_PER_ENTRY).flatMap((b, i) => {
      const lead = termsShownIn(b, supportedTerms[entry.id] ?? []).slice(0, 4);
      return [`  Source bullet ${i + 1}: ${b.normalize("NFKC")}`,
        `  (Emphasise: ${lead.length ? lead.join(", ") : "what matters most for this job"})`];
    }),
  ].join("\n");
  const entries = [
    ...(p.experience ?? []).filter((e) => ids.has(e.id)).map((e) =>
      block("experienceBulletsById", `${e.title} at ${e.company}`, e)),
    ...(p.projects ?? []).filter((e) => ids.has(e.id)).map((e) =>
      block("projectBulletsById", `Project ${e.name}${e.tech.length ? ` (tech: ${e.tech.join(", ")})` : ""}`, e)),
  ];
  const jobText = relevantJdText(jd).slice(0, JD_PROMPT_CHARS);
  const keySkills = extractJdKeywordsDeterministic(jd).slice(0, 15);

  return [
    instructionsFor(input.aiPrompts, "resume"),
    "",
    `Key job skills: ${keySkills.join(", ") || "(none detected)"}`,
    "",
    "Job description (requirements and responsibilities):",
    jobText,
    "",
    "Entries to rewrite:",
    ...entries,
    "",
    input.skillsMd ? `Extra context from the candidate (do not copy claims from here into bullets):\n${input.skillsMd}\n` : "",
    outputFormatFor("resume"),
    "Now return the JSON.",
  ].join("\n");
}

function buildResumePrompt(input: GenerateInput) {
  const p = input.profile;
  const jd = input.jd ?? "";
  const skillsMd = input.skillsMd ?? "";

  if (input.mode === "bullets") return buildBulletRewritePrompt(input);

  return [
    "You are an expert resume optimizer.",
    input.aiPrompts?.resume?.skill?.trim() ? `Follow the candidate's own guide where it doesn't conflict with the rules below:\n${input.aiPrompts.resume.skill.trim()}` : "",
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

/** The candidate's own material, which every claim in a letter must come from. */
export function coverLetterSources(input: GenerateInput): string {
  return [flattenText(input.profile), input.coverLetterTemplate, input.skillsMd, input.personalContext].join("\n");
}

export function coverLetterEntries(input: GenerateInput): LetterEntry[] {
  return [
    ...input.profile.experience.map((e) => ({ names: [e.company], text: flattenText(e) })),
    ...input.profile.projects.map((e) => ({ names: [e.name], text: flattenText(e) })),
  ];
}

export function buildCoverLetterPrompt(input: GenerateInput, feedback = "") {
  const p = input.profile as Profile;
  const jd = (input.jd ?? "").trim();
  const baseTemplate = (input.coverLetterTemplate ?? "").trim();
  const personalContext = (input.personalContext ?? "").trim();
  const instructions = (input.customInstructions ?? "").trim();
  const company = companyFromJd(jd);

  // The entries that fit this job, so the letter tells one or two relevant
  // stories instead of summarising the whole profile.
  const ranked = rankEntriesForJd(p, jd,
    sortedExperience(p).map((e) => e.id), sortedProjects(p).map((e) => e.id),
    { experience: COVER_LETTER_EXPERIENCE_COUNT, projects: COVER_LETTER_PROJECT_COUNT });
  const dates = (e: { start?: string; end?: string }) => [e.start, e.end].filter(Boolean).join(" – ");
  const entries = [
    ...ranked.experienceIds.map((id) => p.experience.find((e) => e.id === id)!).map((e) =>
      [`${e.title} at ${e.company}${dates(e) ? ` (${dates(e)})` : ""}`, ...e.bullets.map((b) => `- ${b}`)].join("\n")),
    ...ranked.projectIds.map((id) => p.projects.find((e) => e.id === id)!).map((e) =>
      [`Project: ${e.name}${e.tech?.length ? ` (${e.tech.join(", ")})` : ""}`, ...e.bullets.map((b) => `- ${b}`)].join("\n")),
  ];
  const education = p.education.map((e) => [e.degree, e.school, e.end].filter(Boolean).join(", ")).join("; ");
  // Notes about motivation and how the candidate works carry the letter's voice;
  // the posting picks which of their stories' notes come along.
  const notes = selectRelevantContext(personalContext,
    "why this work motivates me what I care about how I work proudest project problems I like solving",
    AI_CONFIG.personalContextBudget, jd);

  const sources = coverLetterSources(input);
  const jobSkills = extractJdKeywordsDeterministic(jd);
  const lacks = jobSkills.filter((s) => !termsShownIn(sources, [s]).length);

  const block = (title: string, body: string) => (body.trim() ? `${title}:\n${body.trim()}` : "");
  return [
    instructionsFor(input.aiPrompts, "coverLetter"),
    "",
    "Each fact in RELEVANT WORK belongs to the entry it is listed under; never move a number or tool to another job or project.",
    lacks.length ? `The job asks for these, which the candidate's material does NOT show: ${lacks.join(", ")}. Don't say or imply they've used them.` : "",
    company
      ? `Open with "Dear ${company} Hiring Team,".`
      : "The posting doesn't plainly name the company. If it does name it somewhere, use it; otherwise open with \"Dear Hiring Team,\" and say \"your team\".",
    `End with "Sincerely," and then ${p.name || "the candidate's name"} on its own line.`,
    "",
    block("CANDIDATE", [p.name, education].filter(Boolean).join("\n")),
    block("RELEVANT WORK", entries.join("\n\n")),
    block("NOTES (the candidate's own words)", notes),
    block(`JOB DESCRIPTION${company ? ` (${company})` : ""}`, jd ? jdForLetter(jd, AI_CONFIG.jdCharLimit) : ""),
    block("BASE LETTER", baseTemplate),
    block("CANDIDATE'S REQUEST", instructions),
    feedback ? `\n${feedback}` : "",
    outputFormatFor("coverLetter"),
  ].filter(Boolean).join("\n\n").replace(/\n{3,}/g, "\n\n");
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

/** Runs the prompt on the chosen provider; a Response means it failed. */
async function generateText(req: Request, input: GenerateInput, prompt: string): Promise<string | Response> {
  const requestedProvider = req.headers.get("x-ai-provider")?.trim();
  const provider = isAiProviderId(requestedProvider) ? requestedProvider : "gemini";
  let text = "";
  if (provider === "anthropic") {
    const result = await generateAnthropicJson(req, prompt);
    if (result instanceof Response) return result;
    text = result;
  } else if (AI_PROVIDERS[provider].openAi) {
    const result = await generateOpenAiCompatibleJson(req, provider, prompt);
    if (result instanceof Response) return result;
    text = result;
  } else if (provider === "ollama") {
    if (!ollamaAllowed()) return new Response(OLLAMA_DISABLED_MESSAGE, { status: 403 });
    try {
      const { baseUrl, model } = getOllamaConfig(req);
      // Near-greedy decoding makes small models hand bullets back verbatim.
      const temperature = input.kind === "resume" && input.mode === "bullets" ? AI_CONFIG.bulletRewriteTemperature : undefined;
      text = await ollamaCompleteJson(prompt, baseUrl, model, aiOutputJsonSchema(input), aiOutputTokenLimit(input, AI_CONFIG.answerDefaultMaxWords), temperature);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return new Response(msg, { status: 502 });
    }
  } else {
    const apiKey = getApiKey(req);
    if (!apiKey) {
      return new Response(
        missingKeyMessage("Gemini"),
        { status: 401 }
      );
    }

    const genAI = new GoogleGenerativeAI(apiKey);
    const modelCandidates = GEMINI_MODEL_CANDIDATES();

    const errors: string[] = [];
    for (const modelId of modelCandidates) {
      try {
        const model = genAI.getGenerativeModel({
          model: modelId,
          systemInstruction: AI_SYSTEM_INSTRUCTION,
          generationConfig: { responseMimeType: "application/json" },
        });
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
  return text;
}

/**
 * Runs one generation for `userId`. `req` carries the AI provider headers
 * (x-ai-provider, x-ai-api-key, …) and the JSON body. Used by the generate
 * route and by the MCP tools.
 */
/** The profile with "**" emphasis markers removed from bullets, details and achievements. */
function withoutBoldMarkers<T>(profile: T): T {
  const strip = (v: unknown): unknown =>
    typeof v === "string" ? v.replace(/\*\*(.+?)\*\*/g, "$1")
      : Array.isArray(v) ? v.map(strip)
      : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, strip(x)]))
      : v;
  return strip(profile) as T;
}

export async function generateForUser(req: Request, userId: string) {
  // Server-side provider keys are shared by every account; cap how fast one account spends them.
  const wait = rateLimit(`ai:${userId}`, AI_GENERATE_RATE_LIMIT);
  if (wait) {
    return new Response(`Too many AI requests. Try again in ${wait}s.`, { status: 429, headers: { "Retry-After": String(wait) } });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return new Response("Invalid JSON body.", { status: 400 });
  }

  const parsed = GenerateRequestSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? ` (${issue.path.join(".")})` : "";
    return new Response(`The request was missing or had an invalid field${where}: ${issue?.message ?? "invalid input"}.`, { status: 400 });
  }

  const input = parsed.data;
  if (input.baseResumeOverrides) {
    const merged = mergeProfileForResume(ProfileSchema.parse(input.profile), { overrides: input.baseResumeOverrides } as ResumeDoc);
    input.profile = merged as unknown as typeof input.profile;
  }
  // "**bold**" is résumé formatting; résumé rewrites keep it (the PDF prints it
  // bold), but letters and answers are plain text, so the model never sees it.
  if (input.kind !== "resume") input.profile = withoutBoldMarkers(input.profile);

  // Choosing entries is ranking, which code does reliably; the model only
  // rewrites what was chosen. Asking a small model to do both in one call made
  // it skip bullets and copy the rest.
  const preselected = input.kind === "resume" && input.mode === "bullets" && input.selectBest;
  if (preselected) {
    const ranked = rankEntriesForJd(input.profile as Profile, input.jd,
      sortedExperience(input.profile as Profile).map((e) => e.id),
      sortedProjects(input.profile as Profile).map((e) => e.id));
    input.selectBest = false;
    input.selectedExperienceIds = ranked.experienceIds;
    input.selectedProjectIds = ranked.projectIds;
  }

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

  const prompt = buildPrompt(input);
  const generated = await generateText(req, input, prompt);
  if (generated instanceof Response) return generated;
  const text = generated;
  if (input.kind === "coverLetter") return finishCoverLetter(req, input, text);
  if (input.kind === "applicationAnswer") return finishAnswer(req, input, text);

  try {
    const json = parseAiOutput(parseJsonFromModelText(text), input);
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
      // Keep only the chosen entries, and give every one of them its bullets
      // even when the model skipped it.
      const pickMap = (raw: unknown, ids: string[]) => {
        const map = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, string[]>) : {};
        return Object.fromEntries(ids.map((id) => [id, Array.isArray(map[id]) ? map[id].map(cleanBullet) : []]));
      };
      const expMap = pickMap(o.experienceBulletsById, input.selectedExperienceIds);
      const projMap = pickMap(o.projectBulletsById, input.selectedProjectIds);
      o.experienceBulletsById = expMap;
      o.projectBulletsById = projMap;
      o.metricWarnings = guardResumeBulletFacts(input.profile as Profile, expMap, projMap, input.jd);
      restoreMissingBullets(input.profile.experience, expMap);
      restoreMissingBullets(input.profile.projects, projMap);
      if (preselected) {
        o.selectedExperienceIds = input.selectedExperienceIds;
        o.selectedProjectIds = input.selectedProjectIds;
      }
      const ratRaw = o.bulletRationaleByKey;
      const rat =
        ratRaw && typeof ratRaw === "object" && !Array.isArray(ratRaw)
          ? (ratRaw as Record<string, string>)
          : {};
      o.bulletChanges = computeResumeBulletChanges(
        input.profile as Profile,
        input.selectedExperienceIds,
        input.selectedProjectIds,
        expMap,
        projMap,
        rat,
      );
      delete o.bulletRationaleByKey;
    }
    return Response.json(json);
  } catch {
    return unusableOutput(text);
  }
}

// Model returned something that isn't usable JSON. Surface a short, friendly
// message instead of dumping the entire raw output (often the echoed prompt).
function unusableOutput(text: string) {
  const snippet = stripThinkingAndNoise(text).replace(/\s+/g, " ").slice(0, 160);
  return new Response(
    `The model didn't return a usable answer. Try again${snippet ? ` (got: "${snippet}…")` : ""}.`,
    { status: 502 },
  );
}

/**
 * Drops trailing sentences until the answer fits the form's limit. A single
 * sentence that is still too long is cut at the last whole word that fits.
 */
export function fitAnswer(answer: string, maxChars: number, maxWords: number): string {
  const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
  const fits = (t: string) => (!maxChars || t.length <= maxChars) && (!maxWords || words(t) <= maxWords);
  const sentences = sentencesOf(answer);
  while (sentences.length > 1 && !fits(sentences.join("").trim())) sentences.pop();
  let out = sentences.join("").trim();
  if (fits(out)) return out;
  if (maxWords && words(out) > maxWords) out = out.split(/\s+/).filter(Boolean).slice(0, maxWords).join(" ");
  if (maxChars && out.length > maxChars) out = out.slice(0, maxChars + 1).replace(/\s+\S*$/, "");
  return out.replace(/[\s,;:–—-]+$/, "");
}

/**
 * Cleans a drafted answer and checks it against the candidate's own material.
 * Sentences with a skill or number they never stated, or a fact moved to the
 * wrong job, are cut; if that would cut most of it, the model gets one more
 * try told what it made up.
 */
async function finishAnswer(req: Request, input: GenerateInput, text: string): Promise<Response> {
  const parse = (raw: string) => {
    try {
      return (parseAiOutput(parseJsonFromModelText(raw), input) as { optimizedAnswer: string }).optimizedAnswer;
    } catch {
      return null;
    }
  };
  let answer = parse(text);
  if (answer === null) return unusableOutput(text);
  const sources = [flattenText(input.profile), input.personalContext, input.draftAnswer, input.skillsMd].join("\n");
  if (hasUnsupportedCachePolicy(answer, sources)) {
    return new Response("Generated answer added an unsupported cache-policy detail. Regenerate the answer, or add the actual implementation facts to Personal Context.", { status: 422 });
  }
  const entries = coverLetterEntries(input);
  const company = answerCompany(input);
  const check = (a: string) => {
    const polished = polishAnswer(a);
    const claims = unsupportedLetterClaims(polished, input.jd, sources, entries, company);
    // Facts lifted from the prompt's fictional example are made up too.
    const echoed = echoedExample(polished.split(/\n\s*\n/).flatMap((para) => letterSentences(para.trim())), `${sources}\n${input.jd ?? ""}`)
      .filter((e) => !claims.some((c) => c.sentence === e.sentence))
      .map((e) => ({ sentence: e.sentence, skills: e.words, numbers: [] as string[] }));
    return [...claims, ...echoed];
  };
  const kept = (a: string, claims: { sentence: string }[]) => dropSentences(polishAnswer(a), claims.map((c) => c.sentence));
  const words = (t: string) => t.split(/\s+/).filter(Boolean).length;

  const parts = questionParts(input.applicationQuestion ?? "");
  const missing = (a: string) => unansweredParts(parts, polishAnswer(a));
  // Phrasing that reads as generated. Only with the built-in prompt: a user's
  // own prompt may want exactly what these checks discourage.
  const builtIn = !usesCustomPrompt(input.aiPrompts, "answer");
  const tellsOf = (a: string) => (builtIn ? writingTells(polishAnswer(a), { question: input.applicationQuestion }) : []);
  // Fewer unsupported claims first, then fewer skipped parts, then fewer tells, then more kept text.
  const cost = (a: string, c: { sentence: string }[]) => c.length * 4 + missing(a).length * 2 + tellsOf(a).length;

  let claims = check(answer);
  // Validate, then revise only what was flagged. Deleting a sentence leaves
  // holes ("it took them…" with no "them"), and redrafting from scratch loses
  // what was already good, so the model edits its own answer once.
  const unanswered = missing(answer);
  const tells = tellsOf(answer);
  if (claims.length || unanswered.length || tells.length) {
    const notes: string[] = [];
    if (claims.length) {
      const madeUp = [...new Set(claims.flatMap((c) => [...c.skills, ...c.numbers]))].join(", ");
      notes.push(`These sentences claim things the candidate's material doesn't show, or put a fact under the wrong job (${madeUp}). Remove or rewrite them using only supported facts:\n${claims.map((c) => `- "${c.sentence}"`).join("\n")}`);
    }
    if (unanswered.length) {
      notes.push(`These parts of the question aren't answered yet. Answer each (if the candidate has no such experience, say so briefly and connect to the closest real experience):\n${unanswered.map((u) => `- ${u}`).join("\n")}`);
    }
    if (tells.length) {
      notes.push(`These make the answer read as AI-written. Rewrite each so it sounds like the candidate talking, using only facts already given:\n${tells.map((t) => (t.sentence ? `- "${t.sentence}": ${t.problem}` : `- ${t.problem}`)).join("\n")}`);
    }
    const retry = await generateText(req, input, buildApplicationAnswerPrompt(input,
      `REVISION:\nYour previous answer:\n${polishAnswer(answer)}\n\n${notes.join("\n\n")}\n\nKeep everything else as it is. Return the full revised answer; it must read as one coherent piece.`));
    const second = typeof retry === "string" ? parse(retry) : null;
    if (second) {
      const secondClaims = check(second);
      const [before, after] = [cost(answer, claims), cost(second, secondClaims)];
      if (after < before || (after === before && words(kept(second, secondClaims)) > words(kept(answer, claims)))) {
        answer = second;
        claims = secondClaims;
      }
    }
  }
  const optimizedAnswer = fitAnswer(kept(answer, claims), input.maxChars, input.maxWords);
  if (!optimizedAnswer.trim()) {
    return new Response("Every sentence in the draft claimed something your profile doesn't show. Add the facts to your Profile or notes, or write a short draft, and try again.", { status: 422 });
  }
  return Response.json({
    optimizedAnswer,
    removedClaims: claims.map((c) => ({ sentence: c.sentence, unsupported: [...c.skills, ...c.numbers] })),
  });
}

type CoverLetterOutput = { title?: string; companyName?: string; outputMarkdown: string };

/** polishAnswer paragraph by paragraph, so a cut sentence can't merge two paragraphs. */
const polishLetter = (letter: string) =>
  letter.split(/\n\s*\n/).map((para) => polishAnswer(para.trim())).filter(Boolean).join("\n\n");

/**
 * Checks a drafted letter against the candidate's own material and for the
 * habits that make it read as generated (stock opening, résumé-line number
 * stacking, self-grading, replies to the posting's AI-screening notice). If
 * anything is flagged the model revises its own letter once, told exactly
 * which sentences and why; the better of the two is kept, and only claims that
 * still aren't supported are cut.
 */
async function finishCoverLetter(req: Request, input: GenerateInput, text: string): Promise<Response> {
  const parse = (raw: string): CoverLetterOutput | null => {
    try {
      const out = parseAiOutput(parseJsonFromModelText(raw), input) as CoverLetterOutput;
      return { ...out, outputMarkdown: polishLetter(out.outputMarkdown) };
    } catch {
      return null;
    }
  };
  let draft = parse(text);
  if (!draft) return unusableOutput(text);

  const sources = coverLetterSources(input);
  const entries = coverLetterEntries(input);
  // The company as the posting spells it; the model's guess only if the posting has it.
  const companyOf = (d: CoverLetterOutput) => {
    const guess = (d.companyName ?? "").trim();
    const at = guess ? input.jd.toLowerCase().indexOf(guess.toLowerCase()) : -1;
    return companyFromJd(input.jd) || (at >= 0 ? input.jd.slice(at, at + guess.length) : "");
  };
  const check = (d: CoverLetterOutput) => unsupportedLetterClaims(d.outputMarkdown, input.jd, sources, entries, companyOf(d));
  const kept = (d: CoverLetterOutput, c: { sentence: string }[]) => dropSentences(d.outputMarkdown, c.map((x) => x.sentence));
  const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
  // Made-up facts weigh most; style problems only decide between honest drafts.
  // Style checks only with the built-in prompt; a user's own may want otherwise.
  const builtIn = !usesCustomPrompt(input.aiPrompts, "coverLetter");
  const styleOf = (d: CoverLetterOutput) => (builtIn ? letterStyleProblems(d.outputMarkdown) : []);
  const cost = (d: CoverLetterOutput, c: unknown[]) => c.length * 3 + styleOf(d).length;

  let claims = check(draft);
  const style = styleOf(draft);
  if (claims.length || style.length) {
    const notes: string[] = [];
    if (claims.length) {
      const madeUp = [...new Set(claims.flatMap((c) => [...c.skills, ...c.numbers]))].join(", ");
      notes.push(`These sentences claim things the candidate's material doesn't show, or put a fact under the wrong job (${madeUp}). Remove or rewrite them using only supported facts:\n${claims.map((c) => `- "${c.sentence}"`).join("\n")}`);
    }
    if (style.length) {
      notes.push(`These make the letter read as generated. Fix each:\n${style.map((s) => (s.sentence ? `- "${s.sentence}": ${s.problem}` : `- ${s.problem}`)).join("\n")}`);
    }
    const retry = await generateText(req, input, buildCoverLetterPrompt(input,
      `REVISION:\nYour previous letter:\n${draft.outputMarkdown}\n\n${notes.join("\n\n")}\n\nKeep what works. Return the full revised letter as the same JSON; it must read as one coherent letter, with no sentence that refers to something no longer there.`));
    const second = typeof retry === "string" ? parse(retry) : null;
    if (second) {
      const secondClaims = check(second);
      const [before, after] = [cost(draft, claims), cost(second, secondClaims)];
      if (after < before || (after === before && words(kept(second, secondClaims)) > words(kept(draft, claims)))) {
        draft = second;
        claims = secondClaims;
      }
    }
  }

  const company = companyOf(draft);
  const letter = finishLetter(kept(draft, claims), input.profile.name, company);
  return Response.json({
    title: draft.title?.trim() || (company ? `Cover letter – ${company}` : "Cover letter"),
    companyName: company,
    outputMarkdown: letter,
    removedClaims: claims.map((c) => ({ sentence: c.sentence, unsupported: [...c.skills, ...c.numbers] })),
  });
}

/* ── Checks without a model call (MCP: the client's own model writes, these verify) ── */

export type DraftIssue = { sentence?: string; problem: string };

/**
 * What finishAnswer would flag in `answer`: claims the candidate's material
 * doesn't support, sentences lifted from the prompt's example, question parts
 * left unanswered and AI-writing tells. `cleaned` is the answer after
 * polishAnswer with unsupported sentences removed and the form's limits applied.
 */
export function checkAnswerDraft(input: GenerateInput, answer: string) {
  const sources = [flattenText(input.profile), input.personalContext, input.draftAnswer, input.skillsMd].join("\n");
  const polished = polishAnswer(answer);
  const claims = unsupportedLetterClaims(polished, input.jd, sources, coverLetterEntries(input), answerCompany(input));
  const echoed = echoedExample(polished.split(/\n\s*\n/).flatMap((para) => letterSentences(para.trim())), `${sources}\n${input.jd ?? ""}`)
    .filter((e) => !claims.some((c) => c.sentence === e.sentence));
  const unanswered = unansweredParts(questionParts(input.applicationQuestion ?? ""), polished);
  const tells = usesCustomPrompt(input.aiPrompts, "answer") ? [] : writingTells(polished, { question: input.applicationQuestion });
  return {
    ok: !claims.length && !echoed.length && !unanswered.length && !tells.length && !hasUnsupportedCachePolicy(polished, sources),
    unsupportedClaims: [
      ...claims.map((c) => ({ sentence: c.sentence, unsupported: [...c.skills, ...c.numbers] })),
      ...echoed.map((e) => ({ sentence: e.sentence, unsupported: e.words })),
    ],
    unansweredParts: unanswered,
    styleProblems: tells.map((t): DraftIssue => ({ sentence: t.sentence, problem: t.problem })),
    cleaned: fitAnswer(dropSentences(polished, [...claims, ...echoed].map((c) => c.sentence)), input.maxChars, input.maxWords),
  };
}

/** What finishCoverLetter would flag in `letter`, plus the letter as it would be sent. */
export function checkCoverLetterDraft(input: GenerateInput, letter: string) {
  const polished = polishLetter(letter);
  const company = companyFromJd(input.jd);
  const claims = unsupportedLetterClaims(polished, input.jd, coverLetterSources(input), coverLetterEntries(input), company);
  const style = usesCustomPrompt(input.aiPrompts, "coverLetter") ? [] : letterStyleProblems(polished);
  return {
    ok: !claims.length && !style.length,
    unsupportedClaims: claims.map((c) => ({ sentence: c.sentence, unsupported: [...c.skills, ...c.numbers] })),
    styleProblems: style.map((s): DraftIssue => ({ sentence: s.sentence, problem: s.problem })),
    cleaned: finishLetter(dropSentences(polished, claims.map((c) => c.sentence)), input.profile.name, company),
  };
}

/**
 * guardResumeBulletFacts on rewritten bullets: returns the bullets as they
 * would be kept (rewrites that add a skill, result or number the entry
 * doesn't state are reverted) and the warnings.
 */
export function checkResumeBullets(input: GenerateInput, experienceBulletsById: Record<string, string[]>, projectBulletsById: Record<string, string[]>) {
  const exp = Object.fromEntries(Object.entries(experienceBulletsById).map(([id, b]) => [id, b.map(cleanBullet)]));
  const proj = Object.fromEntries(Object.entries(projectBulletsById).map(([id, b]) => [id, b.map(cleanBullet)]));
  const warnings = guardResumeBulletFacts(input.profile as Profile, exp, proj, input.jd);
  return { ok: !warnings.length, warnings, experienceBulletsById: exp, projectBulletsById: proj };
}
