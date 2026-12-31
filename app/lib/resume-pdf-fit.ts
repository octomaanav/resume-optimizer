import { PDFDocument } from "pdf-lib";

import type { Profile } from "./profile-model";
import { JAKE_ITEM_FONTS } from "./jake-latex";
import { renderResumeTex } from "./resume-templates";
import {
  resumeFilteredExperience,
  resumeFilteredProjects,
} from "./resume-filter";
import { experienceSortKey, projectSortKey } from "./sort-profile";
import { extractJdKeywordsDeterministic } from "./jd-keyword-extract";
import { findConcept } from "./jd-keyword-concepts";
import { profileSkillsFlat } from "./profile-skills";

export async function countPdfPages(bytes: Uint8Array | Buffer): Promise<number> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  return doc.getPageCount();
}

export interface FitResumeParams {
  profile: Profile;
  experienceIds?: string[];
  projectIds?: string[];
  subsetEnabled?: boolean;
  title?: string;
  experienceBulletsById?: Record<string, string[]>;
  projectBulletsById?: Record<string, string[]>;
  highlightMetrics?: boolean;
  /** When true, rows follow the id-list order instead of being sorted by date. */
  manualOrder?: boolean;
  /** Template id from the resume-templates registry. Default "jake". */
  template?: string;
  /** Compiles LaTeX source to a PDF's raw bytes. Throws (or rejects) on failure. */
  compile: (tex: string) => Promise<Uint8Array>;
  /** Resumes stop shrinking once they're at or under this page count. Default 1. */
  maxPages?: number;
  /** Safety cap on compile round-trips. Default 12. */
  maxIterations?: number;
  /**
   * The job description, when tailoring. Trimming then drops the bullet in the
   * chosen entry that shows the fewest of the job's keywords, instead of the
   * last one, so the page keeps the evidence the job asks for.
   */
  jd?: string;
  /** When true (and template has density steps), compile tighter densities concurrently after a first-page overflow. */
  parallelProbe?: boolean;
  /** Optional abort signal to cancel pending compile steps when superseded. */
  signal?: AbortSignal;
  /**
   * When true, after all excess bullets are trimmed, drop the weakest trailing
   * project / oldest experience / summary so a tailored PDF still fits one page
   * instead of failing with 422. Defaults to true when `jd` is non-empty.
   */
  allowEntryTrim?: boolean;
}

export interface FitResumeResult {
  latex: string;
  pdfBytes: Uint8Array;
  pages: number;
  /** How many bullets were dropped to make the resume fit. */
  bulletsDropped: number;
  /** True if maxPages was reached; false if we ran out of content/iterations first. */
  fits: boolean;
  /** The bullets actually on the page, per entry id. */
  keptBullets: { experience: Record<string, string[]>; projects: Record<string, string[]> };
}

/**
 * Renders + compiles a resume, and if it overflows the page limit, repeatedly
 * drops the least-important trailing bullet (from whichever visible
 * experience/project entry currently has the most bullets, preferring the
 * lower-priority entry on ties) and recompiles until it fits or we run out
 * of content to cut.
 *
 * Bullet wording is preserved in full. Only complete trailing bullets may be
 * omitted when the compiled document exceeds the page limit.
 */
