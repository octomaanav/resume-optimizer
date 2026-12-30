"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { ChevronDown, ChevronUp } from "lucide-react";
import Link from "next/link";
import type { ResumeDoc, ResumeOverrides } from "../../lib/document-schemas";
import { emptyResumeOverrides } from "../../lib/document-schemas";
import { mergeProfileForResume } from "../../lib/merge-profile-for-resume";
import {
  resumeFilteredExperience,
  resumeFilteredProjects,
} from "../../lib/resume-filter";
import { compileGeneratedResume } from "../../lib/resume-pdf-client";
import {
  BLANK_LATEX_STARTER,
  RESUME_TEMPLATES,
  renderResumeTex,
  type ResumeTemplateId,
} from "../../lib/resume-templates";
import {
  useHydratedProfile,
  useHydratedResumes,
} from "../../lib/use-hydrated-storage";
import { AiMagicIcon } from "../../components/ai-magic-icon";
import { JakeResumePreview } from "./jake-preview";
import { sortedExperience, sortedProjects } from "../../lib/sort-profile";
import { ResumeCustomizePanel } from "./resume-customize-panel";
import { UploadPanel, useUploadUrl } from "./uploaded-resume";
import { activeUpload } from "../../lib/resume-upload";

/** Wait after the last edit before rebuilding the preview PDF. */
const PREVIEW_DEBOUNCE_MS = 700;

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

function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

/** Up/down controls for reordering a selected row. */
function MoveButtons({
  index,
  total,
  onMove,
}: {
  index: number;
  total: number;
  onMove: (delta: -1 | 1) => void;
}) {
  const base =
    "flex h-5 w-5 items-center justify-center rounded border border-border text-muted transition-colors hover:bg-surface-sunken hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30";
  return (
    <span className="mt-0.5 flex shrink-0 gap-0.5">
      <button
        type="button"
        aria-label="Move up"
        title="Move up"
        disabled={index <= 0}
        onClick={() => onMove(-1)}
        className={base}
      >
        <ChevronUp size={12} />
      </button>
      <button
        type="button"
        aria-label="Move down"
        title="Move down"
        disabled={index < 0 || index >= total - 1}
        onClick={() => onMove(1)}
        className={base}
      >
        <ChevronDown size={12} />
      </button>
    </span>
  );
}

