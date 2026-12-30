import type { Settings } from "./storage";
import {
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
  DEFAULT_ANTHROPIC_MODEL,
} from "./constants";
import { AI_PROVIDERS, DEFAULT_OPENAI_COMPATIBLE_BASE_URL } from "./ai-providers";

/** Headers for `/api/ai/generate`. Provider ids and defaults come from `ai-providers.ts`. */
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
  } else if (provider === "anthropic") {
    if (settings.anthropicApiKey?.trim()) headers["x-anthropic-api-key"] = settings.anthropicApiKey.trim();
    headers["x-anthropic-model"] = (settings.anthropicModel || DEFAULT_ANTHROPIC_MODEL).trim();
  } else if (provider === "groq") {
    if (settings.groqApiKey?.trim()) headers["x-groq-api-key"] = settings.groqApiKey.trim();
    if (settings.groqModel?.trim()) headers["x-groq-model"] = settings.groqModel.trim();
  } else if (provider !== "gemini" && AI_PROVIDERS[provider]?.openAi) {
    const key = settings.aiProviderKeys?.[provider]?.trim();
    const model = settings.aiProviderModels?.[provider]?.trim();
    if (key) headers["x-ai-api-key"] = key;
    if (model) headers["x-ai-model"] = model;
    if (provider === "openai-compatible") {
      headers["x-ai-base-url"] = (settings.openAiCompatibleBaseUrl || DEFAULT_OPENAI_COMPATIBLE_BASE_URL).trim();
    }
  } else {
    const key = settings.geminiApiKey?.trim();
    if (key) headers["x-gemini-api-key"] = key;
  }
  return headers;
}

/** True once the chosen provider can be called: it has a key, or needs none (Ollama, a self-hosted server). */
export function hasAiKey(settings: Settings): boolean {
  const provider = settings.aiProvider ?? "gemini";
  if (provider === "ollama" || provider === "openai-compatible") return true;
  if (provider === "anthropic") return Boolean(settings.anthropicApiKey?.trim());
  if (provider === "groq") return Boolean(settings.groqApiKey?.trim() || settings.aiProviderKeys?.groq?.trim());
  if (provider === "gemini") return Boolean(settings.geminiApiKey?.trim());
  return Boolean(settings.aiProviderKeys?.[provider]?.trim());
}
