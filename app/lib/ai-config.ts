/**
 * Tunables for AI generation.
 *
 * Collected here rather than inlined at call sites so behaviour can be changed
 * without editing prompt logic, and overridden per deployment via env vars.
 */
import {
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
} from "./constants";

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function listFromEnv(name: string, fallback: string[]): string[] {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const items = raw.split(",").map((s) => s.trim()).filter(Boolean);
  return items.length ? items : fallback;
}

export const AI_CONFIG = {
  /** Word ceiling for an application answer when the form states no limit. */
  get answerDefaultMaxWords() {
    return intFromEnv("AI_ANSWER_MAX_WORDS", 220);
  },
  /** Characters of personal context sent with a single answer request. */
  get personalContextBudget() {
    return intFromEnv("AI_CONTEXT_BUDGET_CHARS", 4000);
  },
  /** How many ranked story candidates are described to the model. */
  get storyCandidateLimit() {
    return intFromEnv("AI_STORY_CANDIDATES", 3);
  },
  /** Characters of a job description passed through to prompts. */
  get jdCharLimit() {
    return intFromEnv("AI_JD_CHAR_LIMIT", 12000);
  },
  /** Ollama sampling temperature for resume bullet rewrites (0-1). */
  get bulletRewriteTemperature() {
    const n = Number.parseFloat(process.env.AI_BULLET_TEMPERATURE ?? "");
    return Number.isFinite(n) && n >= 0 && n <= 1 ? n : 0.6;
  },
} as const;

/** Ollama defaults, overridable by env or per-request headers. */
export const OLLAMA_DEFAULTS = {
  get baseUrl() {
    return process.env.OLLAMA_HOST?.trim() || DEFAULT_OLLAMA_BASE_URL;
  },
  get model() {
    return process.env.OLLAMA_MODEL?.trim() || DEFAULT_OLLAMA_MODEL;
  },
  get timeoutMs() {
    return intFromEnv("OLLAMA_TIMEOUT_MS", 8000);
  },
} as const;

/**
 * Gemini model ids tried in order. Overridable with GEMINI_MODELS (comma
 * separated) so a new model can be adopted without a code change.
 */
export const GEMINI_MODEL_CANDIDATES = (): string[] => {
  const preferred = process.env.GEMINI_MODEL?.trim();
  const list = listFromEnv("GEMINI_MODELS", [
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-2.5-pro",
    "gemini-flash-latest",
    "gemini-pro-latest",
  ]);
  return [preferred, ...list].filter((v): v is string => Boolean(v));
};
