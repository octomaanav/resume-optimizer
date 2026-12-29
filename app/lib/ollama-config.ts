import { OLLAMA_DEFAULTS } from "./ai-config";
import { DEFAULT_OLLAMA_BASE_URL } from "./constants";

/** Shared Ollama URL/model resolution for API routes. */
export function normalizeOllamaBaseUrl(url: string): string {
  let u = url.trim().replace(/\/$/, "");
  u = u.replace(/^http:\/\/localhost(?::\d+)?/i, (m) =>
    m.replace(/localhost/i, "127.0.0.1"),
  );
  return u;
}

/**
 * The Ollama base URL comes from the caller, so the server fetches whatever
 * address a signed-in user names. That is only safe where the user owns the
 * server: allowed in development, and in production only with ALLOW_OLLAMA=true.
 */
export function ollamaAllowed(): boolean {
  const flag = process.env.ALLOW_OLLAMA?.trim().toLowerCase();
  if (flag === "true") return true;
  if (flag === "false") return false;
  return process.env.NODE_ENV !== "production";
}

export const OLLAMA_DISABLED_MESSAGE =
  "Ollama is disabled on this hosted deployment. Run the app locally to use device-local Ollama.";

export function getOllamaConfig(req: Request) {
  const requested = req.headers.get("x-ollama-base-url")?.trim();
  // Only plain http(s) origins; anything else falls back to the server's own setting.
  const raw =
    requested && /^https?:\/\/[^\s/?#]+\/?$/i.test(requested)
      ? requested
      : OLLAMA_DEFAULTS.baseUrl;
  const model =
    req.headers.get("x-ollama-model")?.trim() ||
    OLLAMA_DEFAULTS.model;
  return { baseUrl: normalizeOllamaBaseUrl(raw), model };
}

export function formatOllamaConnectionError(
  baseUrl: string,
  model: string,
  cause: unknown,
): string {
  if (cause instanceof Error && cause.name === "TimeoutError") {
    return `Ollama is running but "${model}" took too long to answer. Try again, or pick a smaller model or a hosted provider in Settings.`;
  }
  const detail =
    cause instanceof Error ? cause.message : String(cause ?? "unknown error");
  return [
    `Cannot reach Ollama at ${baseUrl}.`,
    "",
    "1. Start Ollama:  ollama serve",
    `2. Pull the model: ollama pull ${model}`,
    `3. In web app Settings, confirm Ollama base URL is ${DEFAULT_OLLAMA_BASE_URL}`,
    "",
    `(${detail})`,
  ].join("\n");
}
