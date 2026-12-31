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
  let trimSummary = false;
  let trimmedEntries = false;
  let forceSubset = subsetEnabled;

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

  // Before cutting bullets, try slightly smaller bullet text (Jake only): a
  // page that's a few lines over keeps every bullet.
  const maxDensity = template === "jake" ? JAKE_ITEM_FONTS.length - 1 : 0;
  let density = 0;

  let bulletsDropped = 0;
  let lastLatex = "";
  let lastBytes: Uint8Array = new Uint8Array();
  let lastPages = Number.POSITIVE_INFINITY;
  // Tightest compilation with zero dropped bullets, used as the multi-page
  // fallback if one page still overflows after trimming.
  let bestFull: { latex: string; pdfBytes: Uint8Array; pages: number } | null = null;

  for (let attempt = 0; attempt < maxIterations; attempt++) {
    const activeProfile = trimSummary ? { ...profile, summary: "", achievements: "" } : profile;
    const renderAt = (d: number) => renderResumeTex(template, {
      profile: activeProfile,
      experienceIds: forceSubset ? activeExpIds : experienceIds,
      projectIds: forceSubset ? activeProjIds : projectIds,
      subsetEnabled: forceSubset,
      manualOrder,
      title,
      experienceBulletsById: workingExp,
      projectBulletsById: workingProj,
      highlightMetrics,
      density: d,
    });
    const latex = renderAt(density);

    const pdfBytes = await compile(latex);
    const pages = await countPdfPages(pdfBytes);

    lastLatex = latex;
    lastBytes = pdfBytes;
    lastPages = pages;
    if (bulletsDropped === 0 && !trimmedEntries && !trimSummary) {
      bestFull = { latex, pdfBytes, pages };
    }

    if (pages <= maxPages) {
      return { latex, pdfBytes, pages, bulletsDropped, fits: true, keptBullets: { experience: workingExp, projects: workingProj } };
    }

    if (attempt === maxIterations - 1) break;
    if (density === 0 && maxDensity > 0 && parallelProbe) {
      const levels = Array.from({ length: maxDensity }, (_, i) => i + 1);
      const probes = await Promise.all(levels.map(async (d) => {
        const tex = renderAt(d);
        const bytes = await compile(tex);
        return { d, tex, bytes, pages: await countPdfPages(bytes) };
      }));
      const winner = probes.find((p) => p.pages <= maxPages);
      if (winner) {
        return { latex: winner.tex, pdfBytes: winner.bytes, pages: winner.pages, bulletsDropped, fits: true, keptBullets: { experience: workingExp, projects: workingProj } };
      }
      const densest = probes[probes.length - 1];
      density = maxDensity;
      lastLatex = densest.tex;
      lastBytes = densest.bytes;
      lastPages = densest.pages;
      if (bulletsDropped === 0 && !trimmedEntries && !trimSummary) {
        bestFull = { latex: densest.tex, pdfBytes: densest.bytes, pages: densest.pages };
      }
    } else if (density < maxDensity) {
      density++;
      continue;
    }
    if (bulletsDropped === 0 && !trimmedEntries && !trimSummary && bestFull) {
      // Probe the leanest possible layout once; if even that still overflows,
      // skip per-bullet recompiles and keep the full multi-page resume intact.
      const probeTex = allowEntryTrim
        ? renderResumeTex(template, {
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
          })
        : renderResumeTex(template, {
            profile,
            experienceIds,
            projectIds,
            subsetEnabled,
            manualOrder,
            title,
            experienceBulletsById: Object.fromEntries(Object.keys(workingExp).map((id) => [id, []])),
            projectBulletsById: Object.fromEntries(Object.keys(workingProj).map((id) => [id, []])),
            highlightMetrics,
            density: maxDensity,
          });
      if ((await countPdfPages(await compile(probeTex))) > maxPages) {
        break;
      }
    }
    if (!dropOneBullet()) {
      if (allowEntryTrim) {
        if (!trimSummary && (activeProfile.summary?.trim() || activeProfile.achievements?.trim())) {
          trimSummary = true;
          continue;
        }
        if (activeProjIds.length > 0) {
          const dropped = activeProjIds.pop()!;
          delete workingProj[dropped];
          forceSubset = true;
          trimmedEntries = true;
          continue;
        }
        if (activeExpIds.length > 1) {
          const dropped = activeExpIds.pop()!;
          delete workingExp[dropped];
          forceSubset = true;
          trimmedEntries = true;
          continue;
        }
      }
      // Nothing left to trim — return the best (smallest) attempt we have.
      break;
    }
    bulletsDropped++;
    // When 2+ full pages over, dropping 2 bullets per step halves round-trips
    // while keeping single-bullet precision once down to the final page overflow.
    if (pages >= maxPages + 2 && dropOneBullet()) {
      bulletsDropped++;
    }
  }

  if (bestFull && lastPages > maxPages) {
    return {
      latex: bestFull.latex,
      pdfBytes: bestFull.pdfBytes,
      pages: bestFull.pages,
      bulletsDropped: 0,
      fits: false,
      keptBullets: { experience: initialExp, projects: initialProj },
    };
  }

  return {
    latex: lastLatex,
    pdfBytes: lastBytes,
    pages: lastPages,
    bulletsDropped,
    fits: lastPages <= maxPages,
    keptBullets: { experience: workingExp, projects: workingProj },
  };
}
