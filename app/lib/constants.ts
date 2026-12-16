/**
 * Client-safe defaults.
 *
 * These values are needed in the browser (settings form, AI client) as well as
 * on the server, so they cannot read `process.env` directly. Server code layers
 * env overrides on top of them — see app/lib/ai-config.ts.
 */

/** Where a local Ollama daemon listens unless configured otherwise. */
export const DEFAULT_OLLAMA_BASE_URL = "http://127.0.0.1:11434";

/** Model used when the user has not chosen one. */
export const DEFAULT_OLLAMA_MODEL = "llama3.2";
