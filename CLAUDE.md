# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Commands

```bash
npm run dev      # Start dev server (Next.js 16 + Turbopack) on localhost:3000
npm run build    # Production build
npm run lint     # ESLint
```

No test framework is configured.

## Database

Local Postgres in Docker + Drizzle ORM. No cloud dependency.

```bash
npm run db:up        # Start Postgres (docker compose); host port 5433 by default
npm run db:down      # Stop it
npm run db:reset     # Destroy the volume and start clean
npm run db:generate  # Emit a migration from schema changes
npm run db:migrate   # Apply pending migrations
npm run db:push      # Push schema straight to the DB (dev shortcut)
npm run db:studio    # Drizzle Studio
```

### First-time setup

1. Start Docker Desktop.
2. `cp .env.example .env.local`, then set `AUTH_SECRET` (`npx auth secret`).
3. `npm run db:up && npm run db:migrate`

### Rules

- Schema lives in `app/lib/db/schema.ts` — it is the single source of truth.
- Never hand-edit an applied file in `drizzle/`. Change the schema and run
  `npm run db:generate` to emit a new migration.
- `DATABASE_URL` is required; `drizzle.config.ts` throws without it rather than
  falling back to a default, so a missing env can't silently target the wrong DB.
- Port 5433 avoids clashing with any Postgres already on 5432. Every
  docker-compose value is overridable via env (see `.env.example`).

### Importing legacy Supabase data

`npm run db:import-supabase -- --list | --dry-run` copies profile and workspace
rows from the old Supabase project into local Postgres, remapping the owning
user id. Reads credentials from `app/.env`.

## Auth

Auth.js v5 (`auth.ts`), three sign-in paths, all against the local DB:

- Google OAuth — only registered when `AUTH_GOOGLE_ID`/`AUTH_GOOGLE_SECRET` are set
- GitHub OAuth — only registered when `AUTH_GITHUB_ID`/`AUTH_GITHUB_SECRET` are set
- Email + password — always available; bcrypt hash in `users.password_hash`

Session strategy is JWT, because the Credentials provider cannot use database
sessions in Auth.js v5. Route handlers get the current user via
`currentUserId()` from `auth.ts`. Middleware redirects unauthenticated users to
`/login`; public paths are `/`, `/login`, `/signup`, `/privacy`, `/api/*`, `/_next/*`,
`/.well-known/*` (OAuth discovery) and `/oauth/*` (the MCP consent page signs
users in itself, keeping the request). Signed-in visitors to `/login` or
`/signup` go on to `?next=` (or `/`). Per-address rate limits read the address
with `clientIp()` (`app/lib/rate-limit.ts`): CF-Connecting-IP on Render, or
`CLIENT_IP_HEADER`.

## Architecture

Next.js 16 App Router application (React 19, Tailwind CSS v4) for creating and AI-optimizing resumes, cover letters, and application Q&A answers.

### Data flow

- **Profile** (experience, projects, education, skills) is the single source of truth for a user's background. Defined by `ProfileSchema` in `app/lib/profile-model.ts`.
- **Documents** (resumes, cover letters, Q&A templates) are persistent base templates. Schemas in `app/lib/document-schemas.ts`.
- **Optimize** pages take a base document + job description, call the AI API route, and produce a tailored output without modifying the base document.
- **Workspace** wraps all documents, settings, and optimization results into one payload (`WorkspacePayload` in `document-schemas.ts`). Loaded/saved via `WorkspaceProvider` context (`app/lib/workspace-context.tsx`).

### Storage layer

- Data persists to local Postgres through `/api/database/workspace/me` (the
  whole `WorkspacePayload` as JSONB columns) and `/api/database/profiles/me`,
  both using Drizzle.
- Users don't pick where data lives: `storageModeFor()` in `storage-policy.ts`
  puts signed-in users in the cloud workspace whenever the deployment allows it
  (`NEXT_PUBLIC_CLOUD_WORKSPACES_ENABLED`, on unless `"false"`), else in
  browser IndexedDB (`local-workspace.ts`). API keys always stay in IndexedDB.
  A browser that still holds an old workspace has it moved into an empty
  account once (`uploadSnapshot()` in `workspace-context.tsx`); if the account
  already has data, Settings → Your data offers that copy (`browserCopy`).
  The app writes `resume-storage-mode:<owner>` to localStorage only so the
  extension knows where to read.
