import { z } from "zod";

export const SkillCategorySchema = z.object({
  id: z.string(),
  label: z.string().trim().default(""),
  items: z.array(z.string().trim()).default([]),
});

export type SkillCategory = z.infer<typeof SkillCategorySchema>;

/**
 * Narrative metadata for one experience or project.
 *
 * Resume bullets are compressed for a one-page document — they carry the
 * outcome and the metric, but not the reasoning. Essay and behavioural answers
 * need exactly what the bullet throws away: the real problem, the tradeoff, and
 * an honest lesson. Without somewhere to store that, an answer generator can
 * only paraphrase the bullet or invent the rest.
 *
 * Every field is optional; an entry with none behaves exactly as before.
 */
export const StoryMetaSchema = z.object({
  /**
   * Who started it. The single most useful signal for "describe an initiative"
   * style questions, which a bullet can never express.
   */
  origin: z
    .enum(["self-initiated", "assigned", "team-formed", "unspecified"])
    .default("unspecified"),
  /** Built from nothing vs extended or maintained something existing. */
  fromScratch: z.boolean().default(false),
  /** The real problem, in plain language — not the solution. */
  problem: z.string().trim().default(""),
  /** The decision or tradeoff that mattered, and what was deliberately not done. */
  tradeoff: z.string().trim().default(""),
  /** What was genuinely hard — the part that could have sunk it. */
  hardest: z.string().trim().default(""),
  /** An honest, specific takeaway. Not "I learned teamwork". */
  lesson: z.string().trim().default(""),
  /** Free-form tags the question matcher scores against, e.g. "ownership". */
  themes: z.array(z.string().trim()).default([]),
});

export type StoryMeta = z.infer<typeof StoryMetaSchema>;

export function emptyStoryMeta(): StoryMeta {
  return StoryMetaSchema.parse({});
}

export const ProfileSchema = z.object({
  name: z.string().trim().default(""),
  email: z.string().trim().optional().default(""),
  phone: z.string().trim().optional().default(""),
  location: z.string().trim().optional().default(""),
  links: z
    .array(
      z.object({
        id: z.string().optional(),
        label: z.string().trim(),
        url: z.string().trim(),
      }),
    )
    .default([]),
  summary: z.string().trim().optional().default(""),
  /**
   * Optional Achievements section (awards, hackathon wins). One line per
   * printed line; "**bold**" prints bold and " | " separates items on a line.
   * Blank: no section.
   */
  achievements: z.string().trim().max(2000).optional().default(""),
  /** Legacy flat list; ignored for display/LaTeX when skillCategories is non-empty. */
  skills: z.array(z.string().trim()).default([]),
  /** Labeled groups (e.g. Technical skills, Soft skills). */
  skillCategories: z.array(SkillCategorySchema).default([]),
  experience: z
    .array(
      z.object({
        id: z.string(),
        company: z.string().trim().default(""),
        title: z.string().trim().default(""),
        location: z.string().trim().optional().default(""),
        start: z.string().trim().optional().default(""),
        end: z.string().trim().optional().default(""),
        type: z.string().trim().optional().default(""),
        bullets: z.array(z.string().trim()).default([]),
        story: StoryMetaSchema.optional(),
      }),
    )
    .default([]),
  projects: z
    .array(
      z.object({
        id: z.string(),
        role: z.string().trim().optional().default(""),
        name: z.string().trim().default(""),
        link: z.string().trim().optional().default(""),
        location: z.string().trim().optional().default(""),
        start: z.string().trim().optional().default(""),
        end: z.string().trim().optional().default(""),
        tech: z.array(z.string().trim()).default([]),
        bullets: z.array(z.string().trim()).default([]),
        story: StoryMetaSchema.optional(),
      }),
    )
    .default([]),
  education: z
    .array(
      z.object({
        id: z.string(),
        school: z.string().trim().default(""),
        degree: z.string().trim().optional().default(""),
        location: z.string().trim().optional().default(""),
        start: z.string().trim().optional().default(""),
        end: z.string().trim().optional().default(""),
        details: z.array(z.string().trim()).default([]),
      }),
    )
    .default([]),
}).superRefine((profile, ctx) => {
  for (const key of ["experience", "projects", "education", "skillCategories"] as const) {
    const seen = new Set<string>();
    profile[key].forEach((entry, index) => {
      if (!entry.id.trim() || seen.has(entry.id)) {
        ctx.addIssue({ code: "custom", path: [key, index, "id"], message: "Entry IDs must be non-empty and unique within their section." });
      }
      seen.add(entry.id);
    });
  }
});

export type Profile = z.infer<typeof ProfileSchema>;

export function newSkillCategoryId(): string {
  return `skillcat_${
    typeof globalThis !== "undefined" &&
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(16).slice(2)}`
  }`;
}

/**
 * If the profile still uses legacy flat `skills` and has no labeled groups yet,
 * moves those tokens into one group. Does not add groups when both are empty.
 */
export function migrateLegacyProfileSkills(p: Profile): Profile {
  if ((p.skillCategories?.length ?? 0) > 0 || p.skills.length === 0) return p;
  return {
    ...p,
    skills: [],
    skillCategories: [
      {
        id: newSkillCategoryId(),
        label: "",
        items: [...p.skills],
      },
    ],
  };
}

export function emptyProfile(): Profile {
  return ProfileSchema.parse({});
}
