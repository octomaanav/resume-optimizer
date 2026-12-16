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
`/login`; public paths are `/`, `/login`, `/signup`, `/api/*`, `/_next/*`.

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
- Guests (no session) get defaults — `WorkspaceProvider` falls back gracefully.
- `app/lib/use-hydrated-storage.ts` provides React hooks
  (`useHydratedResumes`, `useHydratedCoverLetters`, `useWorkspaceOptimizations`,
  …) that read from the workspace context.

### AI integration

- Single API route at `app/api/ai/generate/route.ts` handles all AI generation (resume, cover letter, Q&A, profile bullet rewriting).
- Supports Google Gemini (API key) or local Ollama. Provider choice + credentials sent via request headers (`x-ai-provider`, `x-gemini-api-key`, `x-ollama-*`), built by `buildAiHeaders()` in `app/lib/ai-client.ts`.

### Resume rendering

- Four built-in LaTeX templates (`jake`, `modern`, `compact`, `classic`) live in
  `app/lib/resume-templates/`; the registry there drives the schema enum, the
  picker and the PDF routes. `latexMode: "custom"` uses hand-written `.tex`
  instead, seeded from `BLANK_LATEX_STARTER`.
- `manualOrder` on a resume makes `defaults.experienceIds`/`projectIds` order
  authoritative; otherwise rows sort newest-first by date.
- Per-resume overrides (`ResumeOverrides` in `document-schemas.ts`) allow customizing text for a specific resume without editing the global profile.
- Subset selection: resumes can include only specific experience/project entries from the profile (`subsetEnabled` + ID lists).
- PDF compilation via `node-latex-compiler` at `/api/latex/pdf`.

### Navigation

- Floating bottom dock in `app/app-shell.tsx`: Home, Profile, Resume, Documents, Q&A, Optimize, Settings. Labels hide below `sm`. Shared layout primitives are in `app/components/ui`.

### Key conventions

- All Zod schemas live in `app/lib/document-schemas.ts` and `app/lib/profile-model.ts`. Use `z.parse()` for validation.
- `app/lib/storage.ts` is deprecated — it re-exports from `document-schemas.ts`.
- Env vars load from `.env.local`; `app/.env` is also merged by `next.config.ts`.
- Tunables (answer length, context budget, model candidates, Ollama defaults)
  live in `app/lib/ai-config.ts` and `app/lib/constants.ts`, not inline at call
  sites. Add new knobs there and document them in `.env.example`.
