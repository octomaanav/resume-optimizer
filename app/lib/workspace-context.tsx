"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useSession } from "next-auth/react";
import { storageModeFor, withoutApiKeys, deviceKeySettings, type StorageMode } from "./storage-policy";
import { readLocalWorkspace, saveLocalProfile, patchLocalWorkspace, replaceLocalWorkspace, parseLocalSnapshot, saveDeviceSettings, hasSavedContent, keysOnlySnapshot, type LocalSnapshot } from "./local-workspace";
import { saveDatabaseProfile } from "@/app/lib/database-profiles-api";
import { fetchDatabaseProfile } from "@/app/lib/database-profiles-api";
import {
  defaultWorkspacePayload,
  type ResumeDoc,
  type WorkspacePatch,
  type WorkspacePayload,
} from "@/app/lib/document-schemas";
import {
  ProfileSchema,
  migrateLegacyProfileSkills,
  type Profile,
} from "@/app/lib/profile-model";
import { reconcileWorkspace, sameSnapshot } from "./workspace-reconcile";
import { readUploadWording, uploadNeedsReading } from "./resume-upload";
import { profileEntryKey } from "./resume-text-import";
import { fetchWorkspaceMe, patchWorkspaceMe } from "@/app/lib/workspace-api";
import { asListChanges } from "@/app/lib/database/workspace-row";

type WorkspaceContextValue = {
  storageMode: StorageMode;
  /** Data this browser held from before workspaces moved to the account, when the account already had its own. */
  browserCopy: LocalSnapshot | null;
  adoptBrowserCopy: () => Promise<void>;
  discardBrowserCopy: () => Promise<void>;
  exportSnapshot: () => Promise<LocalSnapshot>;
  restoreSnapshot: (snapshot: unknown) => Promise<void>;
  ready: boolean;
  loadError: string | null;
  workspace: WorkspacePayload;
  setWorkspace: Dispatch<SetStateAction<WorkspacePayload>>;
  patchWorkspace: (p: WorkspacePatch) => Promise<void>;
  profile: Profile;
  setProfile: Dispatch<SetStateAction<Profile>>;
  saveProfileToCloud: (p: Profile) => Promise<void>;
  /** The profile has edits that aren't saved yet. */
  profileDirty: boolean;
  refresh: () => Promise<void>;
};

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { data: session, status } = useSession();
  const owner = session?.user?.id ?? "guest";
  if (status === "loading") return <p role="status" className="p-6 text-sm text-muted">Opening your workspace…</p>;
  return <OwnedWorkspace key={owner} owner={owner}>{children}</OwnedWorkspace>;
}

