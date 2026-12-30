/**
 * Self-contained sample data for the marketing landing page's interactive
 * example. Deliberately not real workspace data — the page says so
 * ("Sample data · No account required") and nothing here touches the real
 * profile/document/AI-generation pipeline.
 */
export const profile = {
  name: "Alex Morgan",
  role: "Product Designer",
  location: "Brooklyn, NY",
  email: "alex@example.com",
  experience:
    "Product Designer at Forma · 2022 – Present\nI redesigned onboarding. Activation went up 24%. I also worked with developers on a component library.",
  projects:
    "Atlas · Built a library of 38 accessible components in Figma with two front-end engineers.",
  education: "BFA in Interaction Design · School of Visual Arts, 2022",
  skills: "Figma, Prototyping, Design systems, User research",
};
export type Profile = typeof profile;

export type Job = { company: string; role: string; location: string; description: string };

export const jobs: Job[] = [
  {
    company: "Linear",
    role: "Product Designer",
    location: "Remote",
    description:
      "Own onboarding and activation for new workspaces. Collaborate with engineering to build intuitive, accessible workflows.",
  },
  {
    company: "Figma",
    role: "Design Systems Designer",
    location: "San Francisco, CA",
    description:
      "Maintain a shared component library. Partner with engineering to define accessible patterns and document them.",
  },
];

export type DocKind = "Résumé" | "Cover letter";

/** Fixture adapter standing in for real model output in this demo panel only. */
export function draft(person: Profile, job: Job, kind: DocKind) {
  const library = /library|system/i.test(job.role + " " + job.description);
  const source = library ? person.projects : person.experience;
  const focus = library ? "Design systems" : "Onboarding";
  const example = library ? source === profile.projects : source === profile.experience;
  const after = example
    ? library
      ? "Partnered with two front-end engineers to build 38 accessible Figma components for Atlas."
      : "Redesigned onboarding at Forma, increasing activation by 24%."
    : source;
  const sentence =
    kind === "Résumé"
      ? after
      : `I'd bring my experience to the ${job.role} team at ${job.company}. ${
          example
            ? library
              ? "On Atlas, I worked with two engineers to build a library of 38 accessible Figma components."
              : "At Forma, I redesigned onboarding and increased activation by 24%."
            : source
        }`;
  return { source, sentence, focus: example ? focus : "Selected work" };
}
