export type StorageMode = "local" | "cloud";
export const cloudStorageAvailable = process.env.NEXT_PUBLIC_CLOUD_WORKSPACES_ENABLED === "true";
export function defaultStorageMode(): StorageMode {
  return cloudStorageAvailable && process.env.NEXT_PUBLIC_DEFAULT_STORAGE === "cloud" ? "cloud" : "local";
}
export function withoutApiKeys<T extends { geminiApiKey?: string; groqApiKey?: string; anthropicApiKey?: string; aiProviderKeys?: Record<string, string> }>(settings: T): T {
  return { ...settings, geminiApiKey: "", groqApiKey: "", anthropicApiKey: "", aiProviderKeys: {} };
}

/** The settings that hold secrets. They stay on this device and are never synced or exported. */
export function deviceKeySettings(settings: { geminiApiKey?: string; groqApiKey?: string; anthropicApiKey?: string; aiProviderKeys?: Record<string, string> }) {
  return {
    geminiApiKey: settings.geminiApiKey ?? "",
    groqApiKey: settings.groqApiKey ?? "",
    anthropicApiKey: settings.anthropicApiKey ?? "",
    aiProviderKeys: settings.aiProviderKeys ?? {},
  };
}
