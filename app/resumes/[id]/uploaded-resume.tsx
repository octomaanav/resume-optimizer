"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Download, FileText, Plus, RefreshCw, Star, Trash2, Upload } from "lucide-react";
import type { ResumeDoc } from "../../lib/document-schemas";
import { ProfileSchema, type Profile } from "../../lib/profile-model";
import {
  readResumeUpload,
  readUploadWording,
  uploadedPdfBytes,
  type UploadedResumePdf,
} from "../../lib/resume-upload";
import { formatListTimestamp } from "../../lib/format-date";
import { AiMagicIcon } from "../../components/ai-magic-icon";
import { buttonPrimary, buttonSecondary, buttonSubtle } from "../../components/ui";

/** An object URL for an uploaded PDF, revoked when it changes or unmounts. */
export function useUploadUrl(upload: UploadedResumePdf | null | undefined): string | null {
  const url = useMemo(
    () => (upload ? URL.createObjectURL(new Blob([new Uint8Array(uploadedPdfBytes(upload))], { type: "application/pdf" })) : null),
    [upload],
  );
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return url;
}

const inputCls = "rounded-md border border-border bg-surface px-2.5 py-1.5 text-sm outline-none focus:border-accent";

function emptyExtractedProfile(fallback: Profile): Profile {
  return ProfileSchema.parse({
    name: fallback.name,
    email: fallback.email,
    phone: fallback.phone,
    location: fallback.location,
    links: fallback.links,
  });
}

/**
 * Dedicated workspace for a resume uploaded as an external PDF (e.g. exported
 * from Word or Google Docs). Completely separated from built LaTeX resumes.
 */
