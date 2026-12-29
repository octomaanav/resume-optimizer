import { z } from "zod";

import { TAILORED_BULLETS_PER_ENTRY } from "./constants";

const text = z.string().trim().min(1);
const bullets = z.record(z.string(), z.array(text));
const selection = {
  selectedExperienceIds: z.array(z.string()),
  selectedProjectIds: z.array(z.string()),
};

/** Validate model output before clients render it or save it as a document. */
export function parseAiOutput(
  value: unknown,
  input: { kind: "resume" | "coverLetter" | "applicationAnswer" | "profileBullet"; mode: "select" | "bullets"; selectBest: boolean },
) {
  if (input.kind === "profileBullet") {
    return z.object({ optimizedBullet: text }).parse(value);
  }
  if (input.kind === "applicationAnswer") {
    return z.object({ optimizedAnswer: text }).parse(value);
  }
  if (input.kind === "coverLetter") {
    return z.object({ title: z.string().optional(), companyName: z.string().optional(), outputMarkdown: text }).parse(value);
  }
  if (input.mode === "bullets") {
    const schema = z.object({
      experienceBulletsById: bullets,
      projectBulletsById: bullets,
      bulletRationaleByKey: z.record(z.string(), z.string()).optional(),
    });
    return (input.selectBest ? schema.extend(selection) : schema).parse(value);
  }
  return z.object({ ...selection, title: z.string().optional(), outputMarkdown: text }).parse(value);
}

type BulletEntry = { id: string; bullets: string[] };

type OutputRequest = Parameters<typeof parseAiOutput>[1] & {
  maxChars?: number;
  maxWords?: number;
  profile: { experience: BulletEntry[]; projects: BulletEntry[] };
  selectedExperienceIds?: string[];
  selectedProjectIds?: string[];
};

/**
 * The same shapes as JSON Schema, for providers that can constrain decoding.
 * Told only "return JSON", small local models echo the profile back until they
 * hit the time limit instead of answering.
 */
export function aiOutputJsonSchema(input: OutputRequest): Record<string, unknown> {
  const string = { type: "string" };
  const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({ type: "object", properties, required });
  if (input.kind === "profileBullet") return object({ optimizedBullet: string });
  if (input.kind === "applicationAnswer") return object({ optimizedAnswer: string });
  if (input.kind === "coverLetter") return object({ title: string, companyName: string, outputMarkdown: string }, ["outputMarkdown"]);

  const idList = (entries: { id: string }[], max: number) =>
    ({ type: "array", items: entries.length ? { type: "string", enum: entries.map((e) => e.id) } : string, maxItems: max });
  const selected = {
    selectedExperienceIds: idList(input.profile.experience, 4),
    selectedProjectIds: idList(input.profile.projects, 2),
  };
  if (input.mode !== "bullets") return object({ ...selected, title: string, outputMarkdown: string }, [...Object.keys(selected), "outputMarkdown"]);

  // An exact count: small models asked for three bullets in prose often send one.
  const bulletsById = (entries: BulletEntry[]) =>
    object(Object.fromEntries(entries.map((e) => {
      const count = Math.min(e.bullets.length, TAILORED_BULLETS_PER_ENTRY);
      return [e.id, { type: "array", items: string, minItems: count, maxItems: count }];
    })));
  // Only the entries being rewritten; listing all of them had the model
  // rewrite every entry in the profile, which took minutes.
  const chosen = (entries: BulletEntry[], ids?: string[]) =>
    input.selectBest || !ids?.length ? entries : entries.filter((e) => ids.includes(e.id));
  return object({
    ...(input.selectBest ? selected : {}),
    experienceBulletsById: bulletsById(chosen(input.profile.experience, input.selectedExperienceIds)),
    projectBulletsById: bulletsById(chosen(input.profile.projects, input.selectedProjectIds)),
  });
}

/** Enough tokens for a full answer, and not enough to run on for minutes. */
export function aiOutputTokenLimit(input: OutputRequest, defaultMaxWords: number): number {
  if (input.kind === "profileBullet") return 400;
  if (input.kind !== "applicationAnswer") return 4096;
  const words = input.maxWords || (input.maxChars ? input.maxChars / 5 : defaultMaxWords);
  return Math.min(4096, Math.ceil(words * 2) + 150);
}

/**
 * Models sometimes return fewer bullets than an entry has. Rewrites line up with
 * the source by position, so the missing ones are the remaining source bullets;
 * without this a short reply silently deletes them from the resume.
 */
export function restoreMissingBullets(entries: BulletEntry[], bulletsById: Record<string, string[]>) {
  for (const [id, rewritten] of Object.entries(bulletsById)) {
    const source = entries.find((e) => e.id === id)?.bullets.slice(0, TAILORED_BULLETS_PER_ENTRY) ?? [];
    bulletsById[id] = [...rewritten.slice(0, source.length), ...source.slice(rewritten.length)];
  }
}
