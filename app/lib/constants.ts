/**
 * Client-safe defaults.
 *
 * These values are needed in the browser (settings form, AI client) as well as
 * on the server, so they cannot read `process.env` directly. Server code layers
 * env overrides on top of them — see app/lib/ai-config.ts.
 */

/** The TailR extension's Chrome Web Store listing. */
export const CHROME_EXTENSION_URL = "https://chromewebstore.google.com/detail/cloemoflhjpenfolneikiaifnoemjjgb";

/** Where a local Ollama daemon listens unless configured otherwise. */
export const DEFAULT_OLLAMA_BASE_URL = "http://127.0.0.1:11434";

/** Model used when the user has not chosen one. */
export const DEFAULT_OLLAMA_MODEL = "llama3.2";

/** Bullets a tailored resume asks for per entry (most people write 2-4); the one-page fit trims from there. */
export const TAILORED_BULLETS_PER_ENTRY = 4;

/** How many experiences and projects a tailored resume picks for a job. */
export const TAILORED_EXPERIENCE_COUNT = 4;
export const TAILORED_PROJECT_COUNT = 2;

/** Entries a cover letter is given to draw its stories from, best fit first. */
export const COVER_LETTER_EXPERIENCE_COUNT = 2;
export const COVER_LETTER_PROJECT_COUNT = 2;

/** Characters of a job posting an application answer is given (after boilerplate is dropped). */
export const ANSWER_JD_CHARS = 2500;

/** How long Ollama keeps the model loaded after a request, so the next answer skips the load. */
export const OLLAMA_KEEP_ALIVE = "30m";

/** Anthropic model used when the user has not chosen one (Settings, or ANTHROPIC_MODEL on the server). */
export const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5";

/** A rate limit: at most `limit` attempts per `windowMs`. See app/lib/rate-limit.ts. */
export type RateLimit = { limit: number; windowMs: number };

/** Sign-ups from one address; each costs a bcrypt hash. */
export const REGISTER_RATE_LIMIT: RateLimit = { limit: 5, windowMs: 60 * 60_000 };
/** Sign-ups across the whole server, a backstop when addresses rotate. */
export const REGISTER_GLOBAL_RATE_LIMIT: RateLimit = { limit: 60, windowMs: 60 * 60_000 };
/** Password attempts against one account. */
export const LOGIN_RATE_LIMIT: RateLimit = { limit: 10, windowMs: 15 * 60_000 };
/** Password attempts from one address, across accounts. */
export const LOGIN_IP_RATE_LIMIT: RateLimit = { limit: 30, windowMs: 15 * 60_000 };
/** AI generations per signed-in user (each can be a paid provider call). */
export const AI_GENERATE_RATE_LIMIT: RateLimit = { limit: 40, windowMs: 10 * 60_000 };

/** Largest résumé PDF a user can upload in place of a built one (2 MB). */
export const MAX_RESUME_UPLOAD_BYTES = 2 * 1024 * 1024;

/* ── MCP server (app/lib/mcp, /api/mcp) ─────────────────────────────────── */
/** Tool calls per user. AI tools also count against AI_GENERATE_RATE_LIMIT. */
export const MCP_RATE_LIMIT: RateLimit = { limit: 120, windowMs: 60_000 };
/** Failed bearer-token checks per IP, so tokens can't be guessed. */
export const MCP_AUTH_FAILURE_RATE_LIMIT: RateLimit = { limit: 30, windowMs: 10 * 60_000 };

/** find_jobs: public Greenhouse / Lever / Ashby boards. */
export const MCP_JOB_SEARCH = {
  maxBoards: 30,            // boards per call
  concurrency: 6,           // boards fetched at once
  fetchTimeoutMs: 12_000,
  maxBoardBytes: 15_000_000, // a big company's whole board with descriptions
  descriptionChars: 8_000,  // kept per job for matching
  defaultLimit: 25,
  maxLimit: 100,
};
/** OAuth dynamic client registrations per IP. */
export const OAUTH_REGISTER_RATE_LIMIT: RateLimit = { limit: 20, windowMs: 60 * 60_000 };
/** OAuth token requests per IP. */
export const OAUTH_TOKEN_RATE_LIMIT: RateLimit = { limit: 60, windowMs: 10 * 60_000 };
/** Lifetimes of OAuth-issued tokens. Personal tokens last until revoked unless given an expiry. */
export const OAUTH_ACCESS_TOKEN_TTL_MS = 60 * 60_000;
export const OAUTH_REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60_000;
export const OAUTH_CODE_TTL_MS = 10 * 60_000;
/** Personal tokens one account may hold at once. */
export const MAX_PERSONAL_TOKENS = 20;