export function UploadedResumeView({
  doc,
  globalProfile,
  isPrimary,
  onMakePrimary,
  onChange,
  onCreateLatexCopy,
}: {
  doc: ResumeDoc;
  globalProfile: Profile;
  isPrimary: boolean;
  onMakePrimary: () => void;
  onChange: (next: ResumeDoc) => void;
  onCreateLatexCopy: (extracted: Profile) => void;
}) {
  const upload = doc.uploadedPdf ?? null;
  const url = useUploadUrl(upload);
  const fileInput = useRef<HTMLInputElement>(null);

  const [title, setTitle] = useState(doc.title);
  const [draft, setDraft] = useState<Profile>(() => upload?.extractedProfile ?? emptyExtractedProfile(globalProfile));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function takeFile(file: File) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const raw = await readResumeUpload(file);
      if ("error" in raw) {
        setError(raw.error);
        return;
      }
      const nextUpload = await readUploadWording(raw, globalProfile);
      const parsed = nextUpload.extractedProfile ?? emptyExtractedProfile(globalProfile);
      setDraft(parsed);
      onChange({
        ...doc,
        sourceType: "upload",
        uploadedPdf: { ...nextUpload, active: true },
        updatedAt: Date.now(),
      });
      setNotice(`Loaded ${nextUpload.filename} (${parsed.experience.length} jobs, ${parsed.projects.length} projects read).`);
    } finally {
      setBusy(false);
    }
  }

  async function rereadFromPdf() {
    if (!upload) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const nextUpload = await readUploadWording({ ...upload, editedManually: false }, globalProfile);
      const parsed = nextUpload.extractedProfile ?? emptyExtractedProfile(globalProfile);
      setDraft(parsed);
      onChange({
        ...doc,
        sourceType: "upload",
        uploadedPdf: { ...nextUpload, active: true, editedManually: false },
        updatedAt: Date.now(),
      });
      setNotice(`Re-read ${upload.filename}: found ${parsed.experience.length} jobs, ${parsed.projects.length} projects, ${parsed.education.length} education entries.`);
    } finally {
      setBusy(false);
    }
  }

  function saveDetails() {
    if (!upload) return;
    const normalized = ProfileSchema.parse({
      ...draft,
      skills: draft.skillCategories.flatMap((c) => c.items),
    });
    onChange({
      ...doc,
      title: title.trim() || doc.title,
      sourceType: "upload",
      uploadedPdf: {
        ...upload,
        active: true,
        extractedProfile: normalized,
        editedManually: true,
      },
      updatedAt: Date.now(),
    });
    setNotice("Saved uploaded résumé details. Autofill and JD tailoring now use these entries.");
  }

  const skillsText = draft.skillCategories.length
    ? draft.skillCategories.map((c) => (c.label ? `${c.label}: ${c.items.join(", ")}` : c.items.join(", "))).join("\n")
    : draft.skills.join(", ");

  function updateSkillsText(text: string) {
    const categories = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l, i) => {
        const m = l.match(/^([^:]{2,40}):\s*(.+)$/);
        const items = (m ? m[2] : l).split(/,(?![^()]*\))/).map((s) => s.trim()).filter(Boolean);
        return { id: `upload_skills_${i}`, label: m ? m[1].trim() : "Skills", items };
      })
      .filter((c) => c.items.length > 0);
    setDraft((p) => ({ ...p, skillCategories: categories, skills: categories.flatMap((c) => c.items) }));
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-2xl font-semibold tracking-tight">{doc.title}</h1>
            <span className="rounded bg-surface-sunken px-2 py-0.5 font-mono text-xs text-muted">Uploaded PDF</span>
            {isPrimary ? (
              <span className="inline-flex items-center gap-1 rounded bg-accent px-2 py-0.5 text-xs font-medium text-on-accent">
                <Star size={11} fill="currentColor" aria-hidden />
                Primary
              </span>
            ) : (
              <button type="button" onClick={onMakePrimary} className={buttonSecondary}>
                <Star size={13} aria-hidden />
                Make primary
              </button>
            )}
          </div>
          <p className="mt-1 text-sm text-muted">
            External PDF (Word, Google Docs, etc.). Extension autofill attaches this file and fills from the extracted entries below — separate from your LaTeX resumes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/optimize/resume?baseId=${encodeURIComponent(doc.id)}`} className={buttonSecondary}>
            <AiMagicIcon size="sm" />
            Optimize for JD
          </Link>
          <button type="button" disabled={busy} onClick={() => fileInput.current?.click()} className={buttonSecondary}>
            <Upload size={14} />
            Replace PDF
          </button>
          {url && (
            <a href={url} download={upload?.filename || `${doc.title}.pdf`} className={buttonSecondary}>
              <Download size={14} />
              Download PDF
            </a>
          )}
          <button type="button" onClick={() => onCreateLatexCopy(draft)} className={buttonSubtle}>
            Create LaTeX copy
          </button>
        </div>
      </div>

      <input
        ref={fileInput}
        type="file"
        accept="application/pdf,.pdf"
        aria-label="Upload résumé PDF"
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void takeFile(file);
        }}
      />

      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      {notice ? <p role="status" className="text-sm text-success">{notice}</p> : null}

      <div className="grid gap-6 xl:grid-cols-2">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex min-w-[200px] flex-1 flex-col gap-1">
              <span className="text-xs font-medium text-muted">Document title</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} className={inputCls} />
            </label>
            <button type="button" onClick={saveDetails} className={buttonPrimary}>
              Save extracted details
            </button>
            <button type="button" disabled={busy || !upload} onClick={() => void rereadFromPdf()} className={buttonSecondary}>
              <RefreshCw size={13} className={busy ? "animate-spin" : ""} aria-hidden />
              Re-read from PDF
            </button>
          </div>

          {draft.experience.length === 0 && draft.projects.length === 0 ? (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
              No roles or projects were automatically read from this PDF (for example, it may be a scanned image or multi-column graphic). Add them below so extension autofill and tailoring use your new résumé instead of an older profile.
            </div>
          ) : null}

          <div className="rounded-lg border border-border p-4 text-sm">
            <div className="font-semibold">Contact &amp; summary</div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="text-xs text-muted">Name</span>
                <input value={draft.name} onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))} className={inputCls} />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-muted">Email</span>
                <input value={draft.email ?? ""} onChange={(e) => setDraft((p) => ({ ...p, email: e.target.value }))} className={inputCls} />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-muted">Phone</span>
                <input value={draft.phone ?? ""} onChange={(e) => setDraft((p) => ({ ...p, phone: e.target.value }))} className={inputCls} />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-muted">Location</span>
                <input value={draft.location ?? ""} onChange={(e) => setDraft((p) => ({ ...p, location: e.target.value }))} className={inputCls} />
              </label>
            </div>
          </div>

          <div className="rounded-lg border border-border p-4 text-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold">Experience on this PDF ({draft.experience.length})</div>
              <button
                type="button"
                onClick={() =>
                  setDraft((p) => ({
                    ...p,
                    experience: [
                      ...p.experience,
                      { id: `upload_exp_${crypto.randomUUID().slice(0, 8)}`, company: "", title: "", location: "", start: "", end: "", type: "", bullets: [] },
                    ],
                  }))
                }
                className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-xs hover:bg-surface-sunken"
              >
                <Plus size={12} aria-hidden />
                Add role
              </button>
            </div>
            <div className="mt-3 flex flex-col gap-3">
              {draft.experience.map((exp, idx) => (
                <div key={exp.id} className="rounded-md border border-border bg-surface-raised p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted">Role {idx + 1}</span>
                    <button
                      type="button"
                      onClick={() => setDraft((p) => ({ ...p, experience: p.experience.filter((e) => e.id !== exp.id) }))}
                      aria-label={`Remove ${exp.company || `Role ${idx + 1}`}`}
                      className="text-xs text-faint hover:text-danger"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <input
                      placeholder="Company"
                      aria-label={`Role ${idx + 1} company`}
                      value={exp.company}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          experience: p.experience.map((x) => (x.id === exp.id ? { ...x, company: e.target.value } : x)),
                        }))
                      }
                      className={inputCls}
                    />
                    <input
                      placeholder="Job title"
                      aria-label={`Role ${idx + 1} title`}
                      value={exp.title}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          experience: p.experience.map((x) => (x.id === exp.id ? { ...x, title: e.target.value } : x)),
                        }))
                      }
                      className={inputCls}
                    />
                    <input
                      placeholder="Start (e.g. Jan 2024)"
                      value={exp.start ?? ""}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          experience: p.experience.map((x) => (x.id === exp.id ? { ...x, start: e.target.value } : x)),
                        }))
                      }
                      className={inputCls}
                    />
                    <input
                      placeholder="End (e.g. Present)"
                      value={exp.end ?? ""}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          experience: p.experience.map((x) => (x.id === exp.id ? { ...x, end: e.target.value } : x)),
                        }))
                      }
                      className={inputCls}
                    />
                  </div>
                  <textarea
                    rows={3}
                    placeholder="One bullet per line"
                    aria-label={`Role ${idx + 1} bullets`}
                    value={exp.bullets.join("\n")}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        experience: p.experience.map((x) =>
                          x.id === exp.id ? { ...x, bullets: e.target.value.split(/\r?\n/).filter((b) => b.trim().length > 0) } : x,
                        ),
                      }))
                    }
                    className={`mt-2 w-full ${inputCls} font-mono text-xs`}
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-border p-4 text-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold">Projects on this PDF ({draft.projects.length})</div>
              <button
                type="button"
                onClick={() =>
                  setDraft((p) => ({
                    ...p,
                    projects: [
                      ...p.projects,
                      { id: `upload_proj_${crypto.randomUUID().slice(0, 8)}`, name: "", role: "", link: "", location: "", start: "", end: "", tech: [], bullets: [] },
                    ],
                  }))
                }
                className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-xs hover:bg-surface-sunken"
              >
                <Plus size={12} aria-hidden />
                Add project
              </button>
            </div>
            <div className="mt-3 flex flex-col gap-3">
              {draft.projects.map((proj, idx) => (
                <div key={proj.id} className="rounded-md border border-border bg-surface-raised p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted">Project {idx + 1}</span>
                    <button
                      type="button"
                      onClick={() => setDraft((p) => ({ ...p, projects: p.projects.filter((x) => x.id !== proj.id) }))}
                      aria-label={`Remove ${proj.name || `Project ${idx + 1}`}`}
                      className="text-xs text-faint hover:text-danger"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <input
                      placeholder="Project name"
                      value={proj.name}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          projects: p.projects.map((x) => (x.id === proj.id ? { ...x, name: e.target.value } : x)),
                        }))
                      }
                      className={inputCls}
                    />
                    <input
                      placeholder="Tech (comma separated)"
                      value={proj.tech.join(", ")}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          projects: p.projects.map((x) =>
                            x.id === proj.id ? { ...x, tech: e.target.value.split(",").map((t) => t.trim()).filter(Boolean) } : x,
                          ),
                        }))
                      }
                      className={inputCls}
                    />
                  </div>
                  <textarea
                    rows={2}
                    placeholder="One bullet per line"
                    value={proj.bullets.join("\n")}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        projects: p.projects.map((x) =>
                          x.id === proj.id ? { ...x, bullets: e.target.value.split(/\r?\n/).filter((b) => b.trim().length > 0) } : x,
                        ),
                      }))
                    }
                    className={`mt-2 w-full ${inputCls} font-mono text-xs`}
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-border p-4 text-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold">Education ({draft.education.length})</div>
              <button
                type="button"
                onClick={() =>
                  setDraft((p) => ({
                    ...p,
                    education: [
                      ...p.education,
                      { id: `upload_edu_${crypto.randomUUID().slice(0, 8)}`, school: "", degree: "", location: "", start: "", end: "", details: [] },
                    ],
                  }))
                }
                className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-xs hover:bg-surface-sunken"
              >
                <Plus size={12} aria-hidden />
                Add school
              </button>
            </div>
            <div className="mt-3 flex flex-col gap-2">
              {draft.education.map((edu, idx) => (
                <div key={edu.id} className="grid gap-2 rounded-md border border-border bg-surface-raised p-2.5 sm:grid-cols-2">
                  <input
                    placeholder="School"
                    aria-label={`Education ${idx + 1} school`}
                    value={edu.school}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        education: p.education.map((x) => (x.id === edu.id ? { ...x, school: e.target.value } : x)),
                      }))
                    }
                    className={inputCls}
                  />
                  <div className="flex gap-2">
                    <input
                      placeholder="Degree"
                      value={edu.degree ?? ""}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          education: p.education.map((x) => (x.id === edu.id ? { ...x, degree: e.target.value } : x)),
                        }))
                      }
                      className={`min-w-0 flex-1 ${inputCls}`}
                    />
                    <button
                      type="button"
                      onClick={() => setDraft((p) => ({ ...p, education: p.education.filter((x) => x.id !== edu.id) }))}
                      aria-label={`Remove ${edu.school || `Education ${idx + 1}`}`}
                      className="text-faint hover:text-danger"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-border p-4 text-sm">
            <label className="flex flex-col gap-1.5">
              <span className="font-semibold">Skills on this PDF</span>
              <span className="text-xs text-muted">One line per category (e.g. &quot;Languages: Python, TypeScript, SQL&quot;)</span>
              <textarea
                rows={3}
                value={skillsText}
                onChange={(e) => updateSkillsText(e.target.value)}
                className={`w-full ${inputCls} font-mono text-xs`}
              />
            </label>
          </div>
        </div>

        <div className="flex min-h-0 flex-col gap-3">
          {upload ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-border bg-surface px-4 py-3 text-xs text-muted">
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                <FileText size={14} aria-hidden />
                {upload.filename}
              </span>
              <span>{(upload.size / 1024).toFixed(0)} KB</span>
              <span>Uploaded {formatListTimestamp(upload.uploadedAt)}</span>
            </div>
          ) : null}
          {url ? (
            <iframe title="Uploaded résumé" src={`${url}#view=FitH&toolbar=0`} className="h-[82vh] min-h-[540px] w-full rounded-md border border-border bg-white" />
          ) : (
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-4 py-12 text-sm text-muted hover:border-accent hover:bg-accent-light hover:text-accent-dark"
            >
              <Upload size={20} aria-hidden />
              <span>Choose a PDF (exported from Word or Google Docs)</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
