"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createCoverLetterDraft } from "../../lib/document-schemas";
import { useHydratedCoverLetters } from "../../lib/use-hydrated-storage";

export default function NewCoverLetterPage() {
  const router = useRouter();
  const [docs, , ready, persistCoverLetters] = useHydratedCoverLetters();
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function onCreate() {
    if (saving) return;
    setError(null);
    const name = title.trim();
    if (!name) {
      setError("Give this cover letter a name (e.g. swe_cover_letter).");
      return;
    }

    const draft = createCoverLetterDraft(name);
    const next = [draft, ...docs];
    setSaving(true);
    try {
      await persistCoverLetters(next);
      router.push(`/cover-letters/${draft.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save. Check your connection and try again.");
      setSaving(false);
    }
  }

  if (!ready) {
    return (
      <p className="text-sm text-muted">Loading…</p>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">New cover letter</h1>
        <p className="mt-1 text-sm text-muted">
          Create a base template (persistent). Then use Optimize to tailor it for
          a specific job description.
        </p>
      </div>

      {error ? (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-100">
          {error}
        </div>
      ) : null}

      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Cover letter name</span>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="rounded-md border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-accent"
          placeholder="e.g. swe_cover_letter"
        />
      </label>

      <div className="flex items-center justify-end gap-3">
        <button
          type="button"
          onClick={() => void onCreate()}
          disabled={saving}
          className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-on-accent shadow-sm disabled:opacity-60 hover:bg-accent-dark"
        >
          Create cover letter
        </button>
      </div>
    </div>
  );
}
