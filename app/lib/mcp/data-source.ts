/**
 * Where an MCP tool call reads and writes the user's data.
 *
 * - cloud: the account's database rows (only when cloud workspaces are on).
 * - device: a snapshot the Chrome extension read from the browser's
 *   IndexedDB. Writes are collected in `writes` and handed back to the
 *   extension, which saves them to the browser (see chrome-extension/mcp-bridge.js).
 */
import { cloudWorkspacesEnabled, loadCloudProfile, loadCloudWorkspace, patchCloudWorkspace, saveCloudProfile } from "@/app/lib/database/cloud-workspace";
import { defaultWorkspacePayload, WorkspacePayloadSchema, type WorkspacePatch, type WorkspacePayload } from "@/app/lib/document-schemas";
import { ProfileSchema, type Profile } from "@/app/lib/profile-model";
import { withoutApiKeys } from "@/app/lib/storage-policy";

export type Snapshot = { profile: Profile; workspace: WorkspacePayload };
/** The document lists a tool may change. Settings are never changed over MCP. */
export type DocsPatch = Pick<WorkspacePatch, "resumes" | "coverLetters" | "applicationAnswerDocs">;
export type DeviceWrites = DocsPatch & { profile?: Profile };

export interface DataSource {
  kind: "cloud" | "device";
  read(): Promise<Snapshot>;
  /** Replaces the profile with `change(current)`. */
  writeProfile(change: (current: Profile) => Profile): Promise<Profile>;
  /** Applies `change(current)`; computed from the latest data so it can't be stale. */
  writeDocs(change: (current: WorkspacePayload) => DocsPatch): Promise<void>;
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