function OwnedWorkspace({ children, owner }: { children: ReactNode; owner: string }) {
  const storageMode = storageModeFor(owner);
  const [browserCopy, setBrowserCopy] = useState<LocalSnapshot | null>(null);
  const browserCopyChecked = useRef(false);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile>(() =>
    ProfileSchema.parse({}),
  );
  const [workspace, setWorkspace] = useState<WorkspacePayload>(() =>
    defaultWorkspacePayload(),
  );

  const profileBaseline = useRef(ProfileSchema.parse({}));
  // The same baseline as state, so pages can tell when the profile has unsaved edits.
  const [savedProfile, setSavedProfile] = useState<Profile>(() => ProfileSchema.parse({}));
  const workspaceBaseline = useRef(defaultWorkspacePayload());
  const refreshVersion = useRef(0);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());

  const refresh = useCallback(async () => {
    const version = ++refreshVersion.current;
    const oldProfile = profileBaseline.current;
    const oldWorkspace = workspaceBaseline.current;
    try {
      // The extension reads this to know where the workspace lives.
      localStorage.setItem(`resume-storage-mode:${owner}`, storageMode);
      let ws: WorkspacePayload;
      let prof: Profile;
      if (storageMode === "local") {
        const snapshot = await readLocalWorkspace(owner);
        ws = snapshot.workspace; prof = snapshot.profile;
      } else {
      [ws, prof] = await Promise.all([
        fetchWorkspaceMe(),
        fetchDatabaseProfile().catch(error => {
          if (error instanceof Error && error.message === "Unauthorized") return ProfileSchema.parse({});
          throw error;
        }),
      ]);
      let device = await readLocalWorkspace(owner);
      if (!browserCopyChecked.current) {
        browserCopyChecked.current = true;
        if (hasSavedContent(device)) {
          if (hasSavedContent({ version: 1, profile: prof, workspace: ws })) {
            setBrowserCopy(device);
          } else {
            // Data saved in this browser before workspaces moved to the account: move it in once.
            [prof, ws] = await uploadSnapshot(device);
            device = await replaceLocalWorkspace(owner, keysOnlySnapshot(device));
          }
        }
      }
      ws.settings = { ...ws.settings, ...deviceKeySettings(device.workspace.settings) };
      }
      if (version !== refreshVersion.current) return;
      setLoadError(null);
      const nextProfile = migrateLegacyProfileSkills(prof);
      setWorkspace(current => reconcileWorkspace(current, oldWorkspace, ws));
      setProfile(current => sameSnapshot(current, oldProfile) ? nextProfile : current);
      workspaceBaseline.current = ws;
      profileBaseline.current = nextProfile;
      setSavedProfile(nextProfile);
    } catch (e) {
      if (version === refreshVersion.current) setLoadError(e instanceof Error ? e.message : "Failed to load workspace");
    } finally {
      if (version === refreshVersion.current) setReady(true);
    }
  }, [owner, storageMode]);

  // Initial load
  useEffect(() => {
    // Storage preferences and IndexedDB are browser-owned external state.
    let active = true;
    queueMicrotask(() => { if (active) void refresh(); });
    return () => { active = false; };
  }, [refresh]);

  // Re-fetch whenever the tab becomes visible again so changes made from the
  // Chrome extension (or another tab) are reflected without a manual page refresh.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [refresh]);

  const patchWorkspace = useCallback((p: WorkspacePatch) => {
    const task = saveQueue.current.catch(() => {}).then(async () => {
      const previous = workspaceBaseline.current;
      // Send only the list items this tab changed, so another tab's or the
      // extension's newer items survive a save from this older copy.
      const sent = asListChanges(p, previous);
      let next: WorkspacePayload;
      if (storageMode === "local") {
        next = (await patchLocalWorkspace(owner, sent)).workspace;
      } else {
        if (p.settings) await saveDeviceSettings(owner, { ...workspaceBaseline.current.settings, ...p.settings });
        const cloudPatch = sent.settings ? { ...sent, settings: withoutApiKeys(sent.settings) } : sent;
        next = await patchWorkspaceMe(cloudPatch);
        const device = await readLocalWorkspace(owner);
        next.settings = { ...next.settings, ...deviceKeySettings(device.workspace.settings) };
      }
      ++refreshVersion.current; // Ignore refreshes that began before this save.
      setWorkspace(current => reconcileWorkspace(current, previous, next, p));
      workspaceBaseline.current = next;
    });
    saveQueue.current = task;
    return task;
  }, [owner, storageMode]);

  // An uploaded résumé PDF is read once against the profile, so tailoring (here,
  // in the extension and over MCP) starts from what the PDF says. Read again
  // after a new upload or when the profile's entries change.
  const readingUploads = useRef(new Set<string>());
  useEffect(() => {
    if (!ready) return;
    const pending = workspace.resumes.filter((d) => uploadNeedsReading(d, profile) &&
      !readingUploads.current.has(`${d.id}:${d.uploadedPdf?.uploadedAt}:${profileEntryKey(profile)}`));
    if (!pending.length) return;
    for (const d of pending) readingUploads.current.add(`${d.id}:${d.uploadedPdf?.uploadedAt}:${profileEntryKey(profile)}`);
    void (async () => {
      const read = new Map<string, NonNullable<ResumeDoc["uploadedPdf"]>>();
      for (const d of pending) if (d.uploadedPdf) read.set(d.id, await readUploadWording(d.uploadedPdf, profile));
      // Apply to the latest saved list: the user may have edited résumés meanwhile.
      const current = workspaceBaseline.current.resumes;
      const resumes = current.map((d) => {
        const upload = read.get(d.id);
        return upload && d.uploadedPdf?.uploadedAt === upload.uploadedAt ? { ...d, uploadedPdf: { ...d.uploadedPdf, wording: upload.wording, wordingFor: upload.wordingFor } } : d;
      });
      if (resumes.some((d, i) => d !== current[i])) await patchWorkspace({ resumes }).catch(() => {});
    })();
  }, [ready, workspace.resumes, profile, patchWorkspace]);

  const saveProfileToCloud = useCallback(async (p: Profile) => {
    const parsed = migrateLegacyProfileSkills(ProfileSchema.parse(p));
    const saved = storageMode === "local" ? (await saveLocalProfile(owner, parsed)).profile : await saveDatabaseProfile(parsed);
    ++refreshVersion.current;
    profileBaseline.current = saved;
    setSavedProfile(saved);
    setProfile(current => sameSnapshot(current, p) ? saved : current);
  }, [owner, storageMode]);

  const exportSnapshot = useCallback(async () => ({ version: 1 as const, profile: profileBaseline.current, workspace: workspaceBaseline.current }), []);
  /** Replaces this account's data with a backup (or the browser's old copy). API keys on this device stay. */
  const restoreSnapshot = useCallback(async (input: unknown) => {
    const restored = parseLocalSnapshot(input);
    await saveQueue.current.catch(() => {});
    let profile = restored.profile;
    let ws = restored.workspace;
    const device = await readLocalWorkspace(owner);
    if (storageMode === "local") {
      ws = { ...ws, settings: { ...ws.settings, ...deviceKeySettings(device.workspace.settings) } };
      await replaceLocalWorkspace(owner, { ...restored, workspace: ws });
    } else {
      [profile, ws] = await uploadSnapshot(restored);
      ws.settings = { ...ws.settings, ...deviceKeySettings(device.workspace.settings) };
    }
    ++refreshVersion.current;
    profileBaseline.current = profile; workspaceBaseline.current = ws;
    setSavedProfile(profile);
    setProfile(profile); setWorkspace(ws);
  }, [owner, storageMode]);
  const discardBrowserCopy = useCallback(async () => {
    const device = await readLocalWorkspace(owner);
    await replaceLocalWorkspace(owner, keysOnlySnapshot(device));
    setBrowserCopy(null);
  }, [owner]);
  const adoptBrowserCopy = useCallback(async () => {
    if (!browserCopy) return;
    await restoreSnapshot(browserCopy);
    await discardBrowserCopy();
  }, [browserCopy, restoreSnapshot, discardBrowserCopy]);

  const profileDirty = ready && !sameSnapshot(profile, savedProfile);

  const value = useMemo(
    (): WorkspaceContextValue => ({
      storageMode, browserCopy, adoptBrowserCopy, discardBrowserCopy, exportSnapshot, restoreSnapshot,
      ready,
      loadError,
      workspace,
      setWorkspace,
      patchWorkspace,
      profile,
      setProfile,
      saveProfileToCloud,
      profileDirty,
      refresh,
    }),
    [
      storageMode, browserCopy, adoptBrowserCopy, discardBrowserCopy, exportSnapshot, restoreSnapshot,
      ready,
      loadError,
      workspace,
      patchWorkspace,
      profile,
      saveProfileToCloud,
      profileDirty,
      refresh,
    ],
  );

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
}

/** Writes a whole snapshot to the account (never its API keys) and returns what the server saved. */
async function uploadSnapshot(snapshot: LocalSnapshot): Promise<[Profile, WorkspacePayload]> {
  const { settings, resumes, coverLetters, applicationAnswerDocs, resumeOptimizations, coverLetterOptimizations, applicationAnswerOptimizations, applications } = snapshot.workspace;
  const profile = await saveDatabaseProfile(migrateLegacyProfileSkills(snapshot.profile));
  const ws = await patchWorkspaceMe({ settings: withoutApiKeys(settings), resumes, coverLetters, applicationAnswerDocs, resumeOptimizations, coverLetterOptimizations, applicationAnswerOptimizations, applications });
  return [profile, ws];
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error("useWorkspace must be used within WorkspaceProvider");
  }
  return ctx;
}