export async function fitResumeToPageLimit(
  params: FitResumeParams,
): Promise<FitResumeResult> {
  const {
    profile,
    experienceIds = [],
    projectIds = [],
    subsetEnabled = false,
    manualOrder = false,
    template = "jake",
    title,
    experienceBulletsById = {},
    projectBulletsById = {},
    highlightMetrics = false,
    compile,
    maxPages = 1,
    maxIterations = 24,
    jd = "",
    parallelProbe = false,
    signal,
    allowEntryTrim = Boolean(params.jd?.trim()),
  } = params;

  const rawExp = resumeFilteredExperience(
    profile,
    subsetEnabled,
    experienceIds,
    manualOrder,
  );
  const rawProj = resumeFilteredProjects(
    profile,
    subsetEnabled,
    projectIds,
    manualOrder,
  );
  const exp = manualOrder ? rawExp : [...rawExp].sort(
    (a, b) => experienceSortKey(b) - experienceSortKey(a),
  );
  const proj = manualOrder ? rawProj : [...rawProj].sort(
    (a, b) => projectSortKey(b) - projectSortKey(a),
  );

  // Working copies we can pop bullets off of without touching caller state.
  const workingExp: Record<string, string[]> = {};
  for (const e of exp) {
    workingExp[e.id] = [...(experienceBulletsById[e.id] ?? e.bullets)];
  }
  const workingProj: Record<string, string[]> = {};
  for (const p of proj) {
    workingProj[p.id] = [...(projectBulletsById[p.id] ?? p.bullets)];
  }
  const initialExp = Object.fromEntries(Object.entries(workingExp).map(([id, b]) => [id, [...b]]));
  const initialProj = Object.fromEntries(Object.entries(workingProj).map(([id, b]) => [id, [...b]]));

  // Lower priority = later in the recency-sorted list = trimmed first on ties.
  const priority: Array<{ kind: "exp" | "proj"; id: string; rank: number }> = [
    ...exp.map((e, i) => ({ kind: "exp" as const, id: e.id, rank: i })),
    ...proj.map((p, i) => ({ kind: "proj" as const, id: p.id, rank: i })),
  ];
  const activeExpIds = exp.map((e) => e.id);
  const activeProjIds = proj.map((p) => p.id);

  // Job keywords as match patterns; empty when not tailoring.
  const jdPatterns = jd.trim()
    ? extractJdKeywordsDeterministic(jd).flatMap((label) => {
        const concept = findConcept(label);
        return concept ? [concept.patterns.map((re) => new RegExp(re.source, re.flags.replace("g", "")))] : [];
      })
    : [];
  const staticText = [
    ...profileSkillsFlat(profile),
    ...proj.flatMap((p) => p.tech),
    ...exp.map((e) => e.title),
    ...profile.education.flatMap((e) => [e.degree ?? "", ...e.details]),
  ].join("\n");
  const shows = (text: string, patterns: RegExp[]) => patterns.some((re) => re.test(text));

  /** Least useful bullet of an entry: covers no keyword found elsewhere, then fewest keywords, then latest. */
  function weakestIndex(bullets: string[], others: string): number {
    if (!jdPatterns.length) return bullets.length - 1;
    let best = bullets.length - 1;
    let bestScore = Number.POSITIVE_INFINITY;
    bullets.forEach((bullet, i) => {
      const hits = jdPatterns.filter((patterns) => shows(bullet, patterns));
      const rest = [others, ...bullets.filter((_, j) => j !== i)].join("\n");
      const unique = hits.filter((patterns) => !shows(rest, patterns)).length;
      const score = unique * 10 + hits.length;
      if (score <= bestScore) { bestScore = score; best = i; }
    });
    return best;
  }

  function dropOneBullet(): boolean {
    let target: (typeof priority)[number] | null = null;
    let targetCount = 0;
    for (const cand of priority) {
      const bucket = cand.kind === "exp" ? workingExp : workingProj;
      const count = bucket[cand.id]?.length ?? 0;
      if (count === 0) continue;
      if (
        count > targetCount ||
        (count === targetCount && target && cand.rank > target.rank)
      ) {
        target = cand;
        targetCount = count;
      }
    }
    if (!target) return false;
    const bucket = target.kind === "exp" ? workingExp : workingProj;
    const bullets = bucket[target.id]!;
    const others = [
      staticText,
      ...Object.entries(workingExp).filter(([id]) => id !== target.id).flatMap(([, b]) => b),
      ...Object.entries(workingProj).filter(([id]) => id !== target.id).flatMap(([, b]) => b),
    ].join("\n");
    bullets.splice(weakestIndex(bullets, others), 1);
    return true;
  }

  const cloneBulletsRecord = (src: Record<string, string[]>) =>
    Object.fromEntries(Object.entries(src).map(([k, v]) => [k, [...v]]));

  function createAbortError(): Error {
    const err = new Error("PDF fitting aborted.");
    err.name = "AbortError";
    return err;
  }

  function buildVariant(
    expMap: Record<string, string[]>,
    projMap: Record<string, string[]>,
    densityLevel: number,
    options?: {
      expIds?: string[];
      projIds?: string[];
      subset?: boolean;
      stripSummary?: boolean;
    },
  ) {
    const stripSummary = options?.stripSummary ?? false;
    return renderResumeTex(template, {
      profile: stripSummary ? { ...profile, summary: "", achievements: "" } : profile,
      experienceIds: options?.expIds ?? experienceIds,
      projectIds: options?.projIds ?? projectIds,
      subsetEnabled: options?.subset ?? subsetEnabled,
      manualOrder,
      title,
      experienceBulletsById: expMap,
      projectBulletsById: projMap,
      highlightMetrics,
      density: densityLevel,
    });
  }

  let compiles = 0;
  async function measureVariant(latex: string) {
    if (signal?.aborted) throw createAbortError();
    compiles++;
    const pdfBytes = await compile(latex);
    if (signal?.aborted) throw createAbortError();
    return { latex, pdfBytes, pages: await countPdfPages(pdfBytes) };
  }

  function fallbackResult(best: { latex: string; pdfBytes: Uint8Array; pages: number }): FitResumeResult {
    return {
      latex: best.latex,
      pdfBytes: best.pdfBytes,
      pages: best.pages,
      bulletsDropped: 0,
      fits: false,
      keptBullets: { experience: initialExp, projects: initialProj },
    };
  }

  // Before cutting bullets, try slightly smaller bullet text (Jake only): a
  // page that's a few lines over keeps every bullet.
  const maxDensity = template === "jake" ? JAKE_ITEM_FONTS.length - 1 : 0;

  const first = await measureVariant(buildVariant(workingExp, workingProj, 0));
  if (first.pages <= maxPages) {
    return {
      latex: first.latex,
      pdfBytes: first.pdfBytes,
      pages: first.pages,
      bulletsDropped: 0,
      fits: true,
      keptBullets: { experience: cloneBulletsRecord(workingExp), projects: cloneBulletsRecord(workingProj) },
    };
  }
  let bestFull = first;
  if (compiles >= maxIterations) return fallbackResult(bestFull);

  if (maxDensity > 0) {
    if (parallelProbe) {
      if (signal?.aborted) throw createAbortError();
      const levels = Array.from({ length: maxDensity }, (_, i) => i + 1);
      compiles += 1;
      const probes = await Promise.all(levels.map(async (d) => {
        const tex = buildVariant(workingExp, workingProj, d);
        const bytes = await compile(tex);
        return { d, latex: tex, pdfBytes: bytes, pages: await countPdfPages(bytes) };
      }));
      if (signal?.aborted) throw createAbortError();
      const winner = probes.find((p) => p.pages <= maxPages);
      if (winner) {
        return {
          latex: winner.latex,
          pdfBytes: winner.pdfBytes,
          pages: winner.pages,
          bulletsDropped: 0,
          fits: true,
          keptBullets: { experience: cloneBulletsRecord(workingExp), projects: cloneBulletsRecord(workingProj) },
        };
      }
      bestFull = probes[probes.length - 1]!;
    } else {
      // Probe the tightest spacing first: if it still overflows, skip intermediate densities.
      const dense = await measureVariant(buildVariant(workingExp, workingProj, maxDensity));
      if (dense.pages <= maxPages) {
        let winner = dense;
        let lo = 1;
        let hi = maxDensity - 1;
        while (lo <= hi && compiles < maxIterations) {
          const mid = Math.floor((lo + hi) / 2);
          const probe = await measureVariant(buildVariant(workingExp, workingProj, mid));
          if (probe.pages <= maxPages) {
            winner = probe;
            hi = mid - 1;
          } else {
            lo = mid + 1;
          }
        }
        return {
          latex: winner.latex,
          pdfBytes: winner.pdfBytes,
          pages: winner.pages,
          bulletsDropped: 0,
          fits: true,
          keptBullets: { experience: cloneBulletsRecord(workingExp), projects: cloneBulletsRecord(workingProj) },
        };
      }
      bestFull = dense;
    }
  }

  if (compiles >= maxIterations) return fallbackResult(bestFull);

  // Precompute the deterministic bullet-drop sequence in memory so we can
  // binary-search the minimum dropped count in O(log N) Tectonic runs.
  const snapshots: Array<{ exp: Record<string, string[]>; proj: Record<string, string[]> }> = [];
  while (dropOneBullet()) {
    snapshots.push({ exp: cloneBulletsRecord(workingExp), proj: cloneBulletsRecord(workingProj) });
  }

  async function findMinimumDroppedBullets(
    initialWinner: { k: number; latex: string; pdfBytes: Uint8Array; pages: number },
  ): Promise<FitResumeResult> {
    let winner = initialWinner;
    let lo = 1;
    let hi = snapshots.length - 1;
    while (lo <= hi && compiles < maxIterations) {
      const mid = Math.floor((lo + hi) / 2);
      const snap = snapshots[mid - 1]!;
      const probe = await measureVariant(buildVariant(snap.exp, snap.proj, maxDensity));
      if (probe.pages <= maxPages) {
        winner = { k: mid, ...probe };
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    const chosen = snapshots[winner.k - 1]!;
    return {
      latex: winner.latex,
      pdfBytes: winner.pdfBytes,
      pages: winner.pages,
      bulletsDropped: winner.k,
      fits: true,
      keptBullets: { experience: chosen.exp, projects: chosen.proj },
    };
  }

  if (!allowEntryTrim) {
    if (snapshots.length === 0) return fallbackResult(bestFull);
    const lastSnap = snapshots[snapshots.length - 1]!;
    const probeZero = await measureVariant(buildVariant(lastSnap.exp, lastSnap.proj, maxDensity));
    if (probeZero.pages > maxPages) return fallbackResult(bestFull);
    return findMinimumDroppedBullets({ k: snapshots.length, ...probeZero });
  }

  // Tailored resumes may also drop summary/trailing entries: verify the leanest
  // skeleton fits before running bullet or entry trimming.
  const floorTex = renderResumeTex(template, {
    profile: { ...profile, summary: "", achievements: "" },
    experienceIds: activeExpIds.slice(0, 1),
    projectIds: [],
    subsetEnabled: true,
    manualOrder,
    title,
    experienceBulletsById: Object.fromEntries(activeExpIds.slice(0, 1).map((id) => [id, []])),
    projectBulletsById: {},
    highlightMetrics,
    density: maxDensity,
  });
  const floorRes = await measureVariant(floorTex);
  if (floorRes.pages > maxPages) return fallbackResult(bestFull);

  if (snapshots.length > 0 && compiles < maxIterations) {
    const lastSnap = snapshots[snapshots.length - 1]!;
    const probeZero = await measureVariant(buildVariant(lastSnap.exp, lastSnap.proj, maxDensity));
    if (probeZero.pages <= maxPages) {
      return findMinimumDroppedBullets({ k: snapshots.length, ...probeZero });
    }
  }

  let trimSummary = false;
  let forceSubset = subsetEnabled;
  const expIds = [...activeExpIds];
  const projIds = [...activeProjIds];
  while (compiles < maxIterations) {
    if (!trimSummary && (profile.summary?.trim() || profile.achievements?.trim())) {
      trimSummary = true;
    } else if (projIds.length > 0) {
      const dropped = projIds.pop()!;
      delete workingProj[dropped];
      forceSubset = true;
    } else if (expIds.length > 1) {
      const dropped = expIds.pop()!;
      delete workingExp[dropped];
      forceSubset = true;
    } else {
      break;
    }
    const probe = await measureVariant(buildVariant(workingExp, workingProj, maxDensity, {
      expIds: forceSubset ? expIds : experienceIds,
      projIds: forceSubset ? projIds : projectIds,
      subset: forceSubset,
      stripSummary: trimSummary,
    }));
    if (probe.pages <= maxPages) {
      return {
        latex: probe.latex,
        pdfBytes: probe.pdfBytes,
        pages: probe.pages,
        bulletsDropped: snapshots.length,
        fits: true,
        keptBullets: { experience: cloneBulletsRecord(workingExp), projects: cloneBulletsRecord(workingProj) },
      };
    }
  }

  return fallbackResult(bestFull);
}
