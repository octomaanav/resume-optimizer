import { AI_PROVIDER_IDS, DEFAULT_OPENAI_COMPATIBLE_BASE_URL } from "./ai-providers";
import { z } from "zod";
import { DiscoverySchema } from "./job-discovery";
import { MAX_PROMPT_CHARS, PROMPT_TASK_IDS } from "./ai-prompts";
import { MAX_RESUME_UPLOAD_BYTES } from "./constants";

import { RESUME_TEMPLATE_IDS } from "./resume-templates";
import { ProfileSchema, SkillCategorySchema, type Profile } from "./profile-model";
import {
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
  DEFAULT_ANTHROPIC_MODEL,
} from "./constants";

export { ProfileSchema, type Profile };

function createId(prefix: string) {
  return `${prefix}_${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}`}`;
}

/** Per-resume text overrides (do not change global Profile). */
export const ResumeProfileHeaderOverrideSchema = z.object({
  name: z.string().optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  location: z.string().optional(),
  summary: z.string().optional(),
  achievements: z.string().optional(),
  skills: z.array(z.string()).optional(),
  skillCategories: z.array(SkillCategorySchema).optional(),
});

export const ResumeExperienceEntryOverrideSchema = z.object({
  company: z.string().optional(),
  title: z.string().optional(),
  location: z.string().optional(),
  start: z.string().optional(),
  end: z.string().optional(),
  type: z.string().optional(),
  bullets: z.array(z.string()).optional(),
});

export const ResumeProjectEntryOverrideSchema = z.object({
  role: z.string().optional(),
  name: z.string().optional(),
  link: z.string().optional(),
  location: z.string().optional(),
  start: z.string().optional(),
  end: z.string().optional(),
  tech: z.array(z.string()).optional(),
  bullets: z.array(z.string()).optional(),
});

export const ResumeEducationEntryOverrideSchema = z.object({
  school: z.string().optional(),
  degree: z.string().optional(),
  location: z.string().optional(),
  start: z.string().optional(),
  end: z.string().optional(),
  details: z.array(z.string()).optional(),
});

export const ResumeOverridesSchema = z.object({
  profileHeader: ResumeProfileHeaderOverrideSchema.optional(),
  experience: z
    .record(z.string(), ResumeExperienceEntryOverrideSchema)
    .default({}),
  projects: z.record(z.string(), ResumeProjectEntryOverrideSchema).default({}),
  education: z
    .record(z.string(), ResumeEducationEntryOverrideSchema)
    .default({}),
});

export type ResumeOverrides = z.infer<typeof ResumeOverridesSchema>;
export type ResumeProfileHeaderOverride = z.infer<
  typeof ResumeProfileHeaderOverrideSchema
>;
export type ResumeExperienceEntryOverride = z.infer<
  typeof ResumeExperienceEntryOverrideSchema
>;
export type ResumeProjectEntryOverride = z.infer<
  typeof ResumeProjectEntryOverrideSchema
>;
export type ResumeEducationEntryOverride = z.infer<
  typeof ResumeEducationEntryOverrideSchema
>;

export function emptyResumeOverrides(): ResumeOverrides {
  return {
    experience: {},
    projects: {},
    education: {},
  };
}

export const ResumeDocSchema = z.object({
  id: z.string(),
  title: z.string().trim().min(1),
  createdAt: z.number(),
  updatedAt: z.number(),
  /** Explicitly separates uploaded PDFs from resumes created & edited inside Tailr. */
  sourceType: z.enum(["built", "upload"]).optional(),
  /** Built-in template id (see app/lib/resume-templates). Unknown ids fall back to "jake". */
  template: z
    .enum(RESUME_TEMPLATE_IDS)
    .catch("jake")
    .default("jake"),
  /** When true, empty experience/project id lists mean “none”. When false, empty lists mean “all” (legacy). */
  subsetEnabled: z.boolean().default(false),
  /**
   * When true, experience/project rows follow the order of
   * `defaults.experienceIds` / `defaults.projectIds` instead of being sorted
   * by date. Off by default so existing resumes keep chronological output.
   */
  manualOrder: z.boolean().default(false),
  /** `generated`: Jake TeX from profile + defaults. `custom`: use customLatex as the full document source. */
  latexMode: z.enum(["generated", "custom"]).default("generated"),
  customLatex: z.string().default(""),
  /** Copy/edit fields for this resume only (merged on top of Profile when generating). */
  overrides: ResumeOverridesSchema.optional(),
  /**
   * A PDF the user uploaded instead of building one. While `active`, it IS this
   * résumé: previews, Download PDF and the extension's autofill use it as-is.
   */
  uploadedPdf: z.object({
    filename: z.string().trim().min(1).max(200),
    /** The file, base64-encoded (no data: prefix). */
    dataBase64: z.string().min(8).max(Math.ceil((MAX_RESUME_UPLOAD_BYTES * 4) / 3) + 4),
    size: z.number().int().positive().max(MAX_RESUME_UPLOAD_BYTES),
    uploadedAt: z.number(),
    /** Off: the upload is kept but this résumé is built from the profile again. */
    active: z.boolean().default(true),
    /**
     * The PDF's own wording for the profile entries it contains (read by
     * `readUploadWording()`), so tailoring starts from the upload, not from
     * older profile text. Applied only while the upload is active.
     */
    wording: ResumeOverridesSchema.optional(),
    /** `profileEntryKey()` of the profile `wording` was read against; read again when it changes. */
    wordingFor: z.string().max(40).optional(),
    /**
     * Standalone parsed profile entries extracted from this uploaded PDF (Word,
     * Google Docs, etc.). Keeps uploaded resumes independent of any older
     * profile or built resume, including brand-new jobs and skills.
     */
    extractedProfile: ProfileSchema.optional(),
    /** True when the user edited the extracted details in the app (skip overwriting on auto-reread). */
    editedManually: z.boolean().optional(),
  }).optional(),
  defaults: z
    .object({
      experienceIds: z.array(z.string()).default([]),
      projectIds: z.array(z.string()).default([]),
    })
    .default({ experienceIds: [], projectIds: [] }),
  jd: z.string().trim().optional(),
  selected: z
    .object({
      experienceIds: z.array(z.string()).default([]),
      projectIds: z.array(z.string()).default([]),
    })
    .optional(),
  outputLatex: z.string().optional(),
});

export type ResumeDoc = z.infer<typeof ResumeDocSchema>;

export const CoverLetterDocSchema = z.object({
  id: z.string(),
  title: z.string().trim().min(1),
  createdAt: z.number(),
  updatedAt: z.number(),
  templateMarkdown: z.string().default(""),
  jd: z.string().trim().optional(),
  companyName: z.string().trim().optional(),
  outputMarkdown: z.string().optional(),
});

export type CoverLetterDoc = z.infer<typeof CoverLetterDocSchema>;

export const ResumeOptimizationSchema = z.object({
  baseResumeId: z.string(),
  jd: z.string().trim(),
  createdAt: z.number(),
  model: z.string().optional(),
  selectedExperienceIds: z.array(z.string()).default([]),
  selectedProjectIds: z.array(z.string()).default([]),
  outputMarkdown: z.string().default(""),
  outputLatex: z.string().default(""),
  experienceBulletsById: z
    .record(z.string(), z.array(z.string()))
    .optional()
    .default({}),
  projectBulletsById: z
    .record(z.string(), z.array(z.string()))
    .optional()
    .default({}),
});

export type ResumeOptimization = z.infer<typeof ResumeOptimizationSchema>;

export const CoverLetterOptimizationSchema = z.object({
  baseCoverLetterId: z.string(),
  jd: z.string().trim(),
  createdAt: z.number(),
  model: z.string().optional(),
  companyName: z.string().default(""),
  outputMarkdown: z.string().default(""),
});

export type CoverLetterOptimization = z.infer<typeof CoverLetterOptimizationSchema>;

/** A user's own prompt and skill for one AI task ("" = use the built-in). */
export const PromptCustomizationSchema = z.object({
  prompt: z.string().max(MAX_PROMPT_CHARS).default(""),
  skill: z.string().max(MAX_PROMPT_CHARS).default(""),
});
export const AiPromptsSchema = z.partialRecord(z.enum(PROMPT_TASK_IDS), PromptCustomizationSchema);

export const SettingsSchema = z.object({
  jobDiscovery: DiscoverySchema,
  aiProvider: z.enum(AI_PROVIDER_IDS).default("gemini"),
  /** API keys for the registry providers without a field of their own, by provider id. Device-only. */
  aiProviderKeys: z.record(z.string(), z.string()).default({}),
  /** Chosen model per registry provider id ("" or missing = the provider's default). */
  aiProviderModels: z.record(z.string(), z.string()).default({}),
  openAiCompatibleBaseUrl: z.string().trim().default(DEFAULT_OPENAI_COMPATIBLE_BASE_URL),
  geminiApiKey: z.string().trim().optional().default(""),
  groqApiKey: z.string().trim().optional().default(""),
  groqModel: z.string().trim().default("openai/gpt-oss-120b"),
  anthropicApiKey: z.string().trim().optional().default(""),
  anthropicModel: z.string().trim().default(DEFAULT_ANTHROPIC_MODEL),
  ollamaBaseUrl: z.string().trim().optional().default(DEFAULT_OLLAMA_BASE_URL),
  ollamaModel: z.string().trim().optional().default(DEFAULT_OLLAMA_MODEL),
  skillsMd: z.string().default(""),
  // Free-form "about me" context the résumé can't hold: interests, values,
  // goals, and richer project narratives. Fed to AI answer generation.
  personalContext: z.string().default(""),
  /** The saved résumé the extension attaches when autofilling ("" = the most recently edited one). */
  primaryResumeId: z.string().default(""),
  /** Custom prompts and skills per AI task; a missing or blank one uses the built-in prompt. */
  aiPrompts: AiPromptsSchema.default({}),
});

export type Settings = z.infer<typeof SettingsSchema>;

// Zod defaults still execute inside .partial() in Zod 4. Remove them first,
// otherwise a one-field settings patch silently resets every other setting.
const SettingsPatchSchema = z.object({
  jobDiscovery: DiscoverySchema.removeDefault().optional(),
  aiProvider: SettingsSchema.shape.aiProvider.removeDefault().optional(),
  aiProviderKeys: SettingsSchema.shape.aiProviderKeys.removeDefault().optional(),
  aiProviderModels: SettingsSchema.shape.aiProviderModels.removeDefault().optional(),
  openAiCompatibleBaseUrl: SettingsSchema.shape.openAiCompatibleBaseUrl.removeDefault().optional(),
  geminiApiKey: SettingsSchema.shape.geminiApiKey.removeDefault().optional(),
  groqApiKey: SettingsSchema.shape.groqApiKey.removeDefault().optional(),
  groqModel: SettingsSchema.shape.groqModel.removeDefault().optional(),
  anthropicApiKey: SettingsSchema.shape.anthropicApiKey.removeDefault().optional(),
  anthropicModel: SettingsSchema.shape.anthropicModel.removeDefault().optional(),
  ollamaBaseUrl: SettingsSchema.shape.ollamaBaseUrl.removeDefault().optional(),
  ollamaModel: SettingsSchema.shape.ollamaModel.removeDefault().optional(),
  skillsMd: SettingsSchema.shape.skillsMd.removeDefault().optional(),
  personalContext: SettingsSchema.shape.personalContext.removeDefault().optional(),
  primaryResumeId: SettingsSchema.shape.primaryResumeId.removeDefault().optional(),
  aiPrompts: SettingsSchema.shape.aiPrompts.removeDefault().optional(),
}).strict();

export const ApplicationQuestionSchema = z.object({
  id: z.string(),
  question: z.string().trim().min(1),
  answer: z.string().default(""),
  updatedAt: z.number(),
});

export type ApplicationQuestion = z.infer<typeof ApplicationQuestionSchema>;

export const ApplicationAnswerDocSchema = z.object({
  id: z.string(),
  title: z.string().trim().min(1),
  createdAt: z.number(),
  updatedAt: z.number(),
  question: z.string().default(""),
  templateAnswer: z.string().default(""),
  // Originating job board ("workday", "greenhouse", "lever", …) or "" for generic.
  // Used to group Q&A templates by board since the same question is phrased
  // differently across ATS platforms.
  source: z.string().default(""),
});

export type ApplicationAnswerDoc = z.infer<typeof ApplicationAnswerDocSchema>;

export const ApplicationAnswerOptimizationSchema = z.object({
  baseApplicationAnswerId: z.string(),
  jd: z.string().trim(),
  createdAt: z.number(),
  model: z.string().optional(),
  tailoredAnswer: z.string().default(""),
});

export type ApplicationAnswerOptimization = z.infer<
  typeof ApplicationAnswerOptimizationSchema
>;

export function isUploadedResumeDoc(
  doc: Pick<ResumeDoc, "sourceType" | "uploadedPdf"> | null | undefined,
): boolean {
  return Boolean(doc && (doc.sourceType === "upload" || (doc.uploadedPdf && doc.uploadedPdf.active !== false)));
}

export function createResumeDraft(
  title: string,
  opts?: {
    subsetEnabled?: boolean;
    experienceIds?: string[];
    projectIds?: string[];
  },
): ResumeDoc {
  const now = Date.now();
  return ResumeDocSchema.parse({
    id: createId("res"),
    title,
    createdAt: now,
    updatedAt: now,
    sourceType: "built",
    template: "jake",
    subsetEnabled: opts?.subsetEnabled ?? false,
    latexMode: "generated",
    customLatex: "",
    overrides: emptyResumeOverrides(),
    defaults: {
      experienceIds: opts?.experienceIds ?? [],
      projectIds: opts?.projectIds ?? [],
    },
  });
}

export function createCoverLetterDraft(title: string): CoverLetterDoc {
  const now = Date.now();
  return CoverLetterDocSchema.parse({
    id: createId("cl"),
    title,
    createdAt: now,
    updatedAt: now,
    templateMarkdown: "",
  });
}

export function createApplicationAnswerDraft(title: string): ApplicationAnswerDoc {
  const now = Date.now();
  return ApplicationAnswerDocSchema.parse({
    id: createId("aa"),
    title: title.trim(),
    question: "",
    templateAnswer: "",
    createdAt: now,
    updatedAt: now,
  });
}

// ─── Application tracker ────────────────────────────────────────────────────

export const ApplicationStatusSchema = z.enum([
  "saved",
  "applied",
  "interviewing",
  "offer",
  "rejected",
  "withdrawn",
]);

export type ApplicationStatus = z.infer<typeof ApplicationStatusSchema>;

/**
 * One timeline entry: a status change, a free-form note, an interview, an
 * offer detail, or an extension-logged autofill run. `type` is always set by
 * our own UI/extension code (never raw external text), so a strict enum is
 * safe here — unlike ApplicationAnswerDoc.source, which is a loose string
 * because it passes through an arbitrary ATS name.
 */
export const ApplicationEventSchema = z.object({
  id: z.string(),
  date: z.number(),
  type: z
    .enum(["status_change", "note", "interview", "offer", "autofill"])
    .default("note"),
  note: z.string().default(""),
  // Free-form on purpose — comp packages (base + bonus + equity + signing)
  // don't fit a single number any more cleanly than other "looks numeric but
  // isn't" fields in this codebase.
  offerAmount: z.string().trim().optional(),
  offerDeadline: z.number().optional(),
});

export type ApplicationEvent = z.infer<typeof ApplicationEventSchema>;

export const ApplicationDocSchema = z.object({
  id: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  company: z.string().trim().default(""),
  role: z.string().trim().default(""),
  jobUrl: z.string().trim().optional(),
  jd: z.string().trim().optional(),
  status: ApplicationStatusSchema.default("saved"),
  appliedDate: z.number().optional(),
  // Optional FKs into workspace.resumes / workspace.coverLetters — not
  // enforced at the DB level, same as every other doc reference here.
  resumeId: z.string().optional(),
  coverLetterId: z.string().optional(),
  events: z.array(ApplicationEventSchema).default([]),
  source: z.enum(["manual", "extension"]).default("manual"),
  // Extension-only de-duplication key (normalized host+path). Undefined for
  // manual entries.
  jobKey: z.string().optional(),
});

export type ApplicationDoc = z.infer<typeof ApplicationDocSchema>;

export function createApplicationDraft(opts?: {
  company?: string;
  role?: string;
  jobUrl?: string;
  jd?: string;
  source?: "manual" | "extension";
  jobKey?: string;
}): ApplicationDoc {
  const now = Date.now();
  return ApplicationDocSchema.parse({
    id: createId("app"),
    createdAt: now,
    updatedAt: now,
    company: opts?.company ?? "",
    role: opts?.role ?? "",
    jobUrl: opts?.jobUrl,
    jd: opts?.jd,
    status: "saved",
    source: opts?.source ?? "manual",
    jobKey: opts?.jobKey,
    events: [],
  });
}

/** Append a timeline event and bump updatedAt. */
export function appendApplicationEvent(
  doc: ApplicationDoc,
  event: Omit<ApplicationEvent, "id" | "date"> & { date?: number },
): ApplicationDoc {
  const now = Date.now();
  return {
    ...doc,
    updatedAt: now,
    events: [
      ...doc.events,
      ApplicationEventSchema.parse({
        id: createId("evt"),
        date: event.date ?? now,
        ...event,
      }),
    ],
  };
}

/** Remove one timeline event and bump updatedAt. */
export function removeApplicationEvent(
  doc: ApplicationDoc,
  eventId: string,
): ApplicationDoc {
  return {
    ...doc,
    updatedAt: Date.now(),
    events: doc.events.filter((e) => e.id !== eventId),
  };
}

const ResumeOptMapSchema = z.record(z.string(), ResumeOptimizationSchema);
const CoverOptMapSchema = z.record(z.string(), CoverLetterOptimizationSchema);
const AppAnswerOptMapSchema = z.record(
  z.string(),
  ApplicationAnswerOptimizationSchema,
);

export const WorkspacePayloadSchema = z.object({
  settings: SettingsSchema,
  resumes: z.array(ResumeDocSchema),
  coverLetters: z.array(CoverLetterDocSchema),
  applicationAnswerDocs: z.array(ApplicationAnswerDocSchema),
  applications: z.array(ApplicationDocSchema),
  resumeOptimizations: ResumeOptMapSchema,
  coverLetterOptimizations: CoverOptMapSchema,
  applicationAnswerOptimizations: AppAnswerOptMapSchema,
});

export type WorkspacePayload = z.infer<typeof WorkspacePayloadSchema>;

export const WorkspacePatchSchema = z
  .object({
    settings: SettingsPatchSchema.optional(),
    resumes: z.array(ResumeDocSchema).optional(),
    coverLetters: z.array(CoverLetterDocSchema).optional(),
    applicationAnswerDocs: z.array(ApplicationAnswerDocSchema).optional(),
    applications: z.array(ApplicationDocSchema).optional(),
    resumeOptimizations: ResumeOptMapSchema.optional(),
    coverLetterOptimizations: CoverOptMapSchema.optional(),
    applicationAnswerOptimizations: AppAnswerOptMapSchema.optional(),
    /**
     * Item-level edits to the document lists, applied to whatever the server
     * holds now. A tab working from an older copy then can't erase items
     * another tab (or the extension) added meanwhile, as a full list would.
     */
    changes: z
      .object({
        resumes: listChangesSchema(ResumeDocSchema),
        coverLetters: listChangesSchema(CoverLetterDocSchema),
        applicationAnswerDocs: listChangesSchema(ApplicationAnswerDocSchema),
        applications: listChangesSchema(ApplicationDocSchema),
      })
      .partial()
      .strict()
      .optional(),
  })
  .strict();

function listChangesSchema<T extends z.ZodTypeAny>(item: T) {
  return z
    .object({
      upsert: z.array(item).default([]),
      remove: z.array(z.string()).default([]),
      /** Ids in the order the client shows them; items the client never saw keep their place. */
      order: z.array(z.string()).optional(),
    })
    .strict()
    .optional();
}

export const WORKSPACE_LIST_KEYS = ["resumes", "coverLetters", "applicationAnswerDocs", "applications"] as const;
export type WorkspaceListKey = (typeof WORKSPACE_LIST_KEYS)[number];

export type WorkspacePatch = z.infer<typeof WorkspacePatchSchema>;

/** An http(s) address, normalised; null when `raw` isn't one (a link we'd show must not be javascript: or similar). */
export function webUrl(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

export function defaultWorkspacePayload(): WorkspacePayload {
  return WorkspacePayloadSchema.parse({
    settings: {},
    resumes: [],
    coverLetters: [],
    applicationAnswerDocs: [],
    applications: [],
    resumeOptimizations: {},
    coverLetterOptimizations: {},
    applicationAnswerOptimizations: {},
  });
}
