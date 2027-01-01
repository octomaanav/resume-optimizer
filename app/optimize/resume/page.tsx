"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { buildAiHeaders } from "../../lib/ai-client";
import type { ResumeDoc } from "../../lib/document-schemas";
import type { Profile } from "../../lib/profile-model";
import { mergeProfileForResume } from "../../lib/merge-profile-for-resume";
import { hasTemplateTokens, renderResumeTex, resolveCustomLatex } from "../../lib/resume-templates";
import { compileGeneratedResume } from "../../lib/resume-pdf-client";
import { JakeResumePreview } from "../../resumes/[id]/jake-preview";
import {
  useHydratedProfile,
  useHydratedResumes,
  useHydratedSettings,
  useWorkspaceOptimizations,
} from "../../lib/use-hydrated-storage";
import { AiMagicIcon } from "../../components/ai-magic-icon";
import { OptimizationModal } from "../../components/optimization-modal";
import { AiErrorMessage } from "@/app/components/ai-error-message";
import { JdKeywordMatchCard } from "../../components/jd-keyword-match-card";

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

async function copyToClipboard(text: string) {
  await navigator.clipboard.writeText(text);
}

export default function OptimizeResumePage() {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted">Loading…</p>
      }
    >
      <OptimizeResumeInner />
    </Suspense>
  );
}

