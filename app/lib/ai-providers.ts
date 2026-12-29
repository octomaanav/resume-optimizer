/**
 * Every AI provider the app can call. Plain data, safe to import from client
 * and server code. Gemini, Anthropic and Ollama have their own clients; every
 * provider with an `openAi` block goes through the shared OpenAI-compatible
 * client in `openai-compatible.ts`, so adding one is a registry entry here.
 *
 * The Chrome extension keeps a copy of the provider ids in
 * `chrome-extension/sidebar/sidebar.js` (`AI_PROVIDER_IDS`): add new ids there too.
 */

export const AI_PROVIDER_IDS = [
  "gemini",
  "anthropic",
  "openai",
  "xai",
  "mistral",
  "deepseek",
  "groq",
  "openrouter",
  "together",
  "fireworks",
  "cerebras",
  "huggingface",
  "openai-compatible",
  "ollama",
] as const;

export type AiProviderId = (typeof AI_PROVIDER_IDS)[number];

export type AiProviderGroup = "hosted" | "open-weight" | "local";

export interface OpenAiCompatibleConfig {
  /** Fixed endpoint; absent for the user-configured `openai-compatible` provider. */
  baseUrl?: string;
  /** Server env var holding a fallback API key. */
  envKey: string;
  /** Server env var holding a fallback model. */
  envModel: string;
  /** OpenAI's newer models reject `max_tokens`. */
  tokenParam: "max_tokens" | "max_completion_tokens";
  /** Models (by id) that only accept the default temperature. */
  fixedTemperature?: RegExp;
  /** Whether a key is required (a local server usually needs none). */
  keyRequired: boolean;
  /** Output token ceiling; defaults to 8192. Groq's free tier counts it against the rate limit. */
  maxOutputTokens?: number;
}

export interface AiProviderInfo {
  id: AiProviderId;
  label: string;
  group: AiProviderGroup;
  /** One line under the label in Settings. */
  blurb: string;
  defaultModel: string;
  /** Example model ids shown under the model field. */
  modelHint?: string;
  keyPlaceholder?: string;
  /** Where to create a key. */
  keyUrl?: string;
  openAi?: OpenAiCompatibleConfig;
}

export const DEFAULT_OPENAI_COMPATIBLE_BASE_URL = "http://127.0.0.1:1234/v1";

