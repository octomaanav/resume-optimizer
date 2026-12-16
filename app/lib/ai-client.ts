import type { Settings } from "./storage";
import {
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
} from "./constants";

/** Headers for `/api/ai/generate` — Gemini or local Ollama. */
export function buildAiHeaders(settings: Settings): Record<string, string> {
  const provider = settings.aiProvider ?? "gemini";
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-ai-provider": provider,
  };
  if (provider === "ollama") {
    headers["x-ollama-base-url"] = (
      settings.ollamaBaseUrl ?? DEFAULT_OLLAMA_BASE_URL
    ).trim();
    headers["x-ollama-model"] = (settings.ollamaModel ?? DEFAULT_OLLAMA_MODEL).trim();
  } else if (provider === "groq") {
    if (settings.groqApiKey?.trim()) headers["x-groq-api-key"] = settings.groqApiKey.trim();
    if (settings.groqModel?.trim()) headers["x-groq-model"] = settings.groqModel.trim();
  } else {
    const key = settings.geminiApiKey?.trim();
    if (key) headers["x-gemini-api-key"] = key;
  }
  return headers;
}
