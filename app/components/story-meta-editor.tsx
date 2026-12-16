"use client";

import { useState } from "react";
import { ChevronDown, Sparkles } from "lucide-react";

import {
  emptyStoryMeta,
  type StoryMeta,
} from "../lib/profile-model";

/** Origin choices, mirroring StoryMetaSchema. */
const ORIGINS: Array<{ value: StoryMeta["origin"]; label: string; hint: string }> = [
  { value: "self-initiated", label: "I started it", hint: "Nobody asked — you saw the problem" },
  { value: "team-formed", label: "We started it", hint: "A group decided to build it" },
  { value: "assigned", label: "Assigned", hint: "Given to you as a task or ticket" },
  { value: "unspecified", label: "Not set", hint: "" },
];

/** Suggested tags. Free text is still accepted — these are shortcuts. */
const THEME_SUGGESTIONS = [
  "ownership", "initiative", "ambiguity", "teamwork", "conflict",
  "leadership", "mentorship", "teaching", "failure", "recovery",
  "architecture", "scale", "performance", "debugging", "craft",
  "impact", "adoption", "learning", "humility", "persistence",
];

const FIELDS: Array<{
  key: "problem" | "tradeoff" | "hardest" | "lesson";
  label: string;
  placeholder: string;
}> = [
  {
    key: "problem",
    label: "The real problem",
    placeholder: "What was actually broken or missing, in plain language — not the solution.",
  },
  {
    key: "tradeoff",
    label: "Key decision or tradeoff",
    placeholder: "What you chose, what you deliberately did NOT build, and why.",
  },
  {
    key: "hardest",
    label: "What was genuinely hard",
    placeholder: "The part that could have sunk it. Not 'time management'.",
  },
  {
    key: "lesson",
    label: "Honest lesson",
    placeholder: "Something specific and slightly uncomfortable. Not 'I learned teamwork'.",
  },
];

/**
 * Editor for the narrative metadata behind one experience or project.
 *
 * These fields exist because résumé bullets are compressed for a one-page
 * document: they keep the outcome and drop the reasoning. Essay answers need
 * the reasoning, and without somewhere to put it the generator can only
 * paraphrase the bullet.
 */
export function StoryMetaEditor({
  value,
  onChange,
}: {
  value: StoryMeta | undefined;
  onChange: (next: StoryMeta) => void;
}) {
  const story = value ?? emptyStoryMeta();
  const filled =
    [story.problem, story.tradeoff, story.hardest, story.lesson].filter((v) =>
      v.trim(),
    ).length +
    (story.origin !== "unspecified" ? 1 : 0) +
    (story.themes.length ? 1 : 0);

  const [open, setOpen] = useState(filled > 0);

  const patch = (p: Partial<StoryMeta>) => onChange({ ...story, ...p });

  const toggleTheme = (t: string) => {
    const has = story.themes.includes(t);
    patch({
      themes: has ? story.themes.filter((x) => x !== t) : [...story.themes, t],
    });
  };

  return (
    <div className="rounded-lg border border-border bg-surface-sunken">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
      >
        <Sparkles size={13} className="shrink-0 text-accent" />
        <span className="text-xs font-medium">Story details</span>
        <span className="text-[11px] text-faint">
          {filled > 0 ? `${filled}/6 set` : "used for essay answers"}
        </span>
        <ChevronDown
          size={14}
          className={`ml-auto shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div className="flex flex-col gap-3 border-t border-border p-3">
          <p className="text-[11px] leading-relaxed text-muted">
            Bullets say what happened. These say <em>why it mattered</em> — the
            generator uses them to pick the right story and write something that
            isn&apos;t a résumé paraphrase.
          </p>

          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-muted">Who started it</span>
            <div className="flex flex-wrap gap-1.5">
              {ORIGINS.map((o) => {
                const active = story.origin === o.value;
                return (
                  <button
                    key={o.value}
                    type="button"
                    title={o.hint}
                    onClick={() => patch({ origin: o.value })}
                    className={`rounded-md border px-2 py-1 text-[11px] transition-colors ${
                      active
                        ? "border-accent bg-accent-light text-accent-dark"
                        : "border-border bg-surface-raised text-muted hover:border-border-hover"
                    }`}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-[11px]">
            <input
              type="checkbox"
              checked={story.fromScratch}
              onChange={(e) => patch({ fromScratch: e.target.checked })}
              className="accent-accent"
            />
            Built from scratch (not extending something that existed)
          </label>

          {FIELDS.map((f) => (
            <label key={f.key} className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-muted">{f.label}</span>
              <textarea
                value={story[f.key]}
                onChange={(e) => patch({ [f.key]: e.target.value } as Partial<StoryMeta>)}
                rows={2}
                placeholder={f.placeholder}
                className="w-full resize-y rounded-md border border-border bg-surface-raised px-2 py-1.5 text-xs outline-none placeholder:text-faint"
              />
            </label>
          ))}

          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-muted">
              Themes {story.themes.length > 0 && `(${story.themes.length})`}
            </span>
            <div className="flex flex-wrap gap-1">
              {THEME_SUGGESTIONS.map((t) => {
                const active = story.themes.includes(t);
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => toggleTheme(t)}
                    className={`rounded-full border px-2 py-0.5 text-[10px] transition-colors ${
                      active
                        ? "border-accent bg-accent text-on-accent"
                        : "border-border bg-surface-raised text-muted hover:border-accent hover:text-accent"
                    }`}
                  >
                    {t}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
