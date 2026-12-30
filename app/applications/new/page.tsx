"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createApplicationDraft, webUrl } from "../../lib/document-schemas";
import { canonicalJobKey } from "../../lib/job-discovery";
import { useHydratedApplications } from "../../lib/use-hydrated-storage";
import { Field, buttonPrimary, buttonSecondary, inputClass } from "../../components/ui";

export default function NewApplicationPage() {
  const router = useRouter();
  const [docs, , ready, persistApplications] = useHydratedApplications();
  const [company, setCompany] = useState("");
  const [role, setRole] = useState("");
  const [jobUrl, setJobUrl] = useState("");
  const [jd, setJd] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function onCreate() {
    if (saving) return;
    setError(null);
    if (!company.trim() && !role.trim()) {
      setError("Give this application a company or a role — at least one.");
      return;
    }
    const url = jobUrl.trim() ? webUrl(jobUrl) : undefined;
    if (url === null) {
      setError("That job URL doesn't look like a web address. Paste the posting's link, starting with https://.");
      return;
    }
    const draft = createApplicationDraft({
      company: company.trim(),
      role: role.trim(),
      jobUrl: url,
      // The extension finds this entry by the same key when you autofill the posting.
      jobKey: url ? canonicalJobKey(url) : undefined,
      jd: jd.trim() || undefined,
    });
    const next = [draft, ...docs];
    setSaving(true);
    try {
      await persistApplications(next);
      router.push(`/applications/${draft.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save. Check your connection and try again.");
      setSaving(false);
    }
  }

  if (!ready) {
    return <p className="text-sm text-muted">Loading…</p>;
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">New application</h1>
        <p className="mt-1 text-sm text-muted">
          Log a job you&apos;re applying to. You can link a resume/cover letter and
          track status changes, interviews, and offers on the next screen.
        </p>
      </div>

      {error ? (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-100">
          {error}
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Company">
          <input
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            className={inputClass}
            placeholder="e.g. Northstar Developer Tools"
          />
        </Field>
        <Field label="Role">
          <input
            value={role}
            onChange={(e) => setRole(e.target.value)}
            className={inputClass}
            placeholder="e.g. Backend Software Engineer"
          />
        </Field>
      </div>

      <Field label="Job URL" hint="Optional — a link back to the posting.">
        <input
          value={jobUrl}
          onChange={(e) => setJobUrl(e.target.value)}
          className={inputClass}
          placeholder="https://…"
        />
      </Field>

      <Field label="Job description" hint="Optional — paste it now or add it later.">
        <textarea
          value={jd}
          onChange={(e) => setJd(e.target.value)}
          rows={8}
          className={inputClass}
          placeholder="Paste the JD…"
        />
      </Field>

      <div className="flex items-center justify-end gap-3">
        <button type="button" onClick={() => router.push("/applications")} className={buttonSecondary}>
          Cancel
        </button>
        <button type="button" onClick={() => void onCreate()}
          disabled={saving} className={buttonPrimary}>
          Create application
        </button>
      </div>
    </div>
  );
}