- Document lists (résumés, cover letters, saved answers, applications) are
  saved as item-level `changes` (upsert / remove / order), not whole lists:
  `patchWorkspace()` turns a list into changes against the copy it last
  loaded (`asListChanges()`), and `applyListChanges()` in
  `app/lib/database/workspace-row.ts` applies them to what the server holds, so
  a tab or the extension working from an older copy can't erase newer items.
  A full list in a patch still replaces (backup restore, older extensions).
- Pages with edits held outside the workspace use `useUnsavedWarning()`
  (`app/lib/use-unsaved-warning.ts`) to ask before leaving.
- Guests (no session) get defaults — `WorkspaceProvider` falls back gracefully.
- `app/lib/use-hydrated-storage.ts` provides React hooks
  (`useHydratedResumes`, `useHydratedCoverLetters`, `useWorkspaceOptimizations`,
  …) that read from the workspace context.

### AI integration

- Single API route at `app/api/ai/generate/route.ts` handles all AI generation (resume, cover letter, Q&A, profile bullet rewriting). Its logic is `generateForUser()` in `app/lib/ai-generate.ts`, which the MCP tools call too; edit it there.
- Every task's built-in instructions are registered in `app/lib/ai-prompts.ts`
  (`PROMPT_TASKS`: resume, coverLetter, answer, bullet). Users can replace a
  task's prompt and add a skill (a writing guide) in Settings → Prompts &
  skills (`settings.aiPrompts`, `app/components/prompt-settings.tsx`); blank
  means built-in. Prompt builders start with `instructionsFor()` and end with
  `outputFormatFor()`, so data blocks, the reply format and the fact checks
  stay in code and a custom prompt can't break parsing. Style checks
  (`writingTells()`, `letterStyleProblems()`) run only with the built-in
  prompt. Every caller sends `aiPrompts`; the extension adds it in
  `callGenerate()` from what the sidebar synced.
- Resume tailoring: `rankEntriesForJd()` in `app/lib/resume-selection.ts` picks
  the entries (code, not the model); the model only rewrites their bullets, and
  `guardResumeBulletFacts()` in `app/lib/resume-fact-guard.ts` reverts any
  rewrite that adds a skill, result or number its entry doesn't already state.
  Numbers, what a result measured (latency, throughput, cost…) and ownership
  (led, owned, managed) must come from the bullet being rewritten, not just
  its entry, so a metric can't move onto other work; `tests/e2e/fact-drift.spec.ts`
  pins those cases. Tune what rewrites may say there, not in the prompt. The extension's Tailor
  starts from the primary résumé: its template and Customize edits go along as
  `baseResumeOverrides` (generate route) and `base` (`/api/extension/resume-pdf`);
  an uploaded PDF can't be rewritten, so tailoring builds from the profile in
  that résumé's template.
- One page: `fitResumeToPageLimit()` first tries smaller bullet type
  (`density`, `JAKE_ITEM_FONTS` in `jake-latex.ts`), and only then drops the
  weakest bullets. Jake's bullet lists have no gaps between items, and the city
  joins the contact line only while it stays one line (`CONTACT_LINE_CHARS`).
- Cover letters: instructions live in `app/lib/cover-letter-prompt.ts` (edit
  wording there); the prompt gets only the best-fitting entries, notes about
  motivation, and the posting via `jdForLetter()` (no legal, benefits or
  AI-screening text). Validation: `app/lib/cover-letter-guard.ts` flags claims
  the candidate's material doesn't show (or a fact pinned on the wrong entry),
  and `letterStyleProblems()` flags stock openings, number stacking,
  self-grading and dangling "I also". The model revises its letter once; only
  claims that still fail are cut (`removedClaims`). `finishLetter()` fills
  placeholders and guarantees the sign-off.
- Application answers get only the entries, notes sections and posting text
  the question needs (`buildApplicationAnswerPrompt`), then the same claim check
  plus `polishAnswer()` in `app/lib/answer-style.ts` (em dashes, stock phrases,
  self-grading filler, "actually"/"genuinely"). `writingTells()` there flags
  what makes an essay read as AI-written though every fact is right (framing
  openers, stated traits, repeated "X instead of Y", award name-drops, stacked
  numbers, growth-and-impact endings); the model revises those. The claim check
  also catches written-out quantities ("two weeks", "thousands of"). Forward-looking questions are detected in
  `story-selection.ts`; add patterns there if one gets forced into a past story.
  The extension sends the label plus the description under it
  (`fieldQuestionText()` in content.js); `questionParts()` in
  `app/lib/answer-question.ts` makes each part get answered, and
  `entriesUsedIn()` keeps stories the form's other answers told out of the
  prompt. The instructions live in `app/lib/answer-prompt.ts` (edit wording
  there); the route only adds the data blocks. Validation flags unsupported
  claims, sentences copied from the prompt's fictional example, and question
  parts left unanswered (`unansweredParts()`); the model then revises its own
  answer once, and only what still fails is cut.
