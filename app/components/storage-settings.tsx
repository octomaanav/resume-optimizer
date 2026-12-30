"use client";
import { useState } from "react";
import { Download, HardDrive, Trash2, Upload } from "lucide-react";
import { useWorkspace } from "../lib/workspace-context";
import { decryptBackup, encryptBackup } from "../lib/workspace-backup";
import type { LocalSnapshot } from "../lib/local-workspace";
import { Tile, buttonSecondary, inputClass } from "./ui";

const summary = (s: LocalSnapshot) =>
  `${s.profile.name || "Unnamed profile"}, ${count(s.workspace.resumes.length, "résumé")}, ${count(s.workspace.coverLetters.length, "cover letter")}, ${count(s.workspace.applicationAnswerDocs.length, "answer")}`;
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function StorageSettings() {
  const { storageMode, browserCopy, adoptBrowserCopy, discardBrowserCopy, exportSnapshot, restoreSnapshot, ready } = useWorkspace();
  const inAccount = storageMode === "cloud";
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<LocalSnapshot | null>(null);
  async function run(action: () => Promise<void>) {
    setBusy(true); setMessage(""); setError("");
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : "That didn't work. Nothing was changed."); } finally { setBusy(false); }
  }
  const description = inAccount
    ? "Your profile and documents are saved to your Tailr account, so they're the same on every computer and in the extension and AI apps. API keys stay on this device."
    : "This Tailr server keeps everything in this browser. Clearing site data erases it, so keep a backup.";
  return <Tile span={6} title="Your data" icon={<HardDrive size={16} />} description={description}>
    {browserCopy && <div className="mb-5 rounded-md border border-border p-3 text-xs">
      <p className="font-medium">This browser also has older data: {summary(browserCopy)}.</p>
      <p className="mt-1 text-muted leading-relaxed">It was saved here before Tailr kept your data in your account, and your account already has its own. Keep whichever you want.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={buttonSecondary} disabled={busy} onClick={() => {
          if (window.confirm("Replace the data in your account with this browser's older copy? Download a backup first if you might want your account's current data back.")) void run(async () => { await adoptBrowserCopy(); setMessage("Your account now has this browser's data."); });
        }}>Use this browser’s data</button>
        <button type="button" className={buttonSecondary} disabled={busy} onClick={() => {
          if (window.confirm("Delete this browser's older copy? Your account's data stays as it is.")) void run(async () => { await discardBrowserCopy(); setMessage("Deleted the older copy from this browser."); });
        }}><Trash2 size={14} />Delete it</button>
      </div>
    </div>}
    <div className="flex flex-wrap items-start gap-5">
      <div className="min-w-0 flex-1 basis-72">
        <label className="flex flex-col gap-2 text-xs font-medium">Backup passphrase<input type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} className={inputClass} placeholder="At least 12 characters" /></label>
        <p className="mt-2 text-xs text-muted leading-relaxed">Backups are encrypted on this device before download and leave out API keys. Keep the passphrase somewhere safe; it can’t be recovered.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={buttonSecondary} disabled={!ready || busy} onClick={() => void run(async () => {
            const encrypted = await encryptBackup(await exportSnapshot(), password);
            const url = URL.createObjectURL(new Blob([encrypted], { type: "application/json" }));
            const link = document.createElement("a"); link.href = url; link.download = "tailr-backup.encrypted.json"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
            setMessage("Backup downloaded. It has your saved data, without API keys.");
          })}><Download size={14} />Download backup</button>
          <label className={`${buttonSecondary} cursor-pointer`}><Upload size={14} />Open backup<input aria-label="Open encrypted backup" type="file" accept=".json,application/json" disabled={busy} className="sr-only" onChange={e => {
            const file = e.target.files?.[0]; e.target.value = ""; if (!file) return; setPending(null);
            void run(async () => { if (file.size > 12_000_000) throw new Error("Backup is too large (maximum 12 MB)."); setPending(await decryptBackup(await file.text(), password)); });
          }} /></label>
          {!inAccount && <button type="button" className={buttonSecondary} disabled={busy} onClick={() => void run(async () => {
            const granted = await navigator.storage?.persist?.();
            setMessage(granted ? "The browser will keep this data. Clearing site data still removes it." : "The browser didn't agree to keep this data. Keep a backup.");
          })}>Protect browser storage</button>}
        </div>
        {pending && <div className="mt-4 rounded-md border border-border p-3 text-xs"><p>Backup ready: {summary(pending)}.</p><p className="mt-2 text-muted">Restoring replaces the data {inAccount ? "in your account" : "in this browser"}. Download a backup of it first.</p><button type="button" disabled={busy} className={`${buttonSecondary} mt-3`} onClick={() => void run(async () => { await restoreSnapshot(pending); setPending(null); setPassword(""); setMessage("Backup restored."); })}>Restore backup</button></div>}
      </div>
    </div>
    {busy && <p role="status" className="mt-3 text-xs text-muted">Working…</p>}
    {message && <p role="status" className="mt-3 text-xs text-success">{message}</p>}
    {error && <p role="alert" className="mt-3 text-xs text-danger">{error}</p>}
  </Tile>;
}
