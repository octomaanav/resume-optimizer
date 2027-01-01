/**
 * Where an MCP tool call reads and writes the user's data.
 *
 * - cloud: the account's database rows (only when cloud workspaces are on).
 * - device: a snapshot the Chrome extension read from the browser's
 *   IndexedDB. Writes are collected in `writes` and handed back to the
 *   extension, which saves them to the browser (see chrome-extension/mcp-bridge.js).
 */
import { cloudWorkspacesEnabled, loadCloudProfile, loadCloudWorkspace, patchCloudWorkspace, saveCloudProfile } from "@/app/lib/database/cloud-workspace";
import { AiPromptsSchema, defaultWorkspacePayload, WorkspacePayloadSchema, type WorkspacePatch, type WorkspacePayload } from "@/app/lib/document-schemas";
import type { AiPrompts } from "@/app/lib/ai-prompts";
import { ProfileSchema, type Profile } from "@/app/lib/profile-model";
import { withoutApiKeys } from "@/app/lib/storage-policy";

export type Snapshot = { profile: Profile; workspace: WorkspacePayload };
/** The document lists and optimization records a tool may change. Settings are never changed over MCP, except the notes below. */
export type DocsPatch = Pick<
  WorkspacePatch,
  "resumes" | "coverLetters" | "applicationAnswerDocs" | "applications" | "resumeOptimizations" | "coverLetterOptimizations"
>;
/**
 * The settings MCP may change: the two free-text notes (Settings → Skills notes /
 * Personal context) and the writing prompts and skills (Settings → Prompts &
 * skills). Never provider choice or API keys.
 */
export type Notes = { skillsMd: string; personalContext: string; aiPrompts: AiPrompts };
export type DeviceWrites = DocsPatch & { profile?: Profile; notes?: Partial<Notes> };

const notesOf = (ws: WorkspacePayload): Notes => ({
  skillsMd: ws.settings.skillsMd ?? "", personalContext: ws.settings.personalContext ?? "", aiPrompts: ws.settings.aiPrompts ?? {},
});
const onlyNotes = (patch: Partial<Notes>): Partial<Notes> => ({
  ...(typeof patch.skillsMd === "string" ? { skillsMd: patch.skillsMd } : {}),
  ...(typeof patch.personalContext === "string" ? { personalContext: patch.personalContext } : {}),
  ...(patch.aiPrompts && typeof patch.aiPrompts === "object" ? { aiPrompts: AiPromptsSchema.parse(patch.aiPrompts) } : {}),
});

export interface DataSource {
  kind: "cloud" | "device";
  read(): Promise<Snapshot>;
  /** Replaces the profile with `change(current)`. */
  writeProfile(change: (current: Profile) => Profile): Promise<Profile>;
  /** Applies `change(current)`; computed from the latest data so it can't be stale. */
  writeDocs(change: (current: WorkspacePayload) => DocsPatch): Promise<void>;
  /** Changes the notes to `change(current)`, field by field; nothing else in settings. */
  writeNotes(change: (current: Notes) => Partial<Notes>): Promise<Notes>;
}

export function cloudSource(userId: string): DataSource {
  return {
    kind: "cloud",
    async read() {
      const [profile, workspace] = await Promise.all([loadCloudProfile(userId), loadCloudWorkspace(userId)]);
      return { profile, workspace };
    },
    async writeProfile(change) {
      const next = ProfileSchema.parse(change(await loadCloudProfile(userId)));
      await saveCloudProfile(userId, next);
      return next;
    },
    async writeDocs(change) {
      await patchCloudWorkspace(userId, (current) => change(current));
    },
    async writeNotes(change) {
      const merged = await patchCloudWorkspace(userId, (current) => ({ settings: onlyNotes(change(notesOf(current))) }));
      return notesOf(merged);
    },
  };
}

export function deviceSource(snapshot: { profile: unknown; workspace: unknown }): DataSource & { writes: DeviceWrites } {
  const profile = ProfileSchema.parse(snapshot.profile ?? {});
  // A workspace saved by an older app version may lack newer keys; defaults fill them.
  const stored = snapshot.workspace && typeof snapshot.workspace === "object" ? snapshot.workspace : {};
  const parsed = WorkspacePayloadSchema.parse({ ...defaultWorkspacePayload(), ...stored });
  let current: Snapshot = { profile, workspace: { ...parsed, settings: withoutApiKeys(parsed.settings) } };
  const writes: DeviceWrites = {};
  return {
    kind: "device",
    writes,
    async read() {
      return current;
    },
    async writeProfile(change) {
      const next = ProfileSchema.parse(change(current.profile));
      current = { ...current, profile: next };
      writes.profile = next;
      return next;
    },
    async writeDocs(change) {
      const patch = change(current.workspace);
      current = { ...current, workspace: WorkspacePayloadSchema.parse({ ...current.workspace, ...patch }) };
      Object.assign(writes, patch);
    },
    async writeNotes(change) {
      const patch = onlyNotes(change(notesOf(current.workspace)));
      current = { ...current, workspace: { ...current.workspace, settings: { ...current.workspace.settings, ...patch } } };
      writes.notes = { ...writes.notes, ...patch };
      return notesOf(current.workspace);
    },
  };
}

/** The data source for the remote server, or why there is none. */
export function remoteSource(userId: string): { source: DataSource | null; reason: string } {
  if (cloudWorkspacesEnabled()) return { source: cloudSource(userId), reason: "" };
  return {
    source: null,
    reason:
      "This TailR server keeps each account's profile and documents in the user's browser, not on the server, so remote tools can't read them. " +
      "Use the local TailR bridge (mcp-bridge/README.md), which reads them through the Chrome extension, or ask the server owner to turn on cloud workspaces.",
  };
}