export default function ResumeDetailPage() {
  const params = useParams();
  const id = String(params.id);

  const [profile] = useHydratedProfile();
  const [docs, setDocs, storageReady, persistResumes] = useHydratedResumes();
  const doc = useMemo(
    () => docs.find((d) => d.id === id) ?? null,
    [docs, id],
  );

  const [title, setTitle] = useState("");
  const [view, setView] = useState<
    "preview" | "customize" | "latex" | "upload"
  >("preview");

  const [overridesDraft, setOverridesDraft] = useState<ResumeOverrides>(() =>
    emptyResumeOverrides(),
  );

  const [subsetEnabled, setSubsetEnabled] = useState(false);
  const [selExp, setSelExp] = useState<string[]>([]);
  const [selProj, setSelProj] = useState<string[]>([]);
  const [manualOrder, setManualOrder] = useState(false);

  /**
   * Turning manual order on seeds the id lists from the current display order.
   * In legacy mode those lists are empty (empty == "all"), so without seeding
   * there would be nothing to reorder.
   */
  function enableManualOrder(on: boolean) {
    setManualOrder(on);
    if (!on) return;
    setSelExp((prev) =>
      prev.length ? prev : sortedExperience(profile).map((e) => e.id),
    );
    setSelProj((prev) =>
      prev.length ? prev : sortedProjects(profile).map((p) => p.id),
    );
  }

  /** Moves an id one slot up (-1) or down (+1) within a selection list. */
  function moveId(list: string[], id: string, delta: -1 | 1): string[] {
    const i = list.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return list;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  }

  const [templateId, setTemplateId] = useState<ResumeTemplateId>("jake");
  const [latexMode, setLatexMode] = useState<"generated" | "custom">(
    "generated",
  );
  const [customLatexDraft, setCustomLatexDraft] = useState("");

  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfObjectUrl, setPdfObjectUrl] = useState<string | null>(null);
  const pdfUrlRef = useRef<string | null>(null);

  const hydrateFromDoc = useCallback((d: ResumeDoc) => {
    setTitle(d.title);
    setSubsetEnabled(d.subsetEnabled ?? false);
    setManualOrder(d.manualOrder ?? false);
    setSelExp([...(d.defaults?.experienceIds ?? [])]);
    setSelProj([...(d.defaults?.projectIds ?? [])]);
    setTemplateId(d.template ?? "jake");
    setLatexMode(d.latexMode ?? "generated");
    setCustomLatexDraft(d.customLatex ?? "");
    setOverridesDraft(
      structuredClone(d.overrides ?? emptyResumeOverrides()) as ResumeOverrides,
    );
  }, []);

  const lastHydrateKey = useRef<string>("");
  useEffect(() => {
    if (!doc) return;
    const key = `${doc.id}:${doc.updatedAt}`;
    if (lastHydrateKey.current === key) return;
    lastHydrateKey.current = key;
    hydrateFromDoc(doc);
  }, [doc, hydrateFromDoc]);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) {
        URL.revokeObjectURL(pdfUrlRef.current);
        pdfUrlRef.current = null;
      }
    };
  }, []);

  /**
   * With manual order on, selected rows render in their stored order (and
   * first), so the list mirrors what the PDF will contain. Otherwise the
   * existing date-sorted view is unchanged.
   *
   * Declared above the `!doc` early return — hooks must run in the same order
   * on every render.
   */
  const orderedExperience = useMemo(() => {
    const sorted = sortedExperience(profile);
    if (!manualOrder) return sorted;
    const byId = new Map(sorted.map((e) => [e.id, e]));
    const chosen = selExp
      .map((id) => byId.get(id))
      .filter((e): e is (typeof sorted)[number] => Boolean(e));
    const rest = sorted.filter((e) => !selExp.includes(e.id));
    return [...chosen, ...rest];
  }, [manualOrder, profile, selExp]);

  const orderedProjects = useMemo(() => {
    const sorted = sortedProjects(profile);
    if (!manualOrder) return sorted;
    const byId = new Map(sorted.map((p) => [p.id, p]));
    const chosen = selProj
      .map((id) => byId.get(id))
      .filter((p): p is (typeof sorted)[number] => Boolean(p));
    const rest = sorted.filter((p) => !selProj.includes(p.id));
    return [...chosen, ...rest];
  }, [manualOrder, profile, selProj]);

  const previewDoc = useMemo((): ResumeDoc | null => {
    if (!doc) return null;
    return {
      ...doc,
      subsetEnabled,
      manualOrder,
      defaults: { experienceIds: selExp, projectIds: selProj },
      overrides: overridesDraft,
    };
  }, [doc, subsetEnabled, manualOrder, selExp, selProj, overridesDraft]);

  const displayProfile = useMemo(() => {
    if (!previewDoc) return profile;
    return mergeProfileForResume(profile, previewDoc);
  }, [profile, previewDoc]);

  const generatedLatex = useMemo(() => {
    if (!doc) return "";
    return renderResumeTex(templateId, {
      profile: displayProfile,
      experienceIds: selExp,
      projectIds: selProj,
      subsetEnabled,
      manualOrder,
      title: title.trim() || doc.title,
    });
  }, [
    doc,
    templateId,
    displayProfile,
    selExp,
    selProj,
    subsetEnabled,
    manualOrder,
    title,
  ]);

  const effectiveLatex = useMemo(() => {
    if (latexMode === "custom" && customLatexDraft.trim()) {
      return customLatexDraft;
    }
    return generatedLatex;
  }, [latexMode, customLatexDraft, generatedLatex]);

  function persist(nextDoc: ResumeDoc) {
    // Each button saves only part of the draft; re-hydrating from our own save
    // would throw away the other unsaved edits (title, selection, template…).
    lastHydrateKey.current = `${nextDoc.id}:${nextDoc.updatedAt}`;
    const next = docs.map((d) => (d.id === nextDoc.id ? nextDoc : d));
    setDocs(next);
    void persistResumes(next);
  }

  function replacePdfUrl(next: string | null) {
    if (pdfUrlRef.current) {
      URL.revokeObjectURL(pdfUrlRef.current);
      pdfUrlRef.current = null;
    }
    pdfUrlRef.current = next;
    setPdfObjectUrl(next);
  }

  async function compileLatexViaApi(tex: string): Promise<Uint8Array> {
    const res = await fetch("/api/latex/pdf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ latex: tex }),
    });
    const ct = res.headers.get("content-type") ?? "";
    if (!res.ok) {
      let msg = `Compile failed (${res.status})`;
      if (ct.includes("application/json")) {
        const j = (await res.json()) as { error?: string; stderr?: string };
        const parts = [j.error, j.stderr?.trim()].filter(Boolean);
        msg = parts.join("\n\n").slice(0, 4000) || msg;
      } else {
        msg = (await res.text()).slice(0, 800) || msg;
      }
      throw new Error(msg);
    }
    return new Uint8Array(await res.arrayBuffer());
  }

  /**
   * Compiles to a PDF, shrinking bullets to keep it to one page. Custom
   * hand-edited LaTeX is compiled as-is — we can't safely trim raw text the
   * user wrote themselves.
   */
  async function buildFittedPdf(): Promise<{
    bytes: Uint8Array;
    bulletsDropped: number;
  }> {
    if (latexMode === "custom" && customLatexDraft.trim()) {
      const bytes = await compileLatexViaApi(customLatexDraft);
      return { bytes, bulletsDropped: 0 };
    }
    const fitted = await compileGeneratedResume({
      profile: displayProfile,
      experienceIds: selExp,
      projectIds: selProj,
      subsetEnabled,
      manualOrder,
      template: templateId,
      title: title.trim() || doc?.title,
    });
    return { bytes: fitted.pdfBytes, bulletsDropped: fitted.bulletsDropped };
  }

  async function compilePdfPreview() {
    if (!effectiveLatex.trim()) return;
    setPdfError(null);
    setPdfBusy(true);
    try {
      const { bytes } = await buildFittedPdf();
      const blob = new Blob([new Uint8Array(bytes)], {
        type: "application/pdf",
      });
      const url = URL.createObjectURL(blob);
      replacePdfUrl(url);
    } catch (e) {
      setPdfError(e instanceof Error ? e.message : "Compile error");
      replacePdfUrl(null);
    } finally {
      setPdfBusy(false);
    }
  }

  async function downloadPdf() {
    if (upload && uploadUrl) {
      const a = document.createElement("a");
      a.href = uploadUrl;
      a.download = upload.filename;
      a.click();
      return;
    }
    if (!effectiveLatex.trim()) return;
    setPdfError(null);
    setPdfBusy(true);
    try {
      const { bytes } = await buildFittedPdf();
      const blob = new Blob([new Uint8Array(bytes)], {
        type: "application/pdf",
      });
      const base = (title.trim() || doc?.title || "resume").replaceAll(
        "/",
        "-",
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${base}.pdf`;
      a.click();
      // Deferred: revoking synchronously right after click() can race the
      // browser's async read of the blob for the download, silently dropping it.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setPdfError(e instanceof Error ? e.message : "Could not build PDF.");
    } finally {
      setPdfBusy(false);
    }
  }

  function toggleId(list: string[], id: string, on: boolean) {
    const set = new Set(list);
    if (on) set.add(id);
    else set.delete(id);
    return [...set];
  }

  // The Preview tab shows the same PDF that Download produces. An HTML imitation
  // drifted from it (fonts, spacing, bold numbers, bullets the one-page fit
  // drops), so it only stands in while the first build runs or if one fails.
  // While an uploaded PDF is in use it is the résumé: preview and Download show it.
  const upload = activeUpload(doc);
  const uploaded = Boolean(upload);
  const uploadUrl = useUploadUrl(upload);
  const buildRef = useRef(buildFittedPdf);
  useEffect(() => { buildRef.current = buildFittedPdf; });
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewTrimmed, setPreviewTrimmed] = useState(0);
  useEffect(() => {
    // An uploaded résumé is its own PDF; there is nothing to build.
    if (view !== "preview" || !effectiveLatex.trim() || uploaded) return;
    let stale = false;
    const timer = setTimeout(async () => {
      setPreviewBusy(true);
      try {
        const { bytes, bulletsDropped } = await buildRef.current();
        if (stale) return;
        replacePdfUrl(URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/pdf" })));
        setPreviewTrimmed(bulletsDropped);
        setPreviewError(null);
      } catch (e) {
        if (!stale) setPreviewError(e instanceof Error ? e.message : "Could not build the PDF preview.");
      } finally {
        if (!stale) setPreviewBusy(false);
      }
    }, PREVIEW_DEBOUNCE_MS);
    return () => { stale = true; clearTimeout(timer); };
  }, [view, effectiveLatex, uploaded]);

  function selectAllProfileEntries() {
    setSelExp(profile.experience.map((e) => e.id));
    setSelProj(profile.projects.map((p) => p.id));
  }

  function clearSelection() {
    setSelExp([]);
    setSelProj([]);
  }

  if (!storageReady) {
    return (
      <p className="text-sm text-muted">Loading…</p>
    );
  }

  if (!doc) {
    return (
      <div className="text-sm text-muted">
        Resume not found.
      </div>
    );
  }


  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold tracking-tight">
            {doc.title}
          </h1>
          <p className="mt-1 text-sm text-muted">
            Pick profile rows, customize text for this resume only, edit LaTeX,
            or use Optimize for a JD-specific pass.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/optimize/resume?baseId=${encodeURIComponent(doc.id)}`}
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-2 text-sm hover:bg-surface-sunken "
          >
            <AiMagicIcon size="sm" />
            Optimize for JD
          </Link>
          <button
            type="button"
            onClick={() =>
              downloadText(
                `${(title.trim() || doc.title).replaceAll("/", "-")}.tex`,
                effectiveLatex,
              )
            }
            className="rounded-md border border-border px-3 py-2 text-sm hover:bg-surface-sunken "
          >
            Download .tex
          </button>
          <button
            type="button"
            disabled={pdfBusy || (!uploaded && !effectiveLatex.trim())}
            onClick={() => void downloadPdf()}
            className="rounded-md border border-border px-3 py-2 text-sm hover:bg-surface-sunken disabled:opacity-50 "
          >
            {pdfBusy ? "…" : "Download PDF"}
          </button>
        </div>
      </div>

      {pdfError ? (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-100">
          {pdfError}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setView("preview")}
          className={cx(
            "rounded-md px-3 py-1.5 text-sm transition",
            view === "preview"
              ? "bg-accent text-on-accent"
              : "text-muted hover:bg-surface-sunken ",
          )}
        >
          Preview
        </button>
        <button
          type="button"
          onClick={() => setView("customize")}
          className={cx(
            "rounded-md px-3 py-1.5 text-sm transition",
            view === "customize"
              ? "bg-accent text-on-accent"
              : "text-muted hover:bg-surface-sunken ",
          )}
        >
          Customize
        </button>
        <button
          type="button"
          onClick={() => setView("latex")}
          className={cx(
            "rounded-md px-3 py-1.5 text-sm transition",
            view === "latex"
              ? "bg-accent text-on-accent"
              : "text-muted hover:bg-surface-sunken ",
          )}
        >
          LaTeX
        </button>
        <button
          type="button"
          onClick={() => setView("upload")}
          className={cx(
            "rounded-md px-3 py-1.5 text-sm transition",
            view === "upload"
              ? "bg-accent text-on-accent"
              : "text-muted hover:bg-surface-sunken ",
          )}
        >
          Upload PDF
        </button>
      </div>

      {upload && view !== "upload" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface-sunken px-4 py-2.5 text-sm">
          <span className="text-muted">
            This résumé uses your uploaded PDF, <span className="font-medium text-foreground">{upload.filename}</span>.
            {view === "preview" ? "" : " Changes here apply when you switch back to the built version."}
          </span>
          <button
            type="button"
            onClick={() => persist({ ...doc, uploadedPdf: { ...upload, active: false }, updatedAt: Date.now() })}
            className="rounded-md border border-border bg-surface px-2.5 py-1 text-xs font-medium hover:bg-surface-sunken"
          >
            Use the built version
          </button>
        </div>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-2">
        <div className="flex flex-col gap-4">
          <div className="text-sm font-semibold">Document</div>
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
          <button
            type="button"
            onClick={() => {
              persist({
                ...doc,
                title: title.trim() || doc.title,
                overrides: overridesDraft,
                updatedAt: Date.now(),
              });
            }}
            className="self-start rounded-md bg-accent px-3 py-2 text-sm font-medium text-on-accent hover:bg-accent-hover"
          >
            Save title
          </button>

          <div className="rounded-lg border border-border p-4 text-sm">
            <div className="font-semibold">Profile entries on this resume</div>
            <p className="mt-1 text-xs text-muted">
              Turn on “Pick from profile” to show only checked roles and
              projects (e.g. two cybersecurity jobs). Off = use all profile
              entries unless you list specific IDs (legacy).
            </p>
            <label className="mt-3 flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={subsetEnabled}
                onChange={(e) => {
                  const on = e.target.checked;
                  setSubsetEnabled(on);
                  if (on && selExp.length === 0 && selProj.length === 0) {
                    selectAllProfileEntries();
                  }
                }}
                className="rounded border-zinc-300"
              />
              <span>Pick from profile (strict selection)</span>
            </label>

            <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={manualOrder}
                onChange={(e) => enableManualOrder(e.target.checked)}
                className="rounded border-zinc-300"
              />
              <span>
                Manual order{" "}
                <span className="text-muted">
                  (otherwise newest first by date)
                </span>
              </span>
            </label>

            <div
              className={cx(
                "mt-3 space-y-3",
                !subsetEnabled && "pointer-events-none opacity-50",
              )}
            >
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={selectAllProfileEntries}
                  className="rounded-lg border border-border px-2 py-1 text-xs"
                >
                  Select all
                </button>
                <button
                  type="button"
                  onClick={clearSelection}
                  className="rounded-lg border border-border px-2 py-1 text-xs"
                >
                  Clear all
                </button>
              </div>

              <div>
                <div className="text-xs font-medium text-muted">
                  Experience
                </div>
                <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto rounded-lg border border-border p-2">
                  {orderedExperience.map((exp) => (
                    <li key={exp.id} className="flex items-start gap-1">
                      <label className="flex flex-1 cursor-pointer items-start gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={selExp.includes(exp.id)}
                          onChange={(e) =>
                            setSelExp((prev) =>
                              toggleId(prev, exp.id, e.target.checked),
                            )
                          }
                          className="mt-0.5 rounded border-zinc-300"
                        />
                        <span>
                          <span className="font-medium">
                            {(exp.title || "").trim() || "(Role)"}
                          </span>
                          <span className="text-muted">
                            {" "}
                            · {(exp.company || "").trim() || "Company"}
                          </span>
                        </span>
                      </label>
                      {manualOrder && selExp.includes(exp.id) ? (
                        <MoveButtons
                          index={selExp.indexOf(exp.id)}
                          total={selExp.length}
                          onMove={(d) =>
                            setSelExp((prev) => moveId(prev, exp.id, d))
                          }
                        />
                      ) : null}
                    </li>
                  ))}
                  {profile.experience.length === 0 ? (
                    <li className="text-xs text-muted">No experience in profile.</li>
                  ) : null}
                </ul>
              </div>

              <div>
                <div className="text-xs font-medium text-muted">
                  Projects
                </div>
                <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto rounded-lg border border-border p-2">
                  {orderedProjects.map((proj) => (
                    <li key={proj.id} className="flex items-start gap-1">
                      <label className="flex flex-1 cursor-pointer items-start gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={selProj.includes(proj.id)}
                          onChange={(e) =>
                            setSelProj((prev) =>
                              toggleId(prev, proj.id, e.target.checked),
                            )
                          }
                          className="mt-0.5 rounded border-zinc-300"
                        />
                        <span>
                          <span className="font-medium">
                            {(proj.name || "").trim() || "(Project)"}
                          </span>
                          {(proj.role || "").trim() ? (
                            <span className="text-muted">
                              {" "}
                              · {(proj.role || "").trim()}
                            </span>
                          ) : null}
                        </span>
                      </label>
                      {manualOrder && selProj.includes(proj.id) ? (
                        <MoveButtons
                          index={selProj.indexOf(proj.id)}
                          total={selProj.length}
                          onMove={(d) =>
                            setSelProj((prev) => moveId(prev, proj.id, d))
                          }
                        />
                      ) : null}
                    </li>
                  ))}
                  {profile.projects.length === 0 ? (
                    <li className="text-xs text-muted">No projects in profile.</li>
                  ) : null}
                </ul>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                persist({
                  ...doc,
                  subsetEnabled,
                  manualOrder,
                  defaults: {
                    experienceIds: selExp,
                    projectIds: selProj,
                  },
                  overrides: overridesDraft,
                  updatedAt: Date.now(),
                });
              }}
              className="mt-4 rounded-md bg-accent px-3 py-2 text-sm font-medium text-on-accent hover:bg-accent-hover"
            >
              Save profile selection
            </button>
          </div>

          <div className="rounded-lg border border-border p-4 text-sm">
            <div className="font-semibold">JD (legacy)</div>
            <div className="mt-2 whitespace-pre-wrap text-xs text-muted">
              {doc.jd || "(empty — use Optimize for new flow)"}
            </div>
          </div>
        </div>

        <div className="flex min-h-0 flex-col gap-3">
          {view === "preview" && upload && uploadUrl ? (
            <>
              <div className="text-sm font-semibold">Preview</div>
              <iframe
                title="Resume PDF preview"
                src={`${uploadUrl}#view=FitH&toolbar=0`}
                className="h-[80vh] min-h-[520px] w-full rounded-md border border-border bg-white"
              />
            </>
          ) : null}

          {view === "preview" && !upload && previewDoc ? (
            <>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="text-sm font-semibold">Preview</div>
                <div className="text-xs text-muted" aria-live="polite">
                  {previewBusy ? "Updating PDF…" : previewTrimmed > 0
                    ? `${previewTrimmed} bullet${previewTrimmed === 1 ? "" : "s"} left out to fit one page`
                    : pdfObjectUrl ? "Exactly what Download PDF gives you" : ""}
                </div>
              </div>
              {pdfObjectUrl && !previewError ? (
                <iframe
                  title="Resume PDF preview"
                  src={`${pdfObjectUrl}#view=FitH&toolbar=0`}
                  className="h-[80vh] min-h-[520px] w-full rounded-md border border-border bg-white"
                />
              ) : (
                <>
                  <p className="text-xs text-muted">
                    {previewError
                      ? `The PDF preview failed (${previewError.split("\n")[0]}). Showing an approximate layout instead.`
                      : "Building the PDF… this approximate layout is shown until it's ready."}
                  </p>
                  <div className="opacity-70">
                    <JakeResumePreview profile={displayProfile} doc={previewDoc} highlightMetrics />
                  </div>
                </>
              )}
            </>
          ) : null}

          {view === "customize" && previewDoc ? (
            <>
              <div className="text-sm font-semibold">Customize this resume</div>
              <ResumeCustomizePanel
                profile={profile}
                mergedProfile={displayProfile}
                overrides={overridesDraft}
                setOverrides={setOverridesDraft}
                includedExperience={resumeFilteredExperience(
                  profile,
                  subsetEnabled,
                  selExp,
                  manualOrder,
                )}
                includedProjects={resumeFilteredProjects(
                  profile,
                  subsetEnabled,
                  selProj,
                  manualOrder,
                )}
                manualOrder={manualOrder}
                onEnableManualOrder={() => enableManualOrder(true)}
                onMoveExperience={(id, d) =>
                  setSelExp((prev) => moveId(prev, id, d))
                }
                onMoveProject={(id, d) =>
                  setSelProj((prev) => moveId(prev, id, d))
                }
                onSave={() => {
                  persist({
                    ...doc,
                    overrides: overridesDraft,
                    updatedAt: Date.now(),
                  });
                }}
              />
            </>
          ) : null}

          {view === "upload" ? <UploadPanel doc={doc} onChange={persist} /> : null}

          {view === "latex" ? (
            <div className="flex flex-col gap-3">
              <div className="text-sm font-semibold">LaTeX</div>
              <div className="flex flex-wrap gap-1 rounded-lg border border-border p-1">
                <button
                  type="button"
                  onClick={() => setLatexMode("generated")}
                  className={cx(
                    "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                    latexMode === "generated"
                      ? "bg-accent text-on-accent"
                      : "text-muted hover:bg-surface-sunken hover:text-foreground",
                  )}
                >
                  From template
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLatexMode("custom");
                    if (!customLatexDraft.trim()) {
                      setCustomLatexDraft(generatedLatex);
                    }
                  }}
                  className={cx(
                    "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                    latexMode === "custom"
                      ? "bg-accent text-on-accent"
                      : "text-muted hover:bg-surface-sunken hover:text-foreground",
                  )}
                >
                  Custom document
                </button>
              </div>

              {latexMode === "generated" ? (
                <>
                  <div className="flex flex-col gap-1.5">
                    <span className="eyebrow">Template</span>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      {RESUME_TEMPLATES.map((t) => {
                        const active = templateId === t.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => {
                              setTemplateId(t.id);
                              persist({
                                ...doc,
                                template: t.id,
                                overrides: overridesDraft,
                                updatedAt: Date.now(),
                              });
                            }}
                            className={cx(
                              "rounded-lg border p-2.5 text-left transition-colors",
                              active
                                ? "border-accent bg-accent-light"
                                : "border-border bg-surface-raised hover:border-border-hover hover:bg-surface-sunken",
                            )}
                          >
                            <div
                              className={cx(
                                "text-xs font-semibold",
                                active && "text-accent-dark",
                              )}
                            >
                              {t.label}
                            </div>
                            <div className="mt-0.5 text-[11px] leading-snug text-muted">
                              {t.bestFor}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <p className="text-xs leading-relaxed text-muted">
                    {RESUME_TEMPLATES.find((t) => t.id === templateId)?.blurb}{" "}
                    Read-only — it rebuilds from your profile and the selection
                    on the left. Switch to Custom document to edit the .tex
                    directly.
                  </p>
                </>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setCustomLatexDraft(generatedLatex)}
                    className="rounded-lg border border-border px-2 py-1 text-xs transition-colors hover:bg-surface-sunken"
                  >
                    Start from {RESUME_TEMPLATES.find((t) => t.id === templateId)?.label ?? "template"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const hasWork = customLatexDraft.trim().length > 0;
                      if (
                        hasWork &&
                        !window.confirm(
                          "Replace the current custom LaTeX with a blank starter document?",
                        )
                      ) {
                        return;
                      }
                      setCustomLatexDraft(BLANK_LATEX_STARTER);
                    }}
                    className="rounded-lg border border-border px-2 py-1 text-xs transition-colors hover:bg-surface-sunken"
                  >
                    Blank slate
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      persist({
                        ...doc,
                        latexMode: "custom",
                        customLatex: customLatexDraft,
                        overrides: overridesDraft,
                        updatedAt: Date.now(),
                      });
                      setLatexMode("custom");
                    }}
                    className="rounded-lg bg-accent px-2 py-1 text-xs font-medium text-on-accent"
                  >
                    Save custom LaTeX
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      persist({
                        ...doc,
                        latexMode: "generated",
                        overrides: overridesDraft,
                        updatedAt: Date.now(),
                      });
                      setLatexMode("generated");
                    }}
                    className="rounded-lg border border-border px-2 py-1 text-xs"
                  >
                    Use generated again
                  </button>
                </div>
              )}

              <textarea
                value={latexMode === "custom" ? customLatexDraft : generatedLatex}
                onChange={(e) => {
                  if (latexMode === "custom") {
                    setCustomLatexDraft(e.target.value);
                  }
                }}
                readOnly={latexMode === "generated"}
                spellCheck={false}
                rows={22}
                className="min-h-[280px] w-full rounded-lg border border-border bg-surface px-3 py-2 font-mono text-xs outline-none focus:border-accent"
              />

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={pdfBusy || !effectiveLatex.trim()}
                  onClick={() => void compilePdfPreview()}
                  className="rounded-md border border-border px-3 py-2 text-sm hover:bg-surface-sunken disabled:opacity-50 "
                >
                  {pdfBusy ? "Compiling…" : "Compile preview (PDF)"}
                </button>
              </div>

              {pdfObjectUrl ? (
                <div className="flex flex-col gap-2">
                  <div className="text-xs font-medium text-muted">
                    PDF preview (local)
                  </div>
                  <iframe
                    title="LaTeX PDF preview"
                    src={pdfObjectUrl}
                    className="h-[520px] w-full rounded-md border border-border"
                  />
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
