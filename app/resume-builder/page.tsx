"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  FileText,
  LayoutTemplate,
  Plus,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Wand2,
} from "lucide-react";

import { AiMagicIcon } from "../components/ai-magic-icon";
import {
  Bento,
  EmptyState,
  PageHeader,
  Stat,
  Tile,
  buttonPrimary,
  buttonSecondary,
} from "../components/ui";
import { activeUpload, readResumeUpload, titleFromFilename } from "../lib/resume-upload";
import type { ResumeDoc } from "../lib/document-schemas";
import { formatListTimestamp } from "../lib/format-date";
import { RESUME_TEMPLATES, resumeTemplateMeta } from "../lib/resume-templates";
import {
  useHydratedResumes,
  useHydratedSettings,
  useWorkspaceOptimizations,
} from "../lib/use-hydrated-storage";
import { primaryResume } from "../lib/primary-resume";

export default function ResumeBuilderPage() {
  const [docs, setDocs, storageReady, persistResumes] = useHydratedResumes();
  const { resumeOptimizations } = useWorkspaceOptimizations();
  const [settings, setSettings, , persistSettings] = useHydratedSettings();
  const primary = primaryResume(docs, settings.primaryResumeId);

  function makePrimary(id: string) {
    const next = { ...settings, primaryResumeId: id };
    setSettings(next);
    void persistSettings(next);
  }

  const sorted = useMemo(
    () => [...docs].sort((a, b) => b.updatedAt - a.updatedAt),
    [docs],
  );

  const tailoredCount = useMemo(
    () => Object.keys(resumeOptimizations ?? {}).length,
    [resumeOptimizations],
  );

  const mostRecent = sorted[0] ?? null;

  // Upload a finished PDF: as a new résumé, or as the new version of one.
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploadTarget, setUploadTarget] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadNote, setUploadNote] = useState<string | null>(null);

  function chooseUpload(targetId: string | null) {
    setUploadTarget(targetId);
    setUploadError(null);
    setUploadNote(null);
    fileInput.current?.click();
  }

  async function onUploadFile(file: File) {
    const upload = await readResumeUpload(file);
    if ("error" in upload) {
      setUploadError(upload.error);
      return;
    }
    const now = Date.now();
    const existing = uploadTarget ? docs.find((d) => d.id === uploadTarget) : null;
    let next: ResumeDoc[];
    if (existing) {
      next = docs.map((d) => (d.id === existing.id ? { ...d, uploadedPdf: upload, updatedAt: now } : d));
      setUploadNote(`Updated "${existing.title}" with ${upload.filename}.`);
    } else {
      const doc: ResumeDoc = {
        id: `res_${crypto.randomUUID()}`,
        title: titleFromFilename(upload.filename),
        createdAt: now,
        updatedAt: now,
        template: "jake",
        subsetEnabled: false,
        manualOrder: false,
        latexMode: "generated",
        customLatex: "",
        defaults: { experienceIds: [], projectIds: [] },
        uploadedPdf: upload,
      };
      next = [...docs, doc];
      setUploadNote(`Added "${doc.title}".${primary ? " Make it primary to have autofill attach it." : " Autofill will attach it."}`);
    }
    setDocs(next);
    try {
      await persistResumes(next);
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : "Couldn't save the upload.");
    }
  }

  function remove(id: string, title: string) {
    if (!window.confirm(`Delete "${title}"? This cannot be undone.`)) return;
    const next = docs.filter((d) => d.id !== id);
    setDocs(next);
    void persistResumes(next);
  }

  if (!storageReady) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted">
        <div className="h-4 w-4 animate-spin rounded-full border-2 border-accent border-t-transparent" />
        Loading resumes…
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Resume"
        title="Resume builder"
        description="Everything resume-related in one place — base documents, templates, JD tailoring, and bullet rewriting."
        actions={
          <>
            <button type="button" onClick={() => chooseUpload(null)} className={buttonSecondary}>
              <Upload size={14} />
              Upload résumé
            </button>
            <Link href="/resumes/new" className={buttonPrimary}>
              <Plus size={14} />
              New resume
            </Link>
          </>
        }
      />
      <input
        ref={fileInput}
        type="file"
        accept="application/pdf,.pdf"
        aria-label="Résumé PDF"
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void onUploadFile(file);
        }}
      />
      {uploadError && <p role="alert" className="text-sm text-danger">{uploadError}</p>}
      {uploadNote && <p role="status" className="text-sm text-success">{uploadNote}</p>}

      <Bento>
        {/* ── Your resumes ─────────────────────────────────────────────── */}
        <Tile
          span={4}
          title="Your resumes"
          icon={<FileText size={15} />}
          description="Base documents. Tailoring for a job never overwrites them. The extension attaches your primary résumé when it autofills an application."
        >
          <div className="mt-4">
            {sorted.length === 0 ? (
              <EmptyState
                icon={<FileText size={22} />}
                title="No resumes yet"
                description="Create a base resume from your profile, or upload a PDF you already have with Upload résumé above."
                action={{ href: "/resumes/new", label: "Create your first resume" }}
              />
            ) : (
              <ul className="flex flex-col gap-2">
                {sorted.map((doc) => {
                  const tpl = resumeTemplateMeta(doc.template);
                  const tailored = Boolean(resumeOptimizations?.[doc.id]);
                  const isPrimary = primary?.id === doc.id;
                  return (
                    <li
                      key={doc.id}
                      className="group flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface-raised px-3.5 py-3 transition-colors hover:border-border-hover"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium" title={doc.title}>
                          {doc.title}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-faint">
                          <span className="rounded bg-surface-sunken px-1.5 py-0.5 font-mono">
                            {activeUpload(doc) ? "Uploaded PDF" : doc.latexMode === "custom" ? "Custom LaTeX" : tpl.label}
                          </span>
                          {isPrimary && (
                            <span className="inline-flex items-center gap-1 rounded bg-accent px-1.5 py-0.5 font-medium text-on-accent">
                              <Star size={10} fill="currentColor" aria-hidden />
                              Primary
                            </span>
                          )}
                          {tailored && (
                            <span className="rounded bg-accent-light px-1.5 py-0.5 text-accent-dark">
                              Tailored
                            </span>
                          )}
                          <span>Updated {formatListTimestamp(doc.updatedAt)}</span>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {!isPrimary && (
                          <button
                            type="button"
                            onClick={() => makePrimary(doc.id)}
                            title="Attach this résumé when the extension autofills an application"
                            className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs transition-colors hover:bg-surface-sunken"
                          >
                            <Star size={12} aria-hidden />
                            Make primary
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => chooseUpload(doc.id)}
                          title={activeUpload(doc) ? "Upload a newer version of this PDF" : "Use a PDF you made instead of building this one"}
                          className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs transition-colors hover:bg-surface-sunken"
                        >
                          <Upload size={12} aria-hidden />
                          {activeUpload(doc) ? "Replace PDF" : "Upload PDF"}
                        </button>
                        <Link
                          href={`/resumes/${doc.id}`}
                          className="rounded-md border border-border px-2.5 py-1.5 text-xs transition-colors hover:bg-surface-sunken"
                        >
                          Edit
                        </Link>
                        <Link
                          href={`/optimize/resume?baseId=${encodeURIComponent(doc.id)}`}
                          className="inline-flex items-center gap-1 rounded-md bg-accent-light px-2.5 py-1.5 text-xs font-medium text-accent-dark transition-colors hover:bg-accent hover:text-on-accent"
                        >
                          <AiMagicIcon size="sm" />
                          Tailor
                        </Link>
                        <button
                          type="button"
                          onClick={() => remove(doc.id, doc.title)}
                          aria-label={`Delete ${doc.title}`}
                          className="rounded-md p-1.5 text-faint transition-colors hover:bg-danger-light hover:text-danger"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Tile>

        {/* ── At a glance ──────────────────────────────────────────────── */}
        <Tile span={2} title="At a glance" icon={<Sparkles size={15} />}>
          <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-1">
            <Stat label="Base resumes" value={sorted.length} />
            <Stat label="Tailored versions" value={tailoredCount} />
          </div>

          {mostRecent && (
            <div className="mt-5 flex flex-col gap-2 border-t border-border pt-4">
              <span className="eyebrow">Most recent</span>
              <Link
                href={`/resumes/${mostRecent.id}`}
                className="truncate text-sm font-medium transition-colors hover:text-accent"
                title={mostRecent.title}
              >
                {mostRecent.title}
              </Link>
              <span className="text-[11px] text-faint">
                {formatListTimestamp(mostRecent.updatedAt)}
              </span>
            </div>
          )}
        </Tile>

        {/* ── Tailor ───────────────────────────────────────────────────── */}
        <Tile
          span={3}
          title="Tailor to a job"
          icon={<AiMagicIcon size="sm" />}
          description="Paste a job description. The AI picks which experience and projects to show, then rewrites bullets against the posting."
          footer={
            <Link
              href="/optimize/resume"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-accent transition-colors hover:text-accent-hover"
            >
              Start tailoring
              <ArrowRight size={13} />
            </Link>
          }
        >
          <ol className="mt-4 flex flex-col gap-2 text-xs text-muted">
            {[
              "Pick a base resume",
              "Paste the job description",
              "Review which entries were selected",
              "Review rewritten bullets, then export PDF",
            ].map((s, i) => (
              <li key={s} className="flex gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-sunken font-mono text-[10px] text-faint">
                  {i + 1}
                </span>
                <span className="pt-0.5">{s}</span>
              </li>
            ))}
          </ol>
        </Tile>

        {/* ── Improve ──────────────────────────────────────────────────── */}
        <Tile
          span={3}
          title="Improve your bullets"
          icon={<Wand2 size={15} />}
          description="Rewrite any profile bullet into Google's XYZ form — accomplished X, as measured by Y, by doing Z — without a job description."
          footer={
            <Link
              href="/profile"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-accent transition-colors hover:text-accent-hover"
            >
              Open profile
              <ArrowRight size={13} />
            </Link>
          }
        >
          <div className="mt-4 rounded-lg border border-border bg-surface-sunken p-3">
            <div className="eyebrow mb-1.5">Before</div>
            <p className="text-xs leading-relaxed text-muted">
              Worked on the payments service and made it faster.
            </p>
            <div className="eyebrow mb-1.5 mt-3">After</div>
            <p className="text-xs leading-relaxed">
              Cut payment settlement latency <strong>40%</strong> by replacing
              synchronous retries with a queued worker.
            </p>
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-faint">
            Improvements are saved to your profile, so every resume built from it
            picks them up.
          </p>
        </Tile>

        {/* ── Templates ────────────────────────────────────────────────── */}
        <Tile
          span={6}
          title="Templates"
          icon={<LayoutTemplate size={15} />}
          description="Pick per resume in the LaTeX tab of any resume. All four compile to ATS-parsable PDFs, or write your own LaTeX from a blank slate."
        >
          <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {RESUME_TEMPLATES.map((t) => {
              const used = sorted.filter(
                (d) => (d.template ?? "jake") === t.id && d.latexMode !== "custom",
              ).length;
              return (
                <div
                  key={t.id}
                  className="flex flex-col rounded-lg border border-border bg-surface-raised p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold">{t.label}</span>
                    {used > 0 && (
                      <span className="rounded-full bg-accent-light px-1.5 py-0.5 text-[10px] font-medium text-accent-dark">
                        {used} in use
                      </span>
                    )}
                  </div>
                  <span className="mt-0.5 text-[11px] text-accent">{t.bestFor}</span>
                  <p className="mt-2 text-[11px] leading-relaxed text-muted">
                    {t.blurb}
                  </p>
                </div>
              );
            })}
          </div>
        </Tile>
      </Bento>
    </div>
  );
}
