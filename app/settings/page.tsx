"use client";

import { useState } from "react";
import { StorageSettings } from "../components/storage-settings";
import { PromptSettings } from "../components/prompt-settings";
import { McpSettings } from "../components/mcp-settings";
import {
  Boxes,
  Check,
  Cloud,
  Cpu,
  FileCode2,
  Save,
  Sparkles,
  Upload,
  UserRound,
} from "lucide-react";

import { formatSavedBannerTime } from "../lib/format-date";
import { useHydratedSettings } from "../lib/use-hydrated-storage";
import {
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
  DEFAULT_ANTHROPIC_MODEL,
} from "../lib/constants";
import {
  AI_PROVIDERS,
  AI_PROVIDER_GROUPS,
  AI_PROVIDER_IDS,
  DEFAULT_OPENAI_COMPATIBLE_BASE_URL,
  type AiProviderGroup,
} from "../lib/ai-providers";
import {
  Bento,
  ChoiceCard,
  Field,
  PageHeader,
  Stat,
  Tile,
  buttonPrimary,
  inputClass,
  inputMonoClass,
} from "../components/ui";

const GROUP_ICONS: Record<AiProviderGroup, React.ReactNode> = {
  hosted: <Cloud size={15} />,
  "open-weight": <Boxes size={15} />,
  local: <Cpu size={15} />,
};

function extractSkillsFromMarkdown(md: string): string[] {
  return md
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("- ") || l.startsWith("* "))
    .map((l) => l.replace(/^[-*]\s+/, "").trim())
    .filter(Boolean);
}

function wordCount(text: string) {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
}