export const AI_PROVIDERS: Record<AiProviderId, AiProviderInfo> = {
  gemini: {
    id: "gemini", label: "Google Gemini", group: "hosted",
    blurb: "Gemini 2.5 Flash and Pro.", defaultModel: "gemini-2.5-flash",
    keyPlaceholder: "AIza…", keyUrl: "https://aistudio.google.com/apikey",
  },
  anthropic: {
    id: "anthropic", label: "Anthropic Claude", group: "hosted",
    blurb: "Claude Opus, Sonnet and Haiku.", defaultModel: "claude-opus-5-5",
    modelHint: "For example claude-opus-5-5, claude-sonnet-5-5 or claude-haiku-5-5.",
    keyPlaceholder: "sk-ant-…", keyUrl: "https://console.anthropic.com/settings/keys",
  },
  openai: {
    id: "openai", label: "OpenAI", group: "hosted",
    blurb: "GPT models.", defaultModel: "gpt-5-mini",
    modelHint: "For example gpt-5, gpt-5-mini or gpt-4.1.",
    keyPlaceholder: "sk-…", keyUrl: "https://platform.openai.com/api-keys",
    openAi: {
      baseUrl: "https://api.openai.com/v1", envKey: "OPENAI_API_KEY", envModel: "OPENAI_MODEL",
      tokenParam: "max_completion_tokens", fixedTemperature: /^(gpt-5|o\d)/, keyRequired: true,
    },
  },
  xai: {
    id: "xai", label: "xAI Grok", group: "hosted",
    blurb: "Grok models from xAI.", defaultModel: "grok-4",
    modelHint: "For example grok-4 or grok-3-mini.",
    keyPlaceholder: "xai-…", keyUrl: "https://console.x.ai",
    openAi: {
      baseUrl: "https://api.x.ai/v1", envKey: "XAI_API_KEY", envModel: "XAI_MODEL",
      tokenParam: "max_tokens", keyRequired: true,
    },
  },
  mistral: {
    id: "mistral", label: "Mistral", group: "hosted",
    blurb: "Mistral Large, Medium and the open Mistral models.", defaultModel: "mistral-medium-latest",
    modelHint: "For example mistral-large-latest, mistral-medium-latest or mistral-small-latest.",
    keyUrl: "https://console.mistral.ai/api-keys",
    openAi: {
      baseUrl: "https://api.mistral.ai/v1", envKey: "MISTRAL_API_KEY", envModel: "MISTRAL_MODEL",
      tokenParam: "max_tokens", keyRequired: true,
    },
  },
  deepseek: {
    id: "deepseek", label: "DeepSeek", group: "hosted",
    blurb: "DeepSeek's own API.", defaultModel: "deepseek-chat",
    modelHint: "deepseek-chat or deepseek-reasoner.",
    keyPlaceholder: "sk-…", keyUrl: "https://platform.deepseek.com/api_keys",
    openAi: {
      baseUrl: "https://api.deepseek.com/v1", envKey: "DEEPSEEK_API_KEY", envModel: "DEEPSEEK_MODEL",
      tokenParam: "max_tokens", keyRequired: true,
    },
  },
  groq: {
    id: "groq", label: "Groq", group: "open-weight",
    blurb: "Fast hosted gpt-oss, Llama, Qwen and Kimi.", defaultModel: "openai/gpt-oss-120b",
    modelHint: "For example openai/gpt-oss-120b, llama-3.3-70b-versatile or qwen/qwen3-32b.",
    keyPlaceholder: "gsk_…", keyUrl: "https://console.groq.com/keys",
    openAi: {
      baseUrl: "https://api.groq.com/openai/v1", envKey: "GROQ_API_KEY", envModel: "GROQ_MODEL",
      tokenParam: "max_completion_tokens", keyRequired: true, maxOutputTokens: 4096,
    },
  },
  openrouter: {
    id: "openrouter", label: "OpenRouter", group: "open-weight",
    blurb: "One key for hundreds of open and closed models.", defaultModel: "meta-llama/llama-3.3-70b-instruct",
    modelHint: "Any OpenRouter id, e.g. qwen/qwen3-235b-a22b, deepseek/deepseek-chat-v3.1, moonshotai/kimi-k2.",
    keyPlaceholder: "sk-or-…", keyUrl: "https://openrouter.ai/keys",
    openAi: {
      baseUrl: "https://openrouter.ai/api/v1", envKey: "OPENROUTER_API_KEY", envModel: "OPENROUTER_MODEL",
      tokenParam: "max_tokens", keyRequired: true,
    },
  },
  together: {
    id: "together", label: "Together AI", group: "open-weight",
    blurb: "Hosted Llama, Qwen, DeepSeek and more.", defaultModel: "meta-llama/Llama-3.3-70B-Instruct-Turbo",
    modelHint: "For example Qwen/Qwen2.5-72B-Instruct-Turbo or deepseek-ai/DeepSeek-V3.",
    keyUrl: "https://api.together.ai/settings/api-keys",
    openAi: {
      baseUrl: "https://api.together.xyz/v1", envKey: "TOGETHER_API_KEY", envModel: "TOGETHER_MODEL",
      tokenParam: "max_tokens", keyRequired: true,
    },
  },
  fireworks: {
    id: "fireworks", label: "Fireworks AI", group: "open-weight",
    blurb: "Hosted open-weight models.", defaultModel: "accounts/fireworks/models/llama-v3p3-70b-instruct",
    modelHint: "For example accounts/fireworks/models/qwen3-235b-a22b.",
    keyPlaceholder: "fw_…", keyUrl: "https://fireworks.ai/account/api-keys",
    openAi: {
      baseUrl: "https://api.fireworks.ai/inference/v1", envKey: "FIREWORKS_API_KEY", envModel: "FIREWORKS_MODEL",
      tokenParam: "max_tokens", keyRequired: true,
    },
  },
  cerebras: {
    id: "cerebras", label: "Cerebras", group: "open-weight",
    blurb: "Very fast gpt-oss, Llama and Qwen.", defaultModel: "gpt-oss-120b",
    modelHint: "For example gpt-oss-120b or qwen-3-32b.",
    keyPlaceholder: "csk-…", keyUrl: "https://cloud.cerebras.ai",
    openAi: {
      baseUrl: "https://api.cerebras.ai/v1", envKey: "CEREBRAS_API_KEY", envModel: "CEREBRAS_MODEL",
      tokenParam: "max_completion_tokens", keyRequired: true,
    },
  },
  huggingface: {
    id: "huggingface", label: "Hugging Face", group: "open-weight",
    blurb: "Inference Providers router for Hub models.", defaultModel: "openai/gpt-oss-120b",
    modelHint: "Any Hub model id, e.g. Qwen/Qwen3-235B-A22B or deepseek-ai/DeepSeek-V3.",
    keyPlaceholder: "hf_…", keyUrl: "https://huggingface.co/settings/tokens",
    openAi: {
      baseUrl: "https://router.huggingface.co/v1", envKey: "HF_TOKEN", envModel: "HF_MODEL",
      tokenParam: "max_tokens", keyRequired: true,
    },
  },
  "openai-compatible": {
    id: "openai-compatible", label: "OpenAI-compatible server", group: "local",
    blurb: "LM Studio, vLLM, llama.cpp, LocalAI or any /v1 endpoint.", defaultModel: "",
    modelHint: "The model name your server lists at /v1/models.",
    openAi: {
      envKey: "OPENAI_COMPATIBLE_API_KEY", envModel: "OPENAI_COMPATIBLE_MODEL",
      tokenParam: "max_tokens", keyRequired: false,
    },
  },
  ollama: {
    id: "ollama", label: "Ollama", group: "local",
    blurb: "Runs on the app server's machine.", defaultModel: "llama3.2",
  },
};

export const AI_PROVIDER_GROUPS: { id: AiProviderGroup; label: string }[] = [
  { id: "hosted", label: "Hosted APIs" },
  { id: "open-weight", label: "Open-weight model hosts" },
  { id: "local", label: "Local / self-hosted" },
];

export function isAiProviderId(value: unknown): value is AiProviderId {
  return typeof value === "string" && (AI_PROVIDER_IDS as readonly string[]).includes(value);
}

/**
 * What a user sees when the chosen provider has no key: where to add it, in
 * the app's words. (Whoever runs the server can also set the provider's env
 * key; .env.example says so.)
 */
export function missingKeyMessage(label: string): string {
  return `No ${label} API key yet. Add your key in TailR → Settings → AI provider, or pick another provider there.`;
}