function SelectionSummary({
  experienceRows,
  projectRows,
}: {
  experienceRows: Array<{ id: string; label: string | null; dates: string | null }>;
  projectRows: Array<{ id: string; label: string | null; dates: string | null }>;
}) {
  const nExp = experienceRows.length;
  const nProj = projectRows.length;
  if (nExp === 0 && nProj === 0) return null;

  return (
    <div className="rounded-lg border border-border bg-surface p-4">
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-border">
        <h2 className="text-xs font-semibold text-foreground">
          Selected for this job
        </h2>
        <span className="text-[11px] text-muted tabular-nums">
          {nExp} role{nExp === 1 ? "" : "s"} · {nProj} project{nProj === 1 ? "" : "s"}
        </span>
      </div>
      <div className="mt-3 space-y-3">
        {nExp > 0 ? (
          <div>
            <div className="text-[11px] font-medium text-muted">Experience</div>
            <ul className="mt-1.5 space-y-1.5">
              {experienceRows.map((row) => (
                <li
                  key={row.id}
                  className="flex items-baseline justify-between gap-2 rounded-md bg-surface-sunken px-2.5 py-1.5 text-xs"
                >
                  <span className="min-w-0 truncate font-medium text-foreground">
                    {row.label ?? (
                      <span className="text-amber-700 dark:text-amber-300">
                        Unknown: <code className="font-mono">{row.id}</code>
                      </span>
                    )}
                  </span>
                  {row.dates ? (
                    <span className="shrink-0 text-[11px] text-muted tabular-nums">
                      {row.dates}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {nProj > 0 ? (
          <div>
            <div className="text-[11px] font-medium text-muted">Projects</div>
            <ul className="mt-1.5 space-y-1.5">
              {projectRows.map((row) => (
                <li
                  key={row.id}
                  className="flex items-baseline justify-between gap-2 rounded-md bg-surface-sunken px-2.5 py-1.5 text-xs"
                >
                  <span className="min-w-0 truncate font-medium text-foreground">
                    {row.label ?? (
                      <span className="text-amber-700 dark:text-amber-300">
                        Unknown: <code className="font-mono">{row.id}</code>
                      </span>
                    )}
                  </span>
                  {row.dates ? (
                    <span className="shrink-0 text-[11px] text-muted tabular-nums">
                      {row.dates}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function lineDiffStats(original: string[], optimized: string[]) {
  const n = Math.max(original.length, optimized.length);
  let linesChanged = 0;
  for (let i = 0; i < n; i++) {
    if (
      (original[i] ?? "").trim() !== (optimized[i] ?? "").trim()
    ) {
      linesChanged++;
    }
  }
  return {
    linesChanged,
    profileCount: original.length,
    optimizedCount: optimized.length,
  };
}

function Stepper({
  step,
  hasSelection,
  onSelectStep,
}: {
  step: 1 | 2 | 3;
  hasSelection: boolean;
  onSelectStep: (s: 1 | 2 | 3) => void;
}) {
  const labels = ["Job & match", "Bullets", "Export"];
  return (
    <nav aria-label="Tailor steps" className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-sunken p-1">
      {labels.map((label, i) => {
        const n = (i + 1) as 1 | 2 | 3;
        const active = step === n;
        const disabled = n > 1 && !hasSelection;
        return (
          <button
            key={label}
            type="button"
            disabled={disabled}
            onClick={() => onSelectStep(n)}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              active
                ? "bg-surface text-foreground shadow-xs"
                : disabled
                  ? "cursor-not-allowed text-muted/50"
                  : "text-muted hover:text-foreground"
            }`}
          >
            <span
              className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-semibold tabular-nums ${
                active
                  ? "bg-accent text-on-accent"
                  : step > n
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : "bg-border/70 text-muted"
              }`}
            >
              {n}
            </span>
            {label}
          </button>
        );
      })}
    </nav>
  );
}

function formatBulletMap(
  expMap: Record<string, string[]>,
  projMap: Record<string, string[]>,
  profile: Profile,
): string {
  const expById = new Map(profile.experience.map((e) => [e.id, e]));
  const projById = new Map(profile.projects.map((p) => [p.id, p]));
  const lines: string[] = [];

  for (const [id, bullets] of Object.entries(expMap)) {
    const e = expById.get(id);
    const label = e ? (e.title && e.company ? `${e.title} @ ${e.company}` : e.title || e.company || id) : id;
    lines.push(`[${label}]`);
    for (const b of bullets) lines.push(`• ${b}`);
    lines.push("");
  }
  for (const [id, bullets] of Object.entries(projMap)) {
    const p = projById.get(id);
    const label = p?.name || id;
    lines.push(`[${label}]`);
    for (const b of bullets) lines.push(`• ${b}`);
    lines.push("");
  }

  if (lines.length === 0) {
    // Fall back to profile bullets for the selected IDs
    for (const e of profile.experience) {
      if (e.bullets.length === 0) continue;
      const label = e.title && e.company ? `${e.title} @ ${e.company}` : e.title || e.company || e.id;
      lines.push(`[${label}]`);
      for (const b of e.bullets) lines.push(`• ${b}`);
      lines.push("");
    }
    for (const p of profile.projects) {
      if (p.bullets.length === 0) continue;
      lines.push(`[${p.name || p.id}]`);
      for (const b of p.bullets) lines.push(`• ${b}`);
      lines.push("");
    }
  }

  return lines.join("\n").trim() || "(no bullets)";
}

function OptimizeResumeInner() {
  const router = useRouter();
  const sp = useSearchParams();
  const baseId = sp.get("baseId") ?? "";

  const [profile] = useHydratedProfile();
  const [settings] = useHydratedSettings();
  const [resumes, , storageReady] = useHydratedResumes();
  const { resumeOptimizations, patchResumeOptimizations } =
    useWorkspaceOptimizations();
  const baseDoc: ResumeDoc | null = useMemo(
    () => resumes.find((d) => d.id === baseId) ?? null,
    [resumes, baseId]
  );

  const resumeProfile = useMemo(
    () =>
      baseDoc ? mergeProfileForResume(profile, baseDoc) : profile,
    [profile, baseDoc],
  );

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [jd, setJd] = useState("");
  const seededJd = useRef("");
  useEffect(() => {
    if (baseDoc?.jd && seededJd.current !== baseId && !resumeOptimizations[baseId]) {
      seededJd.current = baseId;
      setJd(baseDoc.jd);
    }
  }, [baseDoc, baseId, resumeOptimizations]);
  const [busy, setBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [selectedExperienceIds, setSelectedExperienceIds] = useState<
    string[]
  >([]);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [outputMarkdown, setOutputMarkdown] = useState("");
  const [experienceBulletsById, setExperienceBulletsById] = useState<
    Record<string, string[]>
  >({});
  const [projectBulletsById, setProjectBulletsById] = useState<
    Record<string, string[]>
  >({});
  const [optModal, setOptModal] = useState<{
    beforeExp: Record<string, string[]>;
    beforeProj: Record<string, string[]>;
    afterExp: Record<string, string[]>;
    afterProj: Record<string, string[]>;
  } | null>(null);

  // Hydrate the wizard from a previously saved optimization once per baseId
  // (keyed by createdAt, which is stable across a session — see the `prev?.createdAt
  // ?? Date.now()` saves below). `resumeOptimizations` gets a new object
  // reference on every workspace refresh (e.g. tab visibility change), which
  // would otherwise re-fire this on every such refresh and blow away
  // whatever JD/bullets/step the user currently has in progress.
  const lastHydrateKey = useRef<string>("");
  useEffect(() => {
    if (!storageReady || !baseId) return;
    const existingOpt = resumeOptimizations[baseId];
    if (!existingOpt) return;
    const key = `${baseId}:${existingOpt.createdAt}`;
    if (lastHydrateKey.current === key) return;
    lastHydrateKey.current = key;

    setJd(existingOpt.jd);
    setSelectedExperienceIds(existingOpt.selectedExperienceIds ?? []);
    setSelectedProjectIds(existingOpt.selectedProjectIds ?? []);
    setOutputMarkdown(existingOpt.outputMarkdown ?? "");
    setExperienceBulletsById(existingOpt.experienceBulletsById ?? {});
    setProjectBulletsById(existingOpt.projectBulletsById ?? {});
    if (
      (existingOpt.selectedExperienceIds?.length ?? 0) > 0 ||
      (existingOpt.selectedProjectIds?.length ?? 0) > 0
    ) {
      const hasOverrides =
        Object.keys(existingOpt.experienceBulletsById ?? {}).length > 0 ||
        Object.keys(existingOpt.projectBulletsById ?? {}).length > 0;
      // Hydrate the saved workflow stage after its external document loads.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStep(hasOverrides ? 3 : 2);
    }
  }, [storageReady, baseId, resumeOptimizations]);

  const { tailoredMatchProfile, beforeBulletsMatchProfile } = useMemo(() => {
    const hasSelection = selectedExperienceIds.length > 0 || selectedProjectIds.length > 0;
    if (!hasSelection) {
      return { tailoredMatchProfile: null, beforeBulletsMatchProfile: null };
    }
    const expSet = new Set(selectedExperienceIds);
    const projSet = new Set(selectedProjectIds);
    const selectedExps = resumeProfile.experience.filter((e) => expSet.has(e.id));
    const selectedProjs = resumeProfile.projects.filter((p) => projSet.has(p.id));
    const hasBulletOverrides =
      Object.keys(experienceBulletsById).length > 0 ||
      Object.keys(projectBulletsById).length > 0;
    const before: Profile = {
      ...resumeProfile,
      experience: selectedExps,
      projects: selectedProjs,
    };
    const tailored: Profile = {
      ...resumeProfile,
      experience: selectedExps.map((e) => ({
        ...e,
        bullets: experienceBulletsById[e.id] ?? e.bullets,
      })),
      projects: selectedProjs.map((p) => ({
        ...p,
        bullets: projectBulletsById[p.id] ?? p.bullets,
      })),
    };
    return {
      tailoredMatchProfile: tailored,
      beforeBulletsMatchProfile: hasBulletOverrides ? before : null,
    };
  }, [
    resumeProfile,
    selectedExperienceIds,
    selectedProjectIds,
    experienceBulletsById,
    projectBulletsById,
  ]);

  const outputLatex = useMemo(() => {
    const hasPick =
      selectedExperienceIds.length > 0 || selectedProjectIds.length > 0;
    const renderArgs = {
      profile: resumeProfile,
      experienceIds: selectedExperienceIds,
      projectIds: selectedProjectIds,
      subsetEnabled: hasPick,
      title: baseDoc?.title ?? "resume",
      experienceBulletsById,
      projectBulletsById,
      highlightMetrics: true,
    };
    if (baseDoc?.latexMode === "custom" && hasTemplateTokens(baseDoc.customLatex)) {
      return resolveCustomLatex(baseDoc.customLatex, baseDoc.template ?? "jake", renderArgs);
    }
    return renderResumeTex(baseDoc?.template ?? "jake", renderArgs);
  }, [
    resumeProfile,
    selectedExperienceIds,
    selectedProjectIds,
    baseDoc,
    experienceBulletsById,
    projectBulletsById,
  ]);

  const selectedExperienceLabels = useMemo(() => {
    const byId = new Map(resumeProfile.experience.map((e) => [e.id, e]));
    return selectedExperienceIds.map((id) => {
      const e = byId.get(id);
      if (!e) return { id, label: null as string | null, dates: null };
      const title = (e.title || "").trim();
      const company = (e.company || "").trim();
      const label =
        title && company
          ? `${title} · ${company}`
          : title || company || id;
      const dates = [e.start, e.end].filter(Boolean).join(" – ");
      return { id, label, dates: dates || null };
    });
  }, [resumeProfile.experience, selectedExperienceIds]);

  const selectedProjectLabels = useMemo(() => {
    const byId = new Map(resumeProfile.projects.map((p) => [p.id, p]));
    return selectedProjectIds.map((id) => {
      const p = byId.get(id);
      if (!p) return { id, label: null as string | null, dates: null };
      const name = (p.name || "").trim();
      const role = (p.role || "").trim();
      const label =
        name && role ? `${name} · ${role}` : name || role || id;
      const dates = [p.start, p.end].filter(Boolean).join(" – ");
      return { id, label, dates: dates || null };
    });
  }, [resumeProfile.projects, selectedProjectIds]);

  const bulletOptimizationComparison = useMemo(() => {
    const expById = new Map(resumeProfile.experience.map((e) => [e.id, e]));
    const projById = new Map(resumeProfile.projects.map((p) => [p.id, p]));
    const expLabel = new Map(
      selectedExperienceLabels.map((r) => [r.id, r.label])
    );
    const projLabel = new Map(
      selectedProjectLabels.map((r) => [r.id, r.label])
    );

    const experienceSections = selectedExperienceIds.map((id) => {
      const orig = expById.get(id)?.bullets ?? [];
      const opt = experienceBulletsById[id];
      const hasOverride = opt !== undefined;
      const st = hasOverride
        ? lineDiffStats(orig, opt)
        : {
            linesChanged: 0,
            profileCount: orig.length,
            optimizedCount: orig.length,
          };
      return {
        id,
        label: expLabel.get(id) ?? null,
        hasOverride,
        ...st,
      };
    });

    const projectSections = selectedProjectIds.map((id) => {
      const orig = projById.get(id)?.bullets ?? [];
      const opt = projectBulletsById[id];
      const hasOverride = opt !== undefined;
      const st = hasOverride
        ? lineDiffStats(orig, opt)
        : {
            linesChanged: 0,
            profileCount: orig.length,
            optimizedCount: orig.length,
          };
      return {
        id,
        label: projLabel.get(id) ?? null,
        hasOverride,
        ...st,
      };
    });

    return { experienceSections, projectSections };
  }, [
    resumeProfile.experience,
    resumeProfile.projects,
    selectedExperienceIds,
    selectedProjectIds,
    experienceBulletsById,
    projectBulletsById,
    selectedExperienceLabels,
    selectedProjectLabels,
  ]);

  async function runStage1Select() {
    setError(null);
    if (!baseDoc) {
      setError("Base resume not found.");
      return;
    }
    if (!resumeProfile.name.trim()) {
      setError("Add your name in Profile before optimizing.");
      return;
    }
    if (!jd.trim()) {
      setError("Paste a job description first.");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/ai/generate", {
        method: "POST",
        headers: buildAiHeaders(settings),
        body: JSON.stringify({
          kind: "resume",
          mode: "select",
          profile: resumeProfile,
          jd,
          skillsMd: settings.skillsMd ?? "",
          aiPrompts: settings.aiPrompts ?? {},
          template: "jake",
        }),
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Request failed (${res.status})`);
      }

      const data = (await res.json()) as {
        selectedExperienceIds: string[];
        selectedProjectIds: string[];
        outputMarkdown: string;
      };

      const selExp = (data.selectedExperienceIds ?? []).slice(0, 4);
      const selProj = (data.selectedProjectIds ?? []).slice(0, 2);
      const md = data.outputMarkdown ?? "";
      setSelectedExperienceIds(selExp);
      setSelectedProjectIds(selProj);
      setOutputMarkdown(md);
      setExperienceBulletsById({});
      setProjectBulletsById({});
      setStep(2);

      const snapshotLatex = renderResumeTex(baseDoc.template ?? "jake", {
        profile: resumeProfile,
        experienceIds: selExp,
        projectIds: selProj,
        subsetEnabled: selExp.length > 0 || selProj.length > 0,
        title: baseDoc.title,
      });

      const map = {
        ...resumeOptimizations,
        [baseId]: {
          baseResumeId: baseId,
          jd,
          createdAt: Date.now(),
          selectedExperienceIds: selExp,
          selectedProjectIds: selProj,
          outputMarkdown: md,
          outputLatex: snapshotLatex,
          experienceBulletsById: {},
          projectBulletsById: {},
        },
      };
      await patchResumeOptimizations(map);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  async function runStage2Bullets() {
    setError(null);
    if (!baseDoc) {
      setError("Base resume not found.");
      return;
    }
    if (!jd.trim()) {
      setError("Paste a job description first.");
      return;
    }
    if (selectedExperienceIds.length === 0 && selectedProjectIds.length === 0) {
      setError("Run stage 1 first (select experiences/projects).");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/ai/generate", {
        method: "POST",
        headers: buildAiHeaders(settings),
        body: JSON.stringify({
          kind: "resume",
          mode: "bullets",
          profile: resumeProfile,
          jd,
          skillsMd: settings.skillsMd ?? "",
          aiPrompts: settings.aiPrompts ?? {},
          selectedExperienceIds,
          selectedProjectIds,
        }),
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Request failed (${res.status})`);
      }

      const data = (await res.json()) as {
        experienceBulletsById?: Record<string, string[]>;
        projectBulletsById?: Record<string, string[]>;
      };

      const expMap = data.experienceBulletsById ?? {};
      const projMap = data.projectBulletsById ?? {};

      // Build before/after text for the modal
      const prevExp = { ...experienceBulletsById };
      const prevProj = { ...projectBulletsById };

      setExperienceBulletsById(expMap);
      setProjectBulletsById(projMap);

      setOptModal({
        beforeExp: prevExp,
        beforeProj: prevProj,
        afterExp: expMap,
        afterProj: projMap,
      });

      const prev = resumeOptimizations[baseId];
      const map = {
        ...resumeOptimizations,
        [baseId]: {
          baseResumeId: baseId,
          jd,
          createdAt: prev?.createdAt ?? Date.now(),
          selectedExperienceIds,
          selectedProjectIds,
          outputMarkdown,
          outputLatex,
          experienceBulletsById: expMap,
          projectBulletsById: projMap,
        },
      };
      await patchResumeOptimizations(map);
      setStep(3);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  async function onDownloadPdf() {
    setError(null);
    setPdfBusy(true);
    try {
      const hasPick =
        selectedExperienceIds.length > 0 || selectedProjectIds.length > 0;
      const fitted = await compileGeneratedResume({
        profile: resumeProfile,
        experienceIds: selectedExperienceIds,
        projectIds: selectedProjectIds,
        subsetEnabled: hasPick,
        template: baseDoc?.template ?? "jake",
        title: baseDoc?.title ?? "resume",
        experienceBulletsById,
        projectBulletsById,
        ...(baseDoc?.latexMode === "custom" && hasTemplateTokens(baseDoc.customLatex)
          ? {
              base: {
                template: baseDoc.template ?? "jake",
                overrides: baseDoc.overrides,
                latexMode: baseDoc.latexMode,
                customLatex: baseDoc.customLatex,
              },
            }
          : {}),
      });

      const blob = new Blob([new Uint8Array(fitted.pdfBytes)], {
        type: "application/pdf",
      });
      const base = (baseDoc?.title || "resume").replaceAll("/", "-");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${base}.pdf`;
      a.click();
      // Deferred: revoking synchronously right after click() can race the
      // browser's async read of the blob for the download, silently dropping it.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setToast(
        fitted.bulletsDropped > 0
          ? `PDF downloaded (trimmed ${fitted.bulletsDropped} bullet${fitted.bulletsDropped === 1 ? "" : "s"} to fit one page).`
          : "PDF downloaded.",
      );
      setTimeout(() => setToast(null), 2400);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not build PDF.");
    } finally {
      setPdfBusy(false);
    }
  }

  if (!storageReady) {
    return (
      <p className="text-sm text-muted">Loading…</p>
    );
  }

  if (!baseDoc) {
    if (!baseId) {
      const sorted = [...resumes].sort((a, b) => b.updatedAt - a.updatedAt);
      return (
        <div className="mx-auto flex max-w-lg flex-col gap-8">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
              <AiMagicIcon size="lg" className="drop-shadow-sm" />
              Tailor a resume
            </h1>
            <p className="mt-2 text-sm text-muted">
              Pick a base resume to optimize for a job description.
            </p>
          </div>
          {sorted.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted">
              No resumes yet.{" "}
              <Link href="/resumes/new" className="font-medium text-accent underline underline-offset-2">
                Create one
              </Link>{" "}
              or go to{" "}
              <Link href="/documents" className="font-medium text-accent underline underline-offset-2">
                Documents
              </Link>
              .
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {sorted.map((doc) => (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() =>
                    router.push(
                      `/optimize/resume?baseId=${encodeURIComponent(doc.id)}`
                    )
                  }
                  className="group flex items-center justify-between rounded-md border border-border bg-surface px-4 py-3.5 text-left transition-all hover:border-accent/40 hover:shadow-sm"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-light text-accent">
                      <AiMagicIcon size="sm" />
                    </span>
                    <span className="text-sm font-medium group-hover:text-accent transition-colors">{doc.title}</span>
                  </div>
                  <span className="text-xs text-muted">Select</span>
                </button>
              ))}
              <Link
                href="/documents"
                className="mt-2 text-center text-xs text-muted hover:text-foreground"
              >
                Manage documents
              </Link>
            </div>
          )}
        </div>
      );
    }

    return (
      <div className="text-sm text-muted">
        Missing or invalid <code className="font-mono text-xs">baseId</code>.
        Pick a base resume from{" "}
        <Link href="/documents" className="underline">
          Documents
        </Link>
        .
      </div>
    );
  }

  const hasSelection = selectedExperienceIds.length > 0 || selectedProjectIds.length > 0;
  const hasBulletOverrides =
    Object.keys(experienceBulletsById).length > 0 ||
    Object.keys(projectBulletsById).length > 0;
  const savedJd = resumeOptimizations[baseId]?.jd ?? "";
  const jdChanged = Boolean(savedJd.trim()) && jd.trim() !== savedJd.trim();
  const totalEditedBullets = [
    ...bulletOptimizationComparison.experienceSections,
    ...bulletOptimizationComparison.projectSections,
  ].reduce((sum, s) => sum + (s.hasOverride ? s.linesChanged : 0), 0);

  const savedOpt = resumeOptimizations[baseId];
  const hasSavedOpt = Boolean(
    savedOpt &&
      (savedOpt.jd.trim() ||
        savedOpt.selectedExperienceIds.length > 0 ||
        savedOpt.selectedProjectIds.length > 0),
  );

  async function resetOptimization() {
    const now = Date.now();
    const clearedOpt = {
      baseResumeId: baseId,
      jd: "",
      createdAt: now,
      selectedExperienceIds: [],
      selectedProjectIds: [],
      outputMarkdown: "",
      outputLatex: "",
      experienceBulletsById: {},
      projectBulletsById: {},
    };
    seededJd.current = baseId;
    lastHydrateKey.current = `${baseId}:${now}`;
    setStep(1);
    setJd("");
    setSelectedExperienceIds([]);
    setSelectedProjectIds([]);
    setOutputMarkdown("");
    setExperienceBulletsById({});
    setProjectBulletsById({});
    setError(null);
    await patchResumeOptimizations({
      ...resumeOptimizations,
      [baseId]: clearedOpt,
    });
    setToast("Reset to step 1.");
    setTimeout(() => setToast(null), 1500);
  }

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-5">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <h1 className="flex min-w-0 items-center gap-2 text-xl font-semibold tracking-tight">
            <AiMagicIcon size="md" className="shrink-0 drop-shadow-sm" />
            <span className="truncate">{baseDoc.title}</span>
          </h1>
          <Stepper
            step={step}
            hasSelection={hasSelection}
            onSelectStep={(s) => setStep(s)}
          />
        </div>
        <div className="flex items-center gap-2">
          {hasSavedOpt || hasSelection ? (
            <button
              type="button"
              onClick={() => void resetOptimization()}
              disabled={busy}
              className="rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-medium text-muted hover:bg-surface-sunken hover:text-foreground disabled:opacity-50"
            >
              Start over
            </button>
          ) : null}
          <Link
            href="/documents"
            className="rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-medium text-muted hover:bg-surface-sunken hover:text-foreground"
          >
            Documents
          </Link>
          {step === 3 ? (
            <>
              <button
                type="button"
                onClick={runStage1Select}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-sunken disabled:opacity-50"
              >
                <AiMagicIcon size="sm" className={busy ? "animate-pulse" : ""} />
                {busy ? "Tailoring…" : jdChanged ? "Tailor for new JD" : "Re-tailor"}
              </button>
              <button
                type="button"
                onClick={() => void onDownloadPdf()}
                disabled={pdfBusy}
                className="rounded-md bg-accent px-4 py-1.5 text-xs font-medium text-on-accent shadow-sm hover:bg-accent-dark disabled:opacity-50"
              >
                {pdfBusy ? "Building PDF…" : "Download PDF"}
              </button>
            </>
          ) : null}
        </div>
      </header>

      {step === 3 && jdChanged ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-accent/30 bg-accent-light px-4 py-2.5 text-xs text-foreground"
        >
          <span>
            You changed the job description — your keyword match updated, but the résumé below is still tailored for the previous job.
          </span>
          <button
            type="button"
            onClick={runStage1Select}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-on-accent hover:bg-accent-dark disabled:opacity-50"
          >
            <AiMagicIcon size="sm" className={`brightness-125 dark:brightness-100 ${busy ? "animate-pulse" : ""}`} />
            {busy ? "Tailoring…" : "Re-select & optimize"}
          </button>
        </div>
      ) : null}

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-200">
          <AiErrorMessage message={error} />
        </div>
      ) : null}
      {toast ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-200">
          {toast}
        </div>
      ) : null}

      {step === 1 ? (
        <div className="grid gap-5 lg:grid-cols-12 lg:items-start">
          <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4 lg:col-span-7">
            <div className="flex items-center justify-between">
              <label htmlFor="tailor-jd" className="text-xs font-semibold text-foreground">
                Job description
              </label>
              {jd.trim() ? (
                <button
                  type="button"
                  onClick={() => setJd("")}
                  className="text-[11px] text-muted hover:text-foreground"
                >
                  Clear
                </button>
              ) : null}
            </div>
            <textarea
              id="tailor-jd"
              value={jd}
              onChange={(e) => setJd(e.target.value)}
              rows={13}
              className="w-full resize-y rounded-md border border-border bg-surface-sunken px-3 py-2.5 text-sm leading-relaxed outline-none focus:border-accent"
              placeholder="Paste the JD…"
            />
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-xs text-muted">
                Picks your best 4 roles and 2 projects. Your base résumé stays untouched.
              </p>
              <button
                type="button"
                onClick={runStage1Select}
                disabled={busy}
                className="inline-flex items-center justify-center gap-2 rounded-md bg-accent px-5 py-2.5 text-sm font-medium text-on-accent shadow-sm hover:bg-accent-dark disabled:opacity-50"
              >
                <AiMagicIcon size="sm" className={`brightness-125 dark:brightness-100 ${busy ? "animate-pulse" : ""}`} />
                {busy ? "Selecting…" : "Select & continue"}
              </button>
            </div>
          </section>

          <aside className="flex flex-col gap-4 lg:col-span-5">
            {jd.trim() ? (
              <JdKeywordMatchCard
                jd={jd}
                profile={resumeProfile}
                tailoredProfile={tailoredMatchProfile}
                beforeTailoringProfile={beforeBulletsMatchProfile}
              />
            ) : (
              <div className="rounded-lg border border-dashed border-border bg-surface p-6 text-center text-xs text-muted">
                Paste a job description to see your live keyword match score and missing skills.
              </div>
            )}
          </aside>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="grid gap-5 lg:grid-cols-12 lg:items-start">
          <section className="flex flex-col gap-4 lg:col-span-7">
            <SelectionSummary
              experienceRows={selectedExperienceLabels}
              projectRows={selectedProjectLabels}
            />

            <div className="rounded-lg border border-border bg-surface p-4">
              <p className="text-xs leading-relaxed text-muted">
                Rewrites bullets for the selected roles and projects using facts already in your profile — no invented metrics or titles.
                {hasBulletOverrides ? (
                  <span className="ml-1 font-medium text-foreground">
                    ({totalEditedBullets} line{totalEditedBullets === 1 ? "" : "s"} tailored)
                  </span>
                ) : null}
              </p>
              <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
                <button
                  type="button"
                  onClick={runStage2Bullets}
                  disabled={busy}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-md bg-accent py-2.5 text-sm font-medium text-on-accent shadow-sm hover:bg-accent-dark disabled:opacity-50"
                >
                  <AiMagicIcon size="sm" className={`brightness-125 dark:brightness-100 ${busy ? "animate-pulse" : ""}`} />
                  {busy ? "Optimizing bullets…" : hasBulletOverrides ? "Re-optimize bullets" : "Optimize bullets"}
                </button>
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="flex-1 rounded-md border border-border bg-surface py-2.5 text-sm font-medium text-foreground hover:bg-surface-sunken"
                >
                  {hasBulletOverrides ? "Go to export" : "Skip to export"}
                </button>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="text-muted hover:text-foreground"
                >
                  ← Edit job description
                </button>
                {hasBulletOverrides ? (
                  <button
                    type="button"
                    onClick={() => {
                      setExperienceBulletsById({});
                      setProjectBulletsById({});
                      const prev = resumeOptimizations[baseId];
                      const map = {
                        ...resumeOptimizations,
                        [baseId]: {
                          baseResumeId: baseId,
                          jd,
                          createdAt: prev?.createdAt ?? Date.now(),
                          selectedExperienceIds,
                          selectedProjectIds,
                          outputMarkdown,
                          outputLatex,
                          experienceBulletsById: {},
                          projectBulletsById: {},
                        },
                      };
                      void patchResumeOptimizations(map);
                      setToast("Reverted to profile bullets.");
                      setTimeout(() => setToast(null), 1500);
                    }}
                    className="text-muted hover:text-foreground"
                  >
                    Clear bullet edits
                  </button>
                ) : null}
              </div>
            </div>
          </section>

          <aside className="flex flex-col gap-4 lg:col-span-5">
            <JdKeywordMatchCard
              jd={jd}
              profile={resumeProfile}
              tailoredProfile={tailoredMatchProfile}
              beforeTailoringProfile={beforeBulletsMatchProfile}
            />
          </aside>
        </div>
      ) : null}

      {step === 3 ? (
        <div className="grid gap-5 lg:grid-cols-12 lg:items-start">
          <aside className="flex flex-col gap-4 lg:col-span-4">
            <JdKeywordMatchCard
              jd={jd}
              profile={resumeProfile}
              tailoredProfile={tailoredMatchProfile}
              beforeTailoringProfile={beforeBulletsMatchProfile}
            />

            <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
              <div className="text-[11px] text-muted tabular-nums">
                {selectedExperienceIds.length} role{selectedExperienceIds.length === 1 ? "" : "s"} ·{" "}
                {selectedProjectIds.length} project{selectedProjectIds.length === 1 ? "" : "s"}
                {totalEditedBullets > 0 ? ` · ${totalEditedBullets} bullets tailored` : ""}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadText(
                      `${(baseDoc.title || "resume").replaceAll("/", "-")}.tex`,
                      outputLatex
                    )
                  }
                  className="flex-1 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-sunken"
                >
                  Download .tex
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await copyToClipboard(outputLatex);
                    setToast("LaTeX copied.");
                    setTimeout(() => setToast(null), 1500);
                  }}
                  className="flex-1 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-sunken"
                >
                  Copy LaTeX
                </button>
              </div>
            </div>

            <div className="divide-y divide-border rounded-lg border border-border bg-surface text-xs">
              <details className="px-4 py-2.5">
                <summary className="cursor-pointer font-medium text-muted hover:text-foreground">
                  Job description
                </summary>
                <textarea
                  value={jd}
                  onChange={(e) => setJd(e.target.value)}
                  rows={6}
                  className="mt-2.5 w-full resize-y rounded-md border border-border bg-surface-sunken px-2.5 py-2 text-xs leading-relaxed outline-none focus:border-accent"
                  placeholder="Paste the JD…"
                />
              </details>
              <details className="px-4 py-2.5">
                <summary className="cursor-pointer font-medium text-muted hover:text-foreground">
                  LaTeX source
                </summary>
                <textarea
                  value={outputLatex}
                  readOnly
                  rows={10}
                  className="mt-2.5 w-full rounded-md border border-border bg-surface-sunken px-2.5 py-2 font-mono text-[11px]"
                />
              </details>
            </div>
          </aside>

          <section className="flex flex-col gap-2 lg:col-span-8">
            <JakeResumePreview
              profile={resumeProfile}
              doc={{
                ...baseDoc,
                selected: {
                  experienceIds: selectedExperienceIds,
                  projectIds: selectedProjectIds,
                },
              }}
              experienceBulletsById={experienceBulletsById}
              projectBulletsById={projectBulletsById}
              highlightMetrics
            />
          </section>
        </div>
      ) : null}

      {optModal ? (
        <OptimizationModal
          open
          title="Bullet optimization"
          before={formatBulletMap(optModal.beforeExp, optModal.beforeProj, resumeProfile)}
          after={formatBulletMap(optModal.afterExp, optModal.afterProj, resumeProfile)}
          onAccept={() => setOptModal(null)}
          onRevert={() => {
            setExperienceBulletsById(optModal.beforeExp);
            setProjectBulletsById(optModal.beforeProj);
            const prev = resumeOptimizations[baseId];
            const map = {
              ...resumeOptimizations,
              [baseId]: {
                baseResumeId: baseId,
                jd,
                createdAt: prev?.createdAt ?? Date.now(),
                selectedExperienceIds,
                selectedProjectIds,
                outputMarkdown,
                outputLatex,
                experienceBulletsById: optModal.beforeExp,
                projectBulletsById: optModal.beforeProj,
              },
            };
            void patchResumeOptimizations(map);
            setOptModal(null);
          }}
          onReoptimize={() => {
            setOptModal(null);
            void runStage2Bullets();
          }}
          onClose={() => setOptModal(null)}
          busy={busy}
        />
      ) : null}
    </div>
  );
}

