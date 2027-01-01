/**
 * Client-safe defaults.
 *
 * These values are needed in the browser (settings form, AI client) as well as
 * on the server, so they cannot read `process.env` directly. Server code layers
 * env overrides on top of them — see app/lib/ai-config.ts.
 */

/** The Tailr extension's Chrome Web Store listing. */
export const CHROME_EXTENSION_URL = "https://chromewebstore.google.com/detail/cloemoflhjpenfolneikiaifnoemjjgb";
/** The open-source Tailr repository on GitHub. */
export const GITHUB_REPO_URL = "https://github.com/octomaanav/resume-optimizer";
/** Where "Send feedback" in the app and on the landing page writes to. */
export const FEEDBACK_EMAIL = "maanav.vashist@gmail.com";

/** A mailto: link for feedback, naming the page it was sent from (never any workspace data). */
export function feedbackMailto(page?: string): string {
  const subject = "Tailr feedback";
  const body = page ? `\n\n\n(Sent from ${page})` : "";
  return `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(subject)}${body ? `&body=${encodeURIComponent(body)}` : ""}`;
}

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
/** Password attempts against one account from one address. */
export const LOGIN_RATE_LIMIT: RateLimit = { limit: 10, windowMs: 15 * 60_000 };
/**
 * Password attempts against one account from all addresses. Far above
 * LOGIN_RATE_LIMIT, so someone guessing from one address can't lock the owner
 * out; it only slows guessing spread over many addresses.
 */
export const LOGIN_ACCOUNT_RATE_LIMIT: RateLimit = { limit: 100, windowMs: 15 * 60_000 };
/** Password attempts from one address, across accounts. */
export const LOGIN_IP_RATE_LIMIT: RateLimit = { limit: 30, windowMs: 15 * 60_000 };
/** AI generations per signed-in user (each can be a paid provider call). */
export const AI_GENERATE_RATE_LIMIT: RateLimit = { limit: 40, windowMs: 10 * 60_000 };

/** Largest résumé PDF a user can upload in place of a built one (2 MB). */
export const MAX_RESUME_UPLOAD_BYTES = 2 * 1024 * 1024;

/* ── MCP server (app/lib/mcp, /api/mcp) ─────────────────────────────────── */
/** Tool calls per user. AI tools also count against AI_GENERATE_RATE_LIMIT. */
export const MCP_RATE_LIMIT: RateLimit = { limit: 120, windowMs: 60_000 };

/** find_jobs: public Greenhouse / Lever / Ashby boards. */
export const MCP_JOB_SEARCH = {
  maxBoards: 30,            // boards per call
  concurrency: 2,           // boards fetched at once; big boards are several MB each on a 512 MB host
  fetchTimeoutMs: 12_000,
  maxBoardBytes: 15_000_000, // a big company's whole board with descriptions
  descriptionChars: 8_000,  // kept per job for matching
  defaultLimit: 25,
  maxLimit: 100,
};
/**
 * OAuth dynamic client registrations per IP. Hosted AI apps (claude.ai,
 * ChatGPT) register and refresh for all their users from a few shared
 * addresses, so these are generous.
 */
export const OAUTH_REGISTER_RATE_LIMIT: RateLimit = { limit: 200, windowMs: 60 * 60_000 };
/** OAuth token requests per IP (see above). */
export const OAUTH_TOKEN_RATE_LIMIT: RateLimit = { limit: 1_000, windowMs: 10 * 60_000 };
/** Lifetimes of OAuth-issued tokens. Personal tokens last until revoked unless given an expiry. */
export const OAUTH_ACCESS_TOKEN_TTL_MS = 60 * 60_000;
export const OAUTH_REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60_000;
export const OAUTH_CODE_TTL_MS = 10 * 60_000;
/** Personal tokens one account may hold at once. */
export const MAX_PERSONAL_TOKENS = 20;
