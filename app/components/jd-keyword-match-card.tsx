"use client";

import { useDeferredValue, useMemo } from "react";
import { matchJdKeywords } from "../lib/jd-keyword-extract";
import type { Profile } from "../lib/profile-model";

function verdictLabel(score: number | null): string {
  if (score === null) return "";
  if (score >= 70) return "Strong match";
  if (score >= 40) return "Partial match";
  return "Low match";
}

function badgeClass(score: number | null): string {
  if (score === null) return "border-border bg-surface-sunken text-muted";
  if (score >= 70) {
    return "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-200";
  }
  if (score >= 40) {
    return "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200";
  }
  return "border-border bg-surface-sunken text-foreground";
}

function ChipList({
  heading,
  terms,
  tone,
}: {
  heading: string;
  terms: string[];
  tone: "matched" | "profile" | "missing";
}) {
  if (terms.length === 0) return null;
  const chipStyle =
    tone === "matched"
      ? "border-emerald-300/80 bg-emerald-50/70 text-emerald-900 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-200"
      : tone === "profile"
        ? "border-border bg-surface-sunken text-foreground"
        : "border-amber-300/80 bg-amber-50/70 text-amber-950 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200";

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] font-medium text-muted">
        <span>{heading}</span>
        <span className="tabular-nums">{terms.length}</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {terms.map((term) => (
          <span
            key={term}
            className={`inline-flex max-w-full items-center break-words rounded-md border px-2 py-0.5 text-[11px] font-medium ${chipStyle}`}
          >
            {term}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Live keyword breakdown comparing the pasted JD against the user's profile and tailored draft. */
export function JdKeywordMatchCard({
  jd,
  profile,
  tailoredProfile,
  beforeTailoringProfile,
  tailoredLabel = "Tailored résumé",
}: {
  jd: string;
  profile: Profile;
  tailoredProfile?: Profile | null;
  beforeTailoringProfile?: Profile | null;
  tailoredLabel?: string;
}) {
  const deferredJd = useDeferredValue(jd);

  const analysis = useMemo(() => {
    const trimmed = deferredJd.trim();
    if (!trimmed) return null;
    const capped = trimmed.slice(0, 25_000);
    const full = matchJdKeywords(capped, profile);
    const tailored = tailoredProfile ? matchJdKeywords(capped, tailoredProfile) : null;
    const baseline = beforeTailoringProfile ? matchJdKeywords(capped, beforeTailoringProfile) : null;
    return { full, tailored, baseline };
  }, [deferredJd, profile, tailoredProfile, beforeTailoringProfile]);

  if (!analysis) return null;

  const { full, tailored, baseline } = analysis;
  if (full.keywords.length === 0) {
    return (
      <div className="rounded-lg border border-border bg-surface px-3.5 py-2.5 text-xs text-muted">
        <span className="font-medium text-foreground">Keyword match:</span>{" "}
        No curated skill or role keywords found yet — include the requirements or qualifications section to score your match.
      </div>
    );
  }

  const shown = tailored ?? full;
  const score = shown.score ?? 0;
  const matchedOnTailored = new Set(shown.matched);
  const inProfileNotSelected = tailored
    ? full.matched.filter((term) => !matchedOnTailored.has(term))
    : [];
  const delta =
    tailored && baseline && baseline.score !== null && tailored.score !== null
      ? tailored.score - baseline.score
      : null;

  const barClass =
    score >= 70
      ? "bg-emerald-500"
      : score >= 40
        ? "bg-amber-500"
        : "bg-accent";

  return (
    <div
      aria-live="polite"
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold tabular-nums ${badgeClass(shown.score)}`}
            >
              {`${score}% · ${verdictLabel(shown.score)}`}
            </span>
            {delta !== null && delta !== 0 ? (
              <span
                className={`rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums ${
                  delta > 0
                    ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-200"
                    : "border-border bg-surface-sunken text-muted"
                }`}
              >
                {delta > 0 ? `+${delta}%` : `${delta}%`} vs untailored
              </span>
            ) : null}
          </div>
          <span className="text-[11px] text-muted tabular-nums">
            {shown.matched.length} of {full.keywords.length} keywords
            {tailored && full.score !== null && full.score !== shown.score
              ? ` · Profile ${full.score}%`
              : ""}
          </span>
        </div>

        <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-sunken">
          <div
            className={`h-full rounded-full transition-all duration-300 ${barClass}`}
            style={{ width: `${Math.max(4, Math.min(100, score))}%` }}
          />
        </div>

        <div className="text-[11px] font-medium text-muted">
          {tailored ? tailoredLabel : "Profile match"}
        </div>
      </div>

      <div className="grid gap-3 border-t border-border pt-3">
        <ChipList
          heading={tailored ? "Matched on tailored résumé" : "Matched in your profile"}
          terms={shown.matched}
          tone="matched"
        />
        <ChipList
          heading="In profile, not in this selection"
          terms={inProfileNotSelected}
          tone="profile"
        />
        <ChipList
          heading="Missing from your profile"
          terms={full.missing}
          tone="missing"
        />
      </div>
    </div>
  );
}
