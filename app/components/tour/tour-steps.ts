/**
 * The product tour's chapters, in the order a new user needs them: what goes
 * in (profile, résumé, saved answers), what comes out (tailoring), and the
 * tools that apply for you (jobs, extension, AI apps). Each `scene` names an
 * animated demo in tour-scenes.tsx; `href` is where "Try it" goes.
 */
export type TourSceneId =
  | "welcome"
  | "profile"
  | "resume"
  | "answers"
  | "tailor"
  | "jobs"
  | "extension"
  | "ai-apps"
  | "settings";

export type TourStep = {
  scene: TourSceneId;
  eyebrow: string;
  title: string;
  body: string;
  /** Short how-to bullets under the body. */
  points: string[];
  /** Where the feature lives, as it reads in the sidebar. */
  where?: string;
  href?: string;
  cta?: string;
  external?: boolean;
};

export const TOUR_STEPS: TourStep[] = [
  {
    scene: "welcome",
    eyebrow: "Welcome to Tailr",
    title: "One profile, every application",
    body: "You write down your experience once. Tailr turns it into a résumé, cover letter or answer that fits each job, and never makes anything up.",
    points: [
      "Fill in your profile: your jobs, projects, education and skills.",
      "Paste a job posting to tailor your documents to it.",
      "Apply from Chrome with the extension, or let an AI app do it.",
    ],
  },
  {
    scene: "profile",
    eyebrow: "Step 1 · Your material",
    title: "Start with your profile",
    body: "Your profile is the source for everything Tailr writes: your jobs, projects, education and skills. Fill it in once and every document is built from it.",
    points: [
      "Add every job and project, even the ones you leave off most résumés.",
      "Bullets can be rough; the rewrite button tidies them up.",
      "Tailored documents only use facts that are in here.",
    ],
    where: "Your material › Profile",
    href: "/profile",
    cta: "Open Profile",
  },
  {
    scene: "resume",
    eyebrow: "Step 2 · Your material",
    title: "Build a base résumé",
    body: "Pick a template and choose which entries to show. Your base résumé stays as it is; tailoring makes a separate copy for each job.",
    points: [
      "Four templates, always fitted to one page. Or upload a PDF you already have.",
      "Customize the wording for one résumé without changing your profile.",
      "Mark one as primary. The extension attaches it when you autofill.",
    ],
    where: "Your material › Resume",
    href: "/resume-builder",
    cta: "Open Resume",
  },
  {
    scene: "answers",
    eyebrow: "Step 3 · Your material",
    title: "Save answers you'll reuse",
    body: "Application forms ask the same questions again and again. Save an answer once and Tailr fills it in on every form that asks.",
    points: [
      "Work authorization, notice period, salary, links, self-ID questions.",
      "Long answers such as “Tell us about a project you're proud of”.",
      "Cover letters you can reuse live under Documents.",
    ],
    where: "Your material › Saved answers",
    href: "/application-questions",
    cta: "Open Saved answers",
  },
  {
    scene: "tailor",
    eyebrow: "Step 4 · Apply",
    title: "Tailor for a job in seconds",
    body: "Paste a job posting. Tailr finds the keywords it asks for, picks your experience that fits best and rewrites the bullets to match.",
    points: [
      "See which keywords you match and which ones you're missing.",
      "Every rewrite is checked against your profile, so no invented numbers.",
      "Make a résumé, cover letter or answer from the same posting.",
    ],
    where: "Apply › Tailor",
    href: "/optimize",
    cta: "Tailor for a job",
  },
  {
    scene: "jobs",
    eyebrow: "Step 5 · Apply",
    title: "Find jobs and track them",
    body: "Find jobs pulls openings from companies' public job boards and ranks them by how well they match you. Applications tracks each one from saved to offer.",
    points: [
      "Add the company boards you care about; new roles show up ranked.",
      "Update each job's status as it moves from applied to interview to offer.",
      "Applications you send with the extension are logged here for you.",
    ],
    where: "Apply › Find jobs, Applications",
    href: "/jobs",
    cta: "Find jobs",
  },
  {
    scene: "extension",
    eyebrow: "Step 6 · On any job page",
    title: "Autofill forms with the extension",
    body: "The Chrome extension opens a sidebar next to the application. Click Autofill and it fills in your details, work history and saved answers, and attaches your résumé.",
    points: [
      "Works on Workday, Greenhouse, Lever, Ashby and most other forms.",
      "Shows where each answer came from, so you can check it.",
      "It never submits. You review the form and click Submit yourself.",
    ],
    where: "Sidebar › Get the extension",
    href: undefined,
    cta: "Add to Chrome",
    external: true,
  },
  {
    scene: "ai-apps",
    eyebrow: "Step 7 · Optional",
    title: "Let Claude or ChatGPT do the legwork",
    body: "Connect an AI app and ask it in plain words: find jobs that fit, fill in the forms, tailor a résumé for each one. It uses your Tailr profile, so it sticks to your real experience.",
    points: [
      "claude.ai or ChatGPT: add Tailr as a custom connector.",
      "Claude Desktop, Claude Code or Cursor: one command in the extension's Settings → AI apps.",
      "Try asking it to “find 5 backend jobs and prepare the applications”.",
    ],
    where: "Settings › AI apps & MCP",
    href: "/settings#mcp",
    cta: "Connect an AI app",
  },
  {
    scene: "settings",
    eyebrow: "Last step",
    title: "Pick the AI that writes for you",
    body: "Tailr writes with an AI provider you choose: Gemini, Claude, OpenAI, Groq, a free model on your own computer (Ollama) and more. Add your key once.",
    points: [
      "Your API key stays in this browser. It is never saved to your account.",
      "Several providers have free tiers, so you can start at no cost.",
      "Reopen this tour any time from Tour in the top bar.",
    ],
    where: "Settings › AI provider",
    href: "/settings",
    cta: "Choose a provider",
  },
];
