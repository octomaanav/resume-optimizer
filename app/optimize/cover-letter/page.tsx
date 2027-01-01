"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { buildAiHeaders } from "../../lib/ai-client";
import { createCoverLetterDraft } from "../../lib/document-schemas";
import {
  useHydratedCoverLetters,
  useHydratedProfile,
  useHydratedSettings,
  useWorkspaceOptimizations,
} from "../../lib/use-hydrated-storage";
import { AiMagicIcon } from "../../components/ai-magic-icon";
import { OptimizationModal } from "../../components/optimization-modal";
import { AiErrorMessage } from "@/app/components/ai-error-message";
import { JdKeywordMatchCard } from "../../components/jd-keyword-match-card";

/** A job description handed over by the extension, kept until a letter is picked. */
const PENDING_JD_KEY = "tailr:pending-cover-letter-jd";

type RemovedClaim = { sentence: string; unsupported: string[] };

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

export default function OptimizeCoverLetterPage() {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted">Loading…</p>
      }
    >
      <OptimizeCoverLetterInner />
    </Suspense>
  );
}

function OptimizeCoverLetterInner() {
  const router = useRouter();
  const sp = useSearchParams();
  const baseId = sp.get("baseId") ?? "";

  const [profile] = useHydratedProfile();
  const [settings] = useHydratedSettings();
  const [letters, , ready, persistCoverLetters] = useHydratedCoverLetters();
  const { coverLetterOptimizations, patchCoverLetterOptimizations } =
    useWorkspaceOptimizations();
  const baseDoc = useMemo(
    () => letters.find((d) => d.id === baseId) ?? null,
    [letters, baseId]
  );

  const [jd, setJd] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outputMarkdown, setOutputMarkdown] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [removedClaims, setRemovedClaims] = useState<RemovedClaim[]>([]);
  const [copied, setCopied] = useState(false);

  // The extension opens this page with the job in the URL fragment (never sent
  // to the server). Keep it for this tab so it survives picking or creating a
  // base letter, and take it out of the address bar.
  useEffect(() => {
    const fromHash = new URLSearchParams(window.location.hash.slice(1)).get("jd");
    if (fromHash) {
      sessionStorage.setItem(PENDING_JD_KEY, fromHash);
      history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }, []);
  const [optModal, setOptModal] = useState<{
    before: string;
    after: string;
  } | null>(null);

  // Hydrate once per baseId (keyed by createdAt, stable across a session) —
  // not on every reference change of coverLetterOptimizations, which happens
  // on unrelated workspace refreshes and would otherwise clobber in-progress
  // hand-edits to the tailored letter.
  const lastHydrateKey = useRef<string>("");
  useEffect(() => {
    if (!ready || !baseId) return;
    const opt = coverLetterOptimizations[baseId];
    if (!opt) return;
    const key = `${baseId}:${opt.createdAt}`;
    if (lastHydrateKey.current === key) return;
    lastHydrateKey.current = key;

    setJd(opt.jd);
    setOutputMarkdown(opt.outputMarkdown ?? "");
    setCompanyName(opt.companyName ?? "");
  }, [ready, baseId, coverLetterOptimizations]);

  // A job from the extension replaces whatever job was last used here.
  const pendingChecked = useRef(false);
  useEffect(() => {
    if (!ready || !baseDoc || pendingChecked.current) return;
    pendingChecked.current = true;
    const pending = sessionStorage.getItem(PENDING_JD_KEY);
    if (!pending) return;
    sessionStorage.removeItem(PENDING_JD_KEY);
    // Read once from sessionStorage, which React can't subscribe to.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setJd(pending);
  }, [ready, baseDoc]);

  async function startWithoutBase() {
    const draft = createCoverLetterDraft("Cover letter");
    await persistCoverLetters([draft, ...letters]);
    router.push(`/optimize/cover-letter?baseId=${encodeURIComponent(draft.id)}`);
  }

  async function onOptimize() {
    setError(null);
    if (!baseDoc) {
      setError("Base cover letter not found.");
      return;
    }
    if (!profile.name.trim()) {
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
          kind: "coverLetter",
          profile,
          jd,
          skillsMd: settings.skillsMd ?? "",
          aiPrompts: settings.aiPrompts ?? {},
          coverLetterTemplate: baseDoc.templateMarkdown ?? "",
        }),
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Request failed (${res.status})`);
      }

      const data = (await res.json()) as {
        companyName?: string;
        outputMarkdown: string;
        removedClaims?: RemovedClaim[];
      };
      setRemovedClaims(data.removedClaims ?? []);

      const prevOutput = outputMarkdown;
      const newOutput = data.outputMarkdown ?? "";
      setCompanyName(data.companyName ?? "");

      setOptModal({
        before: prevOutput || baseDoc.templateMarkdown || "(no previous output)",
        after: newOutput,
      });
      setOutputMarkdown(newOutput);

      const map = {
        ...coverLetterOptimizations,
        [baseId]: {
          baseCoverLetterId: baseId,
          jd,
          createdAt: Date.now(),
          companyName: data.companyName ?? "",
          outputMarkdown: newOutput,
        },
      };
      await patchCoverLetterOptimizations(map);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  if (!ready) {
    return (
      <p className="text-sm text-muted">Loading…</p>
    );
  }

  if (!baseDoc) {
    if (!baseId) {
      const sorted = [...letters].sort((a, b) => b.updatedAt - a.updatedAt);
      return (
        <div className="mx-auto flex max-w-lg flex-col gap-8">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
              <AiMagicIcon size="lg" className="drop-shadow-sm" />
              Tailor a cover letter
            </h1>
            <p className="mt-2 text-sm text-muted">
              Pick a base cover letter to optimize for a job description.
            </p>
          </div>
          {sorted.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted">
              <p>No cover letters yet.</p>
              <button
                type="button"
                onClick={() => void startWithoutBase()}
                className="mt-4 inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-sm font-medium text-on-accent shadow-sm hover:bg-accent-dark"
              >
                <AiMagicIcon size="sm" className="brightness-125 dark:brightness-100" />
                Write one from your profile
              </button>
              <p className="mt-3 text-xs">
                Or{" "}
                <Link href="/cover-letters/new" className="font-medium text-accent underline underline-offset-2">
                  create a base letter
                </Link>{" "}
                in your own words first.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {sorted.map((doc) => (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() =>
                    router.push(
                      `/optimize/cover-letter?baseId=${encodeURIComponent(doc.id)}`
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
        Pick a base cover letter from{" "}
        <Link href="/documents" className="underline">
          Documents
        </Link>
        .
      </div>
    );
  }

  const savedOpt = coverLetterOptimizations[baseId];
  const hasSavedOpt = Boolean(
    savedOpt && (savedOpt.jd.trim() || savedOpt.outputMarkdown.trim() || savedOpt.companyName.trim()),
  );
  const canStartOver = Boolean(hasSavedOpt || jd.trim() || outputMarkdown.trim() || companyName.trim());

  async function resetOptimization() {
    const now = Date.now();
    const clearedOpt = {
      baseCoverLetterId: baseId,
      jd: "",
      createdAt: now,
      companyName: "",
      outputMarkdown: "",
    };
    lastHydrateKey.current = `${baseId}:${now}`;
    setJd("");
    setOutputMarkdown("");
    setCompanyName("");
    setRemovedClaims([]);
    setOptModal(null);
    setError(null);
    await patchCoverLetterOptimizations({
      ...coverLetterOptimizations,
      [baseId]: clearedOpt,
    });
  }

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-5">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="flex min-w-0 items-center gap-2 text-xl font-semibold tracking-tight">
              <AiMagicIcon size="md" className="shrink-0 drop-shadow-sm" />
              <span className="truncate">{baseDoc.title}</span>
            </h1>
            {companyName ? (
              <span className="rounded-full border border-border bg-surface-sunken px-2.5 py-0.5 text-xs text-muted">
                Detected company:{" "}
                <span className="font-medium text-foreground">{companyName}</span>
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-xs text-muted">
            Tailor a cover letter from your profile without altering your base template.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {canStartOver ? (
            <button
              type="button"
              onClick={() => void resetOptimization()}
              disabled={busy}
              className="rounded-md border border-border bg-surface px-3 py-2 text-xs font-medium text-muted hover:bg-surface-sunken hover:text-foreground disabled:opacity-50"
            >
              Start over
            </button>
          ) : null}
          <Link
            href="/documents"
            className="rounded-md border border-border bg-surface px-3 py-2 text-xs font-medium text-muted hover:bg-surface-sunken hover:text-foreground"
          >
            Documents
          </Link>
          <button
            type="button"
            onClick={onOptimize}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-sm font-medium text-on-accent shadow-sm transition-colors hover:bg-accent-dark disabled:opacity-60"
          >
            <AiMagicIcon size="sm" className={`brightness-125 dark:brightness-100 ${busy ? "animate-pulse" : ""}`} />
            {busy ? "Tailoring…" : outputMarkdown ? "Re-tailor" : "Optimize"}
          </button>
        </div>
      </header>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-100">
          {<AiErrorMessage message={error} />}
        </div>
      ) : null}

      {removedClaims.length ? (
        <div
          role="status"
          className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-100"
        >
          <p className="font-medium">
            Removed {removedClaims.length === 1 ? "1 unsupported claim" : `${removedClaims.length} unsupported claims`} (
            {[...new Set(removedClaims.flatMap((c) => c.unsupported))].join(", ")}).
          </p>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-4 opacity-80">
            {removedClaims.map((c) => (
              <li key={c.sentence}>{c.sentence}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-12 lg:items-start">
        <section className="flex flex-col gap-4 lg:col-span-5">
          <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4">
            <div className="flex items-center justify-between">
              <label htmlFor="cover-jd" className="text-xs font-semibold text-foreground">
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
              id="cover-jd"
              value={jd}
              onChange={(e) => setJd(e.target.value)}
              rows={10}
              className="w-full resize-y rounded-md border border-border bg-surface-sunken px-3 py-2 text-xs leading-relaxed text-foreground outline-none focus:border-accent"
              placeholder="Paste the JD here…"
            />
          </div>

          <JdKeywordMatchCard jd={jd} profile={profile} />
        </section>

        <section className="flex flex-col overflow-hidden rounded-lg border border-border bg-surface lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
            <div>
              <h2 className="text-xs font-semibold text-foreground">
                Tailored letter
              </h2>
              <p className="text-[11px] text-muted">
                Markdown — edit freely before copying or downloading.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!outputMarkdown}
                onClick={async () => {
                  await navigator.clipboard.writeText(outputMarkdown);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                className="rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-surface-sunken disabled:opacity-40"
              >
                {copied ? "Copied" : "Copy"}
              </button>
              <button
                type="button"
                disabled={!outputMarkdown}
                onClick={() =>
                  downloadText(
                    `${(baseDoc.title || "cover-letter").replaceAll("/", "-")}-tailored.md`,
                    outputMarkdown
                  )
                }
                className="rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-surface-sunken disabled:opacity-40"
              >
                Download .md
              </button>
            </div>
          </div>

          <textarea
            value={outputMarkdown}
            onChange={(e) => setOutputMarkdown(e.target.value)}
            rows={20}
            className="min-h-[420px] w-full flex-1 resize-y bg-surface px-4 py-3.5 font-mono text-xs leading-relaxed text-foreground outline-none focus:bg-surface-sunken/30"
            placeholder="Run Optimize to generate text here…"
          />
        </section>
      </div>

      {optModal ? (
        <OptimizationModal
          open
          title="Cover letter optimization"
          before={optModal.before}
          after={optModal.after}
          onAccept={() => setOptModal(null)}
          onRevert={() => {
            setOutputMarkdown(optModal.before);
            setOptModal(null);
          }}
          onReoptimize={() => {
            setOptModal(null);
            void onOptimize();
          }}
          onClose={() => setOptModal(null)}
          busy={busy}
        />
      ) : null}
    </div>
  );
}