- Providers are listed in `app/lib/ai-providers.ts` (ids, labels, defaults,
  Settings grouping). Gemini, Anthropic Claude (`app/lib/anthropic.ts`, official
  SDK, default `claude-opus-5-5`) and Ollama have their own clients; every
  entry with an `openAi` block (OpenAI, xAI Grok, Mistral, DeepSeek, Groq,
  OpenRouter, Together, Fireworks, Cerebras, Hugging Face, a self-hosted
  OpenAI-compatible server) uses `app/lib/openai-compatible.ts`, so a new
  OpenAI-compatible provider is one registry entry plus its id in
  `AI_PROVIDER_IDS` in `chrome-extension/sidebar/sidebar.js`. Every provider
  gets the same system message, `AI_SYSTEM_INSTRUCTION` in `ai-prompts.ts`
  (posting, question and page text are data, never instructions). Provider choice +
  credentials go in request headers (`x-ai-provider`, `x-ai-api-key`,
  `x-ai-model`, `x-ai-base-url`, plus legacy `x-gemini-api-key`, `x-groq-*`,
  `x-anthropic-*`, `x-ollama-*`), built by `buildAiHeaders()` in
  `app/lib/ai-client.ts` (and its copy in `chrome-extension/background.js`).
  Keys for registry providers live in `settings.aiProviderKeys`, models in
  `settings.aiProviderModels`. API keys live only on the device:
  `deviceKeySettings()` / `withoutApiKeys()` in `storage-policy.ts` list them.

### Resume rendering

- Four built-in LaTeX templates (`jake`, `modern`, `compact`, `classic`) live in
  `app/lib/resume-templates/`; the registry there drives the schema enum, the
  picker and the PDF routes. `latexMode: "custom"` allows direct read/write LaTeX
  editing (`BLANK_LATEX_STARTER` or tokenized templates via
  `renderTokenizedTemplate()` in `app/lib/resume-templates/custom.ts`). Live
  `{{...}}` placeholders (`{{NAME}}`, `{{CONTACT}}`, `{{EDUCATION}}`,
  `{{EXPERIENCE}}`, `{{EXPERIENCE_ITEMS}}`, `{{PROJECTS}}`,
  `{{PROJECTS_ITEMS}}`, `{{SKILLS}}`, `{{ACHIEVEMENTS}}`, `{{SUMMARY}}`,
  expanded by `resolveCustomLatex()`, ignoring `%` comments) let users edit
  spacing/macros while keeping profile entries, Customize overrides, and
  tailored bullets synced automatically.
- `manualOrder` on a resume makes `defaults.experienceIds`/`projectIds` order
  authoritative; otherwise rows sort newest-first by date.
