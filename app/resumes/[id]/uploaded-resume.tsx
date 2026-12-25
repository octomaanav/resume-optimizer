"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Download, FileText, Trash2, Upload } from "lucide-react";
import type { ResumeDoc } from "../../lib/document-schemas";
import { readResumeUpload, uploadedPdfBytes, type UploadedResumePdf } from "../../lib/resume-upload";
import { formatListTimestamp } from "../../lib/format-date";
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

/**
 * The "Upload PDF" tab: one more way to edit a résumé, next to Preview,
 * Customize and LaTeX. Upload a finished PDF (or a newer version of it) and
 * choose whether this résumé uses it or is built from the profile.
 */
export function UploadPanel({ doc, onChange }: { doc: ResumeDoc; onChange: (next: ResumeDoc) => void }) {
  const upload = doc.uploadedPdf ?? null;
  const active = Boolean(upload && upload.active !== false);
  const url = useUploadUrl(upload);
  const fileInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  async function take(file: File) {
    setError(null);
    const next = await readResumeUpload(file);
    if ("error" in next) setError(next.error);
    else onChange({ ...doc, uploadedPdf: next, updatedAt: Date.now() });
  }
  const use = (on: boolean) => upload && onChange({ ...doc, uploadedPdf: { ...upload, active: on }, updatedAt: Date.now() });
  function remove() {
    if (!window.confirm("Remove the uploaded PDF from this résumé? It goes back to being built from your profile.")) return;
    onChange({ ...doc, uploadedPdf: undefined, updatedAt: Date.now() });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="text-sm font-semibold">Upload PDF</div>
      <p className="text-xs text-muted">
        Already have your résumé as a PDF? Upload it and this résumé uses that file exactly as it is: for
        Download PDF, the preview, and when the extension autofills an application.
      </p>
      <input
        ref={fileInput}
        type="file"
        accept="application/pdf,.pdf"
        aria-label="Upload résumé PDF"
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void take(file);
        }}
      />
      {error && <p className="text-sm text-danger">{error}</p>}

      {!upload ? (
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-4 py-10 text-sm text-muted transition-colors hover:border-accent hover:bg-accent-light hover:text-accent-dark"
        >
          <Upload size={20} aria-hidden />
          <span className="font-medium">Choose a PDF</span>
          <span className="text-xs">Up to 2 MB</span>
        </button>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-border bg-surface px-4 py-3 text-xs text-muted">
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <FileText size={14} aria-hidden />
              {upload.filename}
            </span>
            <span>{(upload.size / 1024).toFixed(0)} KB</span>
            <span>Uploaded {formatListTimestamp(upload.uploadedAt)}</span>
          </div>

          <fieldset className="flex flex-col gap-2 rounded-md border border-border p-3 text-sm">
            <legend className="px-1 text-xs font-medium text-muted">This résumé uses</legend>
            <label className="flex cursor-pointer items-center gap-2">
              <input type="radio" name="resume-source" checked={active} onChange={() => use(true)} />
              The uploaded PDF
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input type="radio" name="resume-source" checked={!active} onChange={() => use(false)} />
              The version built from your profile (Customize and LaTeX)
            </label>
          </fieldset>

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => fileInput.current?.click()} className={buttonPrimary}>
              <Upload size={14} />
              Replace PDF
            </button>
            {url && (
              <a href={url} download={upload.filename} className={buttonSecondary}>
                <Download size={14} />
                Download upload
              </a>
            )}
            <button type="button" onClick={remove} className={buttonSubtle}>
              <Trash2 size={12} aria-hidden />
              Remove upload
            </button>
          </div>

          {url && (
            <iframe title="Uploaded résumé" src={url} className="h-[70vh] min-h-[480px] w-full rounded-md border border-border bg-white" />
          )}
        </>
      )}
    </div>
  );
}
