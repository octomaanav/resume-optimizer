"use client";

import { useState } from "react";
import { Copy, RotateCcw, Upload, Wand2 } from "lucide-react";
import {
  MAX_PROMPT_CHARS,
  PROMPT_TASKS,
  PROMPT_TASK_IDS,
  type AiPrompts,
  type PromptTaskId,
} from "../lib/ai-prompts";
import { Badge, SegmentedControl, Tile, buttonSubtle, inputMonoClass } from "./ui";

/**
 * Settings → Prompts & skills. Each AI task can get its own prompt (replacing
 * the built-in one) and a skill (a writing guide added on top). Blank fields
 * mean the built-in prompt is used.
 */
export function PromptSettings({ value, onChange }: { value: AiPrompts; onChange: (next: AiPrompts) => void }) {
  const [task, setTask] = useState<PromptTaskId>("answer");
  const info = PROMPT_TASKS[task];
  const prompt = value[task]?.prompt ?? "";
  const skill = value[task]?.skill ?? "";
  const set = (field: "prompt" | "skill", text: string) =>
    onChange({ ...value, [task]: { prompt, skill, [field]: text.slice(0, MAX_PROMPT_CHARS) } });
  const customized = (id: PromptTaskId) => Boolean(value[id]?.prompt?.trim() || value[id]?.skill?.trim());

  return (
    <Tile
      span={6}
      title="Prompts & skills"
      icon={<Wand2 size={15} />}
      description="Change how each AI task writes. Leave a field blank to use the built-in prompt."
      footer={
        <span className="text-xs leading-relaxed text-faint">
          Your profile, the job, the reply format and the fact checks are always added, so a custom
          prompt can&apos;t break the reply or let the model invent experience. The checks for
          AI-sounding phrasing run only with the built-in prompt.
        </span>
      }
    >
      <div className="mt-4 flex flex-col gap-4">
        <SegmentedControl
          value={task}
          onChange={setTask}
          options={PROMPT_TASK_IDS.map((id) => ({
            value: id,
            label: PROMPT_TASKS[id].label,
            badge: customized(id) ? <Badge variant="accent" size="xs">Custom</Badge> : undefined,
          }))}
        />
        <p className="text-xs text-muted">{info.description}</p>

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted">
                Prompt{" "}
                <span className="font-normal text-faint">
                  {prompt.trim() ? "· yours" : "· using the built-in"}
                </span>
              </span>
              <div className="flex gap-1">
                <button
                  type="button"
                  className={buttonSubtle}
                  disabled={Boolean(prompt.trim())}
                  onClick={() => set("prompt", info.instructions)}
                >
                  <Copy size={12} />
                  Edit a copy of the built-in
                </button>
                <button
                  type="button"
                  className={buttonSubtle}
                  disabled={!prompt.trim()}
                  onClick={() => set("prompt", "")}
                >
                  <RotateCcw size={12} />
                  Reset to built-in
                </button>
              </div>
            </div>
            <textarea
              aria-label={`${info.label} prompt`}
              value={prompt}
              onChange={(e) => set("prompt", e.target.value)}
              rows={14}
              placeholder="Blank: the built-in prompt is used. Write your own here to replace it."
              className={`${inputMonoClass} resize-y leading-relaxed`}
            />
            <details className="text-xs text-muted">
              <summary className="cursor-pointer select-none">Show the built-in prompt</summary>
              <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-surface-sunken p-3 font-mono text-[11px] leading-relaxed text-muted">
                {info.instructions}
              </pre>
            </details>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted">
                Skill{" "}
                <span className="font-normal text-faint">· a writing guide added on top of the prompt</span>
              </span>
              <label className={`${buttonSubtle} cursor-pointer focus-within:outline-2 focus-within:outline-accent`}>
                <Upload size={12} />
                Upload .md
                <input
                  type="file"
                  accept=".md,.txt,text/markdown,text/plain"
                  className="sr-only"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file) set("skill", await file.text());
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
            <textarea
              aria-label={`${info.label} skill`}
              value={skill}
              onChange={(e) => set("skill", e.target.value)}
              rows={14}
              placeholder={"Optional. A SKILL.md, a style guide, or samples of your own writing.\n\n- Write like I talk: short sentences, no buzzwords\n- Lead with the problem, not the tech stack\n- Never mention GPA"}
              className={`${inputMonoClass} resize-y leading-relaxed`}
            />
            {skill.trim() && (
              <button type="button" className={`${buttonSubtle} self-start`} onClick={() => set("skill", "")}>
                <RotateCcw size={12} />
                Remove skill
              </button>
            )}
          </div>
        </div>
      </div>
    </Tile>
  );
}