export default function SettingsPage() {
  const [settings, setSettings, storageReady, persistSettings] =
    useHydratedSettings();
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function onSave() {
    setSaving(true);
    setSaveError(null);
    setSavedAt(null);
    try {
      await persistSettings(settings);
      setSavedAt(Date.now());
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not save settings.";
      setSaveError(message === "Unauthorized" ? "Your session expired. Sign in again to save your settings." : message);
    } finally {
      setSaving(false);
    }
  }

  async function onImportSkillsMd(file: File) {
    const text = await file.text();
    setSettings((s) => ({ ...s, skillsMd: text }));
  }

  const provider = settings.aiProvider ?? "gemini";
  const info = AI_PROVIDERS[provider];
  const skillsMd = settings.skillsMd ?? "";
  const personalContext = settings.personalContext ?? "";
  const extracted = extractSkillsFromMarkdown(skillsMd);
  const hasKey = Boolean(settings.geminiApiKey?.trim());

  if (!storageReady) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted">
        <div className="h-4 w-4 animate-spin rounded-full border-2 border-accent border-t-transparent" />
        Loading settings…
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Configuration"
        title="Settings"
        description="Choose which model writes your drafts, and give it the background it needs to sound like you."
        actions={
          <>
            {savedAt && (
              <span className="hidden items-center gap-1.5 text-xs text-success sm:inline-flex">
                <Check size={13} />
                Saved {formatSavedBannerTime(savedAt)}
              </span>
            )}
            <button type="button" onClick={() => void onSave()} disabled={saving} className={buttonPrimary}>
              <Save size={14} />
              {saving ? "Saving…" : "Save"}
            </button>
          </>
        }
      />

      {saveError && <p role="alert" className="text-sm text-danger">{saveError}</p>}

      <Bento>
        <StorageSettings />
        {/* ── AI provider ─────────────────────────────────────────────── */}
        <Tile
          span={4}
          title="AI provider"
          icon={<Sparkles size={15} />}
          description="Hosted providers receive the profile and job description through the app’s server. API keys are never included in prompts."
        >
          <div className="mt-4 flex flex-col gap-4" role="radiogroup" aria-label="AI provider">
            {AI_PROVIDER_GROUPS.map((group) => (
              <div key={group.id} className="flex flex-col gap-2">
                <p className="text-[11px] font-medium uppercase tracking-wide text-faint">{group.label}</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {AI_PROVIDER_IDS.filter((id) => AI_PROVIDERS[id].group === group.id).map((id) => (
                    <ChoiceCard
                      key={id}
                      selected={provider === id}
                      onSelect={() => setSettings((s) => ({ ...s, aiProvider: id }))}
                      icon={GROUP_ICONS[group.id]}
                      title={AI_PROVIDERS[id].label}
                      description={AI_PROVIDERS[id].blurb}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-4 border-t border-border pt-4">
            {provider === "gemini" ? (
              <Field
                label="Gemini API key"
                hint={
                  <>
                    Or set <code className="font-mono">GEMINI_API_KEY</code> on the server.
                  </>
                }
              >
                <input
                  value={settings.geminiApiKey ?? ""}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, geminiApiKey: e.target.value }))
                  }
                  className={inputClass}
                  placeholder="AIza…"
                  autoComplete="off"
                  type="password"
                />
              </Field>
            ) : provider === "anthropic" ? (
              <div className="flex flex-col gap-3">
                <Field label="Anthropic API key" hint="Leave blank to use ANTHROPIC_API_KEY on the server. Get one at console.anthropic.com.">
                  <input type="password" autoComplete="off" value={settings.anthropicApiKey ?? ""} placeholder="sk-ant-…"
                    onChange={(e) => setSettings((s) => ({ ...s, anthropicApiKey: e.target.value }))} className={inputClass} />
                </Field>
                <Field label="Claude model" hint="For example claude-opus-5-5, claude-sonnet-5-5 or claude-haiku-5-5.">
                  <input value={settings.anthropicModel ?? DEFAULT_ANTHROPIC_MODEL}
                    onChange={(e) => setSettings((s) => ({ ...s, anthropicModel: e.target.value }))} className={inputMonoClass} />
                </Field>
              </div>
            ) : provider === "groq" ? (
              <div className="flex flex-col gap-3">
                <Field label="Groq API key" hint="Leave blank to use GROQ_API_KEY on the server.">
                  <input type="password" autoComplete="off" value={settings.groqApiKey ?? ""} placeholder={AI_PROVIDERS.groq.keyPlaceholder}
                    onChange={(e) => setSettings((s) => ({ ...s, groqApiKey: e.target.value }))} className={inputClass} />
                </Field>
                <Field label="Groq model" hint={AI_PROVIDERS.groq.modelHint}>
                  <input value={settings.groqModel ?? AI_PROVIDERS.groq.defaultModel}
                    onChange={(e) => setSettings((s) => ({ ...s, groqModel: e.target.value }))} className={inputMonoClass} />
                </Field>
              </div>
            ) : info.openAi ? (
              <div className="flex flex-col gap-3">
                {provider === "openai-compatible" && (
                  <Field label="Base URL" hint="The server's OpenAI-compatible root, ending in /v1. LM Studio uses port 1234, vLLM 8000, llama.cpp 8080.">
                    <input value={settings.openAiCompatibleBaseUrl ?? DEFAULT_OPENAI_COMPATIBLE_BASE_URL}
                      onChange={(e) => setSettings((s) => ({ ...s, openAiCompatibleBaseUrl: e.target.value }))}
                      className={inputMonoClass} placeholder={DEFAULT_OPENAI_COMPATIBLE_BASE_URL} />
                  </Field>
                )}
                <Field
                  label={`${info.label} API key${info.openAi.keyRequired ? "" : " (optional)"}`}
                  hint={
                    <>
                      Leave blank to use <code className="font-mono">{info.openAi.envKey}</code> on the server.
                      {info.keyUrl && (
                        <>
                          {" "}Get one at{" "}
                          <a href={info.keyUrl} target="_blank" rel="noreferrer" className="underline">
                            {new URL(info.keyUrl).hostname}
                          </a>.
                        </>
                      )}
                    </>
                  }
                >
                  <input type="password" autoComplete="off" value={settings.aiProviderKeys?.[provider] ?? ""} placeholder={info.keyPlaceholder}
                    onChange={(e) => setSettings((s) => ({ ...s, aiProviderKeys: { ...s.aiProviderKeys, [provider]: e.target.value } }))}
                    className={inputClass} />
                </Field>
                <Field label="Model" hint={info.modelHint}>
                  <input value={settings.aiProviderModels?.[provider] ?? info.defaultModel}
                    onChange={(e) => setSettings((s) => ({ ...s, aiProviderModels: { ...s.aiProviderModels, [provider]: e.target.value } }))}
                    className={inputMonoClass} placeholder={info.defaultModel || "model-name"} />
                </Field>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Base URL">
                  <input
                    value={settings.ollamaBaseUrl ?? DEFAULT_OLLAMA_BASE_URL}
                    onChange={(e) =>
                      setSettings((s) => ({ ...s, ollamaBaseUrl: e.target.value }))
                    }
                    className={inputMonoClass}
                    placeholder={DEFAULT_OLLAMA_BASE_URL}
                  />
                </Field>
                <Field label="Model">
                  <input
                    value={settings.ollamaModel ?? DEFAULT_OLLAMA_MODEL}
                    onChange={(e) =>
                      setSettings((s) => ({ ...s, ollamaModel: e.target.value }))
                    }
                    className={inputMonoClass}
                    placeholder="qwen2.5:latest"
                  />
                </Field>
                <p className="text-xs leading-relaxed text-faint sm:col-span-2">
                  Run <code className="font-mono">ollama serve</code> locally — the
                  server calls it from the same host as{" "}
                  <code className="font-mono">next dev</code>.
                </p>
              </div>
            )}
          </div>
        </Tile>

        {/* ── At a glance ─────────────────────────────────────────────── */}
        <Tile span={2} title="At a glance" icon={<Check size={15} />}>
          <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-1">
            <Stat label="Skill bullets" value={extracted.length} />
            <Stat label="Context words" value={wordCount(personalContext)} />
          </div>

          <div className="mt-5 flex flex-col gap-2 border-t border-border pt-4">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-muted">Provider</span>
              <span className="font-medium">{info.label}</span>
            </div>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-muted">
                {provider === "gemini" ? "API key" : "Model"}
              </span>
              {provider === "gemini" ? (
                <span
                  className={`font-medium ${hasKey ? "text-success" : "text-danger"}`}
                >
                  {hasKey ? "Set" : "Missing"}
                </span>
              ) : (
                <span className="truncate font-mono text-[11px]">
                  {provider === "groq" ? settings.groqModel : provider === "anthropic" ? settings.anthropicModel || DEFAULT_ANTHROPIC_MODEL : provider === "ollama" ? settings.ollamaModel ?? DEFAULT_OLLAMA_MODEL : settings.aiProviderModels?.[provider] || info.defaultModel || "Not set"}
                </span>
              )}
            </div>
          </div>
        </Tile>

        {/* ── skills.md ───────────────────────────────────────────────── */}
        <Tile
          span={3}
          title="skills.md"
          icon={<FileCode2 size={15} />}
          description="Optional context added to resume, cover letter and Q&A prompts."
          footer={
            <div className="flex flex-wrap gap-1.5">
              {extracted.length === 0 ? (
                <span className="text-xs text-faint">No bullets detected yet.</span>
              ) : (
                <>
                  {extracted.slice(0, 12).map((s, i) => (
                    <span
                      key={`${s}-${i}`}
                      className="rounded-full bg-accent-light px-2 py-0.5 text-[11px] text-accent-dark"
                    >
                      {s}
                    </span>
                  ))}
                  {extracted.length > 12 && (
                    <span className="px-1 py-0.5 text-[11px] text-muted">
                      +{extracted.length - 12} more
                    </span>
                  )}
                </>
              )}
            </div>
          }
        >
          <label className="mt-4 flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border px-4 py-2.5 text-xs text-muted transition-colors hover:border-accent hover:bg-accent-light hover:text-accent-dark focus-within:outline-2 focus-within:outline-accent">
            <Upload size={14} />
            Upload a .md file
            <input
              type="file"
              accept=".md,text/markdown"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void onImportSkillsMd(file);
              }}
              className="sr-only"
            />
          </label>

          <textarea
            aria-label="skills.md"
            value={skillsMd}
            onChange={(e) => setSettings((s) => ({ ...s, skillsMd: e.target.value }))}
            rows={12}
            placeholder={"- TypeScript, React, Next.js\n- Postgres, Drizzle\n- CI/CD, Docker"}
            className={`${inputMonoClass} mt-3 resize-y leading-relaxed`}
          />
        </Tile>

        {/* ── Personal context ────────────────────────────────────────── */}
        <Tile
          span={3}
          title="Personal context"
          icon={<UserRound size={15} />}
          description="What a résumé can't hold — interests, values, goals, and the stories behind your projects."
          footer={
            <span className="text-xs text-faint">
              Used for forward-looking and idea questions, and to add your real voice
              to experience answers.
            </span>
          }
        >
          <textarea
            aria-label="Personal context"
            value={personalContext}
            onChange={(e) =>
              setSettings((s) => ({ ...s, personalContext: e.target.value }))
            }
            rows={17}
            placeholder={`## What I care about\nAccessibility and sustainability — systems that act in the real world.\n\n## Project narratives\nUB Hacking CMS — the hard part wasn't building features, it was deciding what NOT to build.\n\n## What I want next\nBuilders who think differently, and a project that solves a real problem.`}
            className={`${inputClass} mt-4 resize-y leading-relaxed`}
          />
        </Tile>

        <PromptSettings
          value={settings.aiPrompts ?? {}}
          onChange={(aiPrompts) => setSettings((s) => ({ ...s, aiPrompts }))}
        />

        <McpSettings />
      </Bento>
    </div>
  );
}
