export type StorageMode = "local" | "cloud";
/**
 * Signed-in users keep their workspace in their account. A deployment can turn
 * that off (NEXT_PUBLIC_CLOUD_WORKSPACES_ENABLED=false) to keep everything in
 * the browser instead; users don't choose.
 */
export const cloudStorageAvailable = process.env.NEXT_PUBLIC_CLOUD_WORKSPACES_ENABLED !== "false";
/** Where this owner's workspace lives. Guests have no account, so theirs stays in the browser. */
export function storageModeFor(owner: string): StorageMode {
  return cloudStorageAvailable && owner !== "guest" ? "cloud" : "local";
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