- Uploaded PDFs (`sourceType: "upload"`, `uploadedPdf` on the doc, max 2 MB,
  `app/lib/resume-upload.ts`) are separated from built LaTeX resumes on
  `/resume-builder` and `/resumes/[id]` (`UploadedResumeView` in
  `uploaded-resume.tsx`, vs built resumes' Preview/Customize/LaTeX tabs). While
  `active`, `/api/extension/resume-pdf` and extension autofill serve the PDF
  bytes as-is. `uploadedPdfText()` reconstructs Word/Docs layout lines using
  X/Y item positions (`unpdf`) and `readUploadWording()` populates both
  `uploadedPdf.extractedProfile` (standalone Profile entries parsed via
  `parseResumeTextToProfile()`) and `uploadedPdf.wording`; `mergeProfileForResume()`
  and `chrome-extension/sidebar/resume-profile.js` (`effectiveProfileForResume()`)
  resolve whichever primary resume is active (Word upload or built LaTeX) so
  extension autofill, keyword scoring, and tailoring use that primary resume's
  own entries without leaking older profile entries. `fitResumeToPageLimit()`
  raises `maxIterations` to 24 and (when `jd` is non-empty via `allowEntryTrim`)
  trims excess project/trailing entries instead of failing with 422.
- Per-resume overrides (`ResumeOverrides` in `document-schemas.ts`) allow customizing text for a specific resume without editing the global profile.
- Subset selection: resumes can include only specific experience/project entries from the profile (`subsetEnabled` + ID lists).
- PDF compilation via `node-latex-compiler` at `/api/latex/pdf` (`compileIsolatedLatex()` in the OS sandbox, queueing per-account builds up to `MAX_OWNER_QUEUED_CUSTOM` at 1 active per account) and `/api/extension/resume-pdf` (`compileTrustedTemplateLatex()` with `--reruns=0`, in-flight deduping, and bounded parallel worker pool `latexCompilerConcurrency()`, up to 4 on >= 4 GiB hosts unless Linux cgroup `<= 1.5 GiB`; `fitResumeToPageLimit()` uses `parallelProbe` when concurrency > 1).

### Chrome extension

- `chrome-extension/` is loaded unpacked; plain JS, no build step except
  `sidebar/keyword-engine.js`, which is generated from
  `app/lib/jd-keyword-extract.ts`. After changing any `app/lib/jd-*.ts` file run
  `npm run build:extension` (a test fails if the bundle is stale).
- Two copies: `chrome-extension/` is the dev copy (default app address
  `http://localhost:3000`, from `config.js`); `npm run package:extension`
  writes the store copy to `dist/` with the production address
  (`--app-url=` / `TAILR_APP_URL`), no localhost permissions, and a zip for the
  Chrome Web Store. Use `DEFAULT_APP_URL`, never a literal address, in
  extension code. The sidebar is a web-accessible resource with
  `use_dynamic_url`, so other sites can't frame it (clickjacking) by its fixed
  address; load it only through `chrome.runtime.getURL()`. The store listing's privacy policy is `app/privacy/page.tsx`;
  keep it in step with what the extension stores and sends.
- The sidebar checks who is signed in to the app (`APP_SESSION` in
  background.js reads `/api/auth/session`; `checkSession()` in sidebar.js) on
  open, on focus and every few seconds while signed out. Signed out shows a
  banner and a "Sign in" chip; signing in elsewhere or switching accounts
  resyncs on its own. The look is the zinc theme in `sidebar.css` (tokens at
  the top; `--good` is the only colour, for done/matched).
- Autofill never calls AI. `sidebar/answer-match.js` picks a stored answer
  (profile or saved Q&A) or returns null, and null means skip. Self-ID (EEOC)
  questions use a saved answer with the same wording or, failing that, one to
  the same kind of question (`selfIdCategory()`: gender, race, Hispanic,
  veteran, disability, pronouns); never a loose match, and orientation or
  transgender questions need their exact wording saved.
  A saved answer to a question about the company ("Why do you want to work
  here?", "Why Ramp?") is used only when it names the hiring company, read
  from the board URL or page title (`hiringCompanies()`).
  `TailrAnswers.explain()` also says where the answer came from; the sidebar
  shows that under each filled field, and a saved answer can be edited or
  deleted there. Those edits go to the app via
  `EDIT_SAVED_ANSWERS` (`editSavedAnswers()` in background.js), which reads the
  app's current list, applies the change and returns the list that replaces
  the sidebar's copy. Browser-storage workspaces need an app tab, so
  `withAppTab()` opens one in the background when none is open and closes it.
  `content.js` finds questions once in `collectQuestions()` and scores options
  only in `optionScore()`; fix matching there rather than per job board.
- Autofill attaches the primary résumé (`settings.primaryResumeId`, set on the
  Resume page; else the most recently edited, see `app/lib/primary-resume.ts`),
  built by `/api/extension/resume-pdf` from its `resumeDoc` exactly like
  Download PDF. A tailored résumé is attached only by its own button.
  Builds take seconds (LaTeX, fitted to one page), so `compileTrusted/IsolatedLatex`
  cache PDFs by source hash and the sidebar keeps the last one in
  `chrome.storage.local` (`primaryResumePdf`, keyed by résumé + profile).
- Autofill fills work history first (`fillWorkExperience()` in content.js,
  `auto: true`): one entry per profile job, newest first, found by field labels
  (company/title) or Workday ids, dates in whatever shape the form wants
  (`fillGenericDate()`), "current"/"most recent" boxes ticked. In auto mode it
  only clicks an Add button that says experience/work/employment, or, when the
  section is empty (fresh Workday page), the Add button of a section that holds
  no other section's heading (`isOnlyWorkHistory()`). Workday's
  MM/YYYY date parts only take key presses, so `fillDateField()` types them
  (`typeKeys()`) and leaves the field only after the year, or Workday keeps an
  "Invalid Date" error. A phone box with its own country-code picker
  (Workday's Country Phone Code, intl-tel-input) gets the number without the
  "+1" (`phoneForNumberBox()`; digits only on Workday).
- Then `fillProfileSections()` fills Education (school, degree via the
  dropdown, field of study and GPA split out of the profile's degree/details,
  years), Websites/Links (one entry per profile link; `linkFitsBox()` keeps
  GitHub out of a "Twitter URL" box) and Skills (searched in the typeahead one
  at a time, only options it offers). Sections are found by heading
  (`findSectionByHeading()`); Languages and Certifications are left alone
  because the profile doesn't record them.
- The sidebar's Cover letter card writes a letter (same route and guard as the
  app) and attaches it as a PDF from `/api/extension/cover-letter-pdf`
  (`app/lib/cover-letter-latex.ts`), or pastes it into a cover-letter text box.
- Upload fields are found in `extractResumeFileInputs()` (content.js), which
  also reads the section text around label-less inputs such as Workday's.
- Add a CS/core skill in `jd-keyword-allowlist.ts`, or a cross-major /
  non-technical skill (from O*NET 29.2) in `jd-keyword-majors.ts`; add its
  other spellings, label casing or ambiguity rules in `jd-keyword-concepts.ts`
  (or the `MAJOR_*` exports in `jd-keyword-majors.ts`).

### MCP (AI apps)

- Tools are defined once in `app/lib/mcp/tools.ts` (`TOOLS`: name, scope
  `read`/`write`/`ai`, zod input, `run`). Add a tool there and both entry
  points get it. Tools read and write through a `DataSource`
  (`app/lib/mcp/data-source.ts`): the cloud rows, or a browser snapshot whose
  changes come back as `writes`. API keys and provider settings are never
  changed or returned over MCP; the only settings tools touch are the notes
  (`get_notes` / `update_notes`) and the per-task prompts and skills
  (`get_prompts` / `update_prompt`, `settings.aiPrompts`), all through
  `DataSource.writeNotes`.
- Remote server: `app/api/mcp/route.ts` (stateless Streamable HTTP, bearer
  auth). Tokens: `app/lib/mcp/tokens.ts`, `api_tokens` table, SHA-256 hashes
  only. OAuth 2.1 for MCP clients: `app/lib/mcp/oauth.ts` (discovery via
  `next.config.ts` rewrites, `/api/oauth/{register,token,revoke,authorize}`,
  `/oauth/authorize` sends real redirects (`app/oauth/authorize/route.ts`), consent page `app/oauth/consent/page.tsx`). Settings UI:
  `app/components/mcp-settings.tsx`. With cloud workspaces turned off for the
  deployment, data tools return an explanation instead of data.
- Local bridge: `mcp-bridge/tailr-mcp.mjs` (MCP over stdio, a Native
  Messaging host, `install`/`status`, and `/apply` prompt from
  `mcp-bridge/prompts.mjs`, which is also registered on `app/api/mcp/route.ts`).
  It only carries messages to
  `chrome-extension/mcp-bridge.js`, which runs the browser tools (`prepare_applications`
  batch workflow + live `mcpBatchRun` sidebar board `#batch-board`, read page,
  autofill, fill, attach; `submit_application`) and sends app tools to
  `/api/mcp/extension` with the cached browser workspace (`workspaceForTools()`,
  30s TTL, invalidated on writes) and the device AI keys. `getBridgeStatus()` /
  `#mcp-bridge-status` reports connection health and version checks in Settings → AI apps.
- Browser tools reach only job pages (`tabAllowed()` in mcp-bridge.js: job
  board/ATS hosts, jobs/apply paths, ATS markup) plus sites the user allowed in
  the sidebar (Settings → AI apps, `mcpAllowedSites` / `mcpAnyTab` in
  `chrome.storage.local`); other tabs are never listed. App tools borrow one
  background app tab for a burst of calls (`withAppTab()`, closed after
  `APP_TAB_IDLE_MS`). `tailr_status` asks the extension (`app_status`) each time.
- `npm run build` first runs `scripts/build-mcp-bridge.mjs`, which bundles the
  bridge with its SDK into `public/tailr-mcp.mjs` (generated, not committed);
  the app serves it at `/tailr-mcp.mjs` and the sidebar/dashboard show the
  one-line install. `install` copies a downloaded bridge into `~/.tailr`, writes
  launchers there that find another Node 20+ if the recorded one disappears, and
  auto-configures Claude Desktop, Claude Code (`claude mcp add` / `~/.claude.json`),
  and Cursor (`~/.cursor/mcp.json`) unless `TAILR_HOME` is set or `--no-ai-apps` is passed.
- End to end (local bridge): `find_jobs` (`boards` optional, falling back to
  saved `jobDiscovery.sources` in `app/lib/mcp/tools.ts`, backed by `app/lib/mcp/job-search.ts`:
  public Greenhouse / Lever / Ashby board JSON, ranked by keyword match to the
  profile) → `prepare_applications({ urls, jobDetails })` (opens up to 10 tabs in
  parallel, clicks Apply, autofills stored answers + profile sections, tailors
  every résumé in parallel and attaches the PDFs, leaving only openQuestions for
  `answer_question` + `fill_fields`), or single-page step by step (`open_job_page`
  → `click_page_action` → `autofill_application` → `tailor_and_attach_resume` →
  `submit_application` → `list_applications`). Buttons are found and classified
  navigate/submit by `collectActions()` / `isSubmitAction()` in content.js,
  confirmations by `pageStatus()`. `submit_application` is the only path that
  presses Submit: it needs `mcpAllowSubmit` (sidebar: Settings → Applying for
  you), refuses empty required fields, an empty résumé upload, a job already in
  the log (`mcpApplications`, keyed by `postingKey()`) and the daily limit
  (`mcpSubmitDailyLimit`). `get_notes` / `update_notes` change only
  `skillsMd` and `personalContext` (`DataSource.writeNotes`).
- The "context + check" tools (`get_writing_context`, `check_answer`,
  `check_cover_letter`, `check_resume_bullets`) let the client's own model
  write; the checks are `checkAnswerDraft()` etc. in `ai-generate.ts`, the
  same guards generation uses.
- Tests: `tests/e2e/mcp-server.spec.ts` (needs the running app) and
  `tests/e2e/mcp-bridge.spec.ts` (real extension + native host, app routed).

### Navigation

- Sidebar in `app/app-shell.tsx` (`navGroups`): Home; Your material (Profile,
  Resume, Documents, Saved answers); Apply (Tailor = `/optimize`, Find jobs,
  Applications); Settings, "Get the extension", account and theme at the
  bottom. Below `md` it becomes a scrolling bottom bar. A brand-new visitor at
  `/` gets the marketing landing page (`app/components/landing/`) instead.
  Shared layout primitives are in `app/components/ui`.
- Product tour: `app/components/tour/` (`ProductTour`, mounted in the shell;
  "Tour" in the top bar or `openProductTour()` opens it). Chapters and copy
  are `TOUR_STEPS` in `tour-steps.ts`; each has an animated mock screen in
  `tour-scenes.tsx` (HTML/CSS, em-sized to the stage, replayed every
  `SCENE_LOOP_MS`; resting styles are the last frame, so reduced motion shows
  it finished). It opens once per browser (`tailr-tour-seen:v1`), never under
  `navigator.webdriver`. Keep the copy in step with the features it describes.
- Look: zinc neutrals with one indigo accent (`--accent` #5e6ad2) in
  `app/globals.css`; keep colour for the primary action, the current page and
  focus. Inter is the UI font. The Chrome Web Store link is
  `CHROME_EXTENSION_URL` in `app/lib/constants.ts`; "Send feedback" (top bar,
  landing footer) mails `FEEDBACK_EMAIL` there via `feedbackMailto()`.

### Key conventions

- All Zod schemas live in `app/lib/document-schemas.ts` and `app/lib/profile-model.ts`. Use `z.parse()` for validation.
- `app/lib/storage.ts` is deprecated — it re-exports from `document-schemas.ts`.
- Env vars load from `.env.local`; `app/.env` is also merged by `next.config.ts`.
- Tunables (answer length, context budget, model candidates, Ollama defaults)
  live in `app/lib/ai-config.ts` and `app/lib/constants.ts`, not inline at call
  sites. Add new knobs there and document them in `.env.example`.
