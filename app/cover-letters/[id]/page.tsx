"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useUnsavedWarning } from "@/app/lib/use-unsaved-warning";
import { useParams } from "next/navigation";
import Link from "next/link";
import type { CoverLetterDoc } from "../../lib/document-schemas";
import {
  useHydratedCoverLetters,
  useWorkspaceOptimizations,
} from "../../lib/use-hydrated-storage";
import { AiMagicIcon } from "../../components/ai-magic-icon";

function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  // Deferred: revoking synchronously right after click() can race the
  // browser's async read of the blob for the download, silently dropping it.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function CoverLetterDetailPage() {
  const params = useParams();
  const id = String(params.id);

  const [docs, , storageReady, persistCoverLetters] =
    useHydratedCoverLetters();
  const { coverLetterOptimizations } = useWorkspaceOptimizations();
  const doc = useMemo(
    () => docs.find((d) => d.id === id) ?? null,
    [docs, id]
  );

  const rawLastOpt = coverLetterOptimizations[id] ?? null;
  const lastOpt = useMemo(() => {
    if (!rawLastOpt) return null;
    if (!rawLastOpt.jd.trim() && !rawLastOpt.outputMarkdown.trim()) return null;
    return rawLastOpt;
  }, [rawLastOpt]);

  const [title, setTitle] = useState("");
  const [template, setTemplate] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const hydrateFromDoc = useCallback((d: CoverLetterDoc) => {
    setTitle(d.title);
    setTemplate(d.templateMarkdown ?? "");
  }, []);

  // Re-hydrate local edit state only when the doc actually changes underneath
  // us (id swap, or a fresh save) — not on every reference change, which
  // would otherwise clobber whatever the user is currently typing.
  const lastHydrateKey = useRef<string>("");
  useEffect(() => {
    if (!doc) return;
    const key = `${doc.id}:${doc.updatedAt}`;
    if (lastHydrateKey.current === key) return;
    lastHydrateKey.current = key;
    // Same guarded re-hydrate-on-identity-change pattern as resumes/[id]/page.tsx.
    hydrateFromDoc(doc);
  }, [doc, hydrateFromDoc]);

  const isDirty = Boolean(doc && (title !== doc.title || template !== (doc.templateMarkdown ?? "")));
  useUnsavedWarning(isDirty);

  async function handleSave() {
    if (!doc || saving) return;
    setSaveError(null);
    setSavedToast(false);
    setSaving(true);
    const nextDoc: CoverLetterDoc = {
      ...doc,
      title: title.trim() || doc.title,
      templateMarkdown: template,
      updatedAt: Date.now(),
    };
    const prevKey = lastHydrateKey.current;
    lastHydrateKey.current = `${nextDoc.id}:${nextDoc.updatedAt}`;
    try {
      const next = docs.map((d) => (d.id === nextDoc.id ? nextDoc : d));
      await persistCoverLetters(next);
      setTitle(nextDoc.title);
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 2000);
    } catch (e) {
      lastHydrateKey.current = prevKey;
      setSaveError(e instanceof Error ? e.message : "Could not save cover letter. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (!storageReady) {
    return (
      <p className="text-sm text-muted">Loading…</p>
    );
  }

  if (!doc) {
    return (
      <div className="text-sm text-muted">
        Cover letter not found.
      </div>
    );
  }

  const tailoredPreview =
    lastOpt?.outputMarkdown?.trim() || doc.outputMarkdown?.trim() || "";

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold tracking-tight">
            {doc.title}
          </h1>
          <p className="mt-1 text-sm text-muted">
            Base cover letter template. Use Optimize to tailor it for a specific
            job.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/optimize/cover-letter?baseId=${encodeURIComponent(doc.id)}`}
            className="inline-flex items-center gap-1.5 rounded-md border border-accent/30 bg-accent-light px-3 py-2 text-sm font-medium text-accent hover:bg-accent/15"
          >
            <AiMagicIcon size="sm" />
            Optimize for JD
          </Link>
          <button
            type="button"
            onClick={() =>
              downloadText(
                `${(doc.title || "cover-letter").replaceAll("/", "-")}-base.md`,
                template
              )
            }
            className="rounded-md border border-border px-3 py-2 text-sm hover:bg-surface-sunken "
          >
            Download base .md
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="rounded-md bg-accent px-3 py-2 text-sm font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60"
          >
            {saving ? "Saving…" : savedToast && !isDirty ? "Saved" : isDirty ? "Save changes" : "Save"}
          </button>
        </div>
      </div>

      {saveError ? (
        <div
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-100"
        >
          {saveError}
        </div>
      ) : null}

      {savedToast && !isDirty ? (
        <div
          role="status"
          className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          Cover letter saved.
        </div>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="flex flex-col gap-3">
          <div className="text-sm font-semibold">Meta</div>
          <label className="flex flex-col gap-1">
            <span className="text-sm text-muted">
              Title
            </span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="rounded-md border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-accent"
            />
          </label>

          <div className="rounded-lg border border-border p-4 text-sm ">
            <div className="flex items-center gap-2 font-semibold">
              <AiMagicIcon size="sm" />
              Last optimized run
            </div>
            {lastOpt ? (
              <div className="mt-2 space-y-1 text-muted">
                {lastOpt.companyName ? (
                  <div>
                    Company:{" "}
                    <span className="font-medium text-zinc-900 dark:text-zinc-100">
                      {lastOpt.companyName}
                    </span>
                  </div>
                ) : null}
                <div className="text-xs text-muted">
                  JD length: {lastOpt.jd.length} characters (stored with
                  optimization).
                </div>
              </div>
            ) : (
              <div className="mt-2 text-muted">
                None yet — use Optimize for a JD.
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <div className="text-sm font-semibold">Base template (Markdown)</div>
          <textarea
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
            rows={14}
            className="rounded-lg border border-border bg-surface px-3 py-2 font-mono text-xs outline-none focus:border-accent"
            placeholder="Write or paste a starting cover letter. The optimizer will tailor it per job."
          />
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2 text-sm font-semibold">
            <AiMagicIcon size="sm" />
            Tailored output (from Optimize)
          </div>
          {tailoredPreview ? (
            <button
              type="button"
              onClick={() =>
                downloadText(
                  `${(doc.title || "cover-letter").replaceAll("/", "-")}-tailored.md`,
                  tailoredPreview
                )
              }
              className="rounded-md border border-border px-3 py-2 text-sm hover:bg-surface-sunken "
            >
              Download tailored .md
            </button>
          ) : null}
        </div>
        <div className="rounded-lg border border-border bg-zinc-50 px-4 py-3 text-sm whitespace-pre-wrap text-zinc-700  dark:bg-zinc-900/40 dark:text-zinc-200">
          {tailoredPreview ? tailoredPreview : "(Run Optimize to generate.)"}
        </div>
      </div>
    </div>
  );
}
