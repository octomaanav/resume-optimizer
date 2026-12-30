# Job discovery and application queue

Implemented locally; no employer applications submitted, no deployment or Git push.

## Entry points and workflow

- Sidebar **Find jobs** (`/jobs`), also linked from **Applications**.
- Requires device storage. Public postings, preferences and skips use `settings.jobDiscovery` in the existing account-scoped IndexedDB workspace and encrypted backup format. No database migration.
- Default boards: Cloudflare, Datadog and MongoDB on Greenhouse. Change up to six employer identifiers (`greenhouse:board:Company` or `lever:board:Company`). These are public board tokens, not arbitrary URLs or credentials.
- Refresh fetches public employer feeds; the browser sends only board identifiers/company display names. Skills/profile/location preferences are never sent to the discovery endpoint. Exact skill overlap (including project technologies) is computed locally with visible reasons. This is not an ATS or hiring eligibility score.
- Role/location filters accept comma-separated alternatives, plus a remote-location filter. Remote labels are not work authorization or country eligibility verification.
- Review the next matching role; skip/restore, save, open employer, or tailor a linked resume using the existing optimizer with the JD preloaded. A repeated tailor action reopens the linked resume.
- Open employer uses a normal external link. On the employer site, use the existing Chrome extension's Connect & Sync and Autofill; review answers and submit individually on that site. Queue actions never submit employer forms.
- Mark Applied only after checking the explicit submission-confirmation box. The existing tracker retains status/date, resume link and timeline. Extension submit events now record an unconfirmed note; they cannot prove that an employer accepted a form. Extension deduplication also finds queue/manual entries by normalized job URL.

## Freshness, bounds and failure behavior

- Roles absent from a successfully refreshed employer feed become closed. A failed feed marks cached roles unverified; neither enters the active queue. Cached roles older than 24 hours require refresh.
- Provider endpoints and HTTPS application-link domains are fixed. Application links include the two default boards’ official employer hosts (`careers.datadoghq.com` and `www.mongodb.com`); an unsupported or partially parsed feed is unverified rather than silently interpreted as an empty/closed board. Reject URL/path board injection, redirects, credentials in links, unsupported providers, extra request fields and unauthenticated requests.
- At most six feeds, two at a time; 12-second timeout per feed; 20 MB response limit and 2,000 input postings per feed. Cloudflare's actual feed exceeded the initial 8 MB limit; the bounded limit was corrected after live verification.
- Persist at most 500 roles and 4 MB of job JSON; prioritize current postings and local skill overlap, deduplicate normalized URLs. Descriptions have an 8,000-character limit. The employer website remains authoritative for full requirements; this is a bounded source-specific queue, not a comprehensive job search engine.
- Employer HTML is converted to plain text and rendered as React text, never executable HTML. Job content remains untrusted when handed to existing tailoring flows.

## Validation

`E2E_BASE_URL=http://localhost:3000 LIVE_JOB_FEED=1 npx dotenv -e .env.local -- playwright test tests/e2e/job-discovery.spec.ts tests/e2e/extension-boundaries.spec.ts`

Eight tests passed: source/URL rejection, normalization, deduplication, cache byte bounds, skill boundaries, failed-vs-closed reconciliation, encrypted backup roundtrip, submit-event confirmation semantics, browser queue persistence/filtering, JD handoff to resume optimizer, confirmed tracker timeline, 375px layout, endpoint authentication/input validation, live feed, extension originating-tab boundary and untrusted-site profile isolation. Tests use a synthetic account and mocked job content; live check only reads a public employer feed.

Live reads: Cloudflare 504 postings (~9 MB), Datadog 382 (~4.8 MB), MongoDB 417 (~4.8 MB); Cloudflare also verified through authenticated `/api/jobs`. Counts are observations at audit time, not a promise of current availability.

Lint, TypeScript and `git diff --check` passed. Production build compiled all routes; the first build stopped after generation with a Next.js dependency security reminder, and the retry passed (exit 0) with that warning. `npm audit --omit=dev` reports one moderate direct Next.js dependency finding (16.4.3, advisory ranges through 16.4.4; fix available). A Next.js security upgrade is recommended before deployment. Dependency versions were not changed by this feature. Existing Node `module.register()` deprecation warnings are nonfatal.

Provider references: https://docs.greenhouse.io/job-board.html and https://github.com/lever/postings-api .

## Local handoff — November 23, 2026

- Queue implementation committed on `feature/applications-tracker` (`14663b3`).
- Default-board handoff verification found that Datadog and MongoDB publish official employer-hosted application links. Added those two specific HTTPS hosts to the application-link allowlist; unsupported/partially parsed feeds now fail verification rather than falsely closing cached postings.
- Re-ran eight queue/extension tests, lint, TypeScript and whitespace checks successfully.
- Authenticated browser refresh of the default sources returned Cloudflare 504, Datadog 383, MongoDB 421 usable postings, with no feed errors; queue remained usable after reload. Counts are live observations only.
- Started local TailR at `http://localhost:3000/jobs`. Anonymous visitors redirect to `/login?next=%2Fjobs`; synthetic account sign-in and local persistence verified without inspecting private user profile values. The test browser/account is isolated from the user's browser workspace; the user should sign in with their own account and refresh postings.
- No push, deployment, or employer submission performed. The existing Next.js dependency security warning remains documented above.

## Dependency re-check — December 1, 2026

- Installed/locked `next` is 16.4.3. `npm audit --omit=dev` now reports 2 moderate findings: `next` (7 advisories, all ranged `<=16.4.4`: GHSA-mfr8-8qww-v76h, GHSA-vc7v-qv4w-wrv8, GHSA-7qx7-33qx-rqx2, GHSA-f3mh-rxg3-f5g2, GHSA-pc58-hwjq-p385, GHSA-rhh4-g77r-r9qj, GHSA-vvgp-ww4w-46vf) and `next-auth`, flagged only because it depends on the vulnerable `next`.
- Patch releases 16.4.5 and 16.4.6 are published and sit outside every advisory range, so a `next`/`eslint-config-next` bump to `^16.4.6` is a patch-level fix. `npm audit fix --force` instead proposes `next-auth@3.29.10` (a breaking major downgrade from 5.0.0-beta.32) — do not use it.
- Not upgraded in this pass: the audit worktree shares a read-only `node_modules` with other workers on a nearly full disk, so the new version could not be installed and verified with build/lint/typecheck. Apply the 16.4.6 patch bump in a worktree with its own install and re-run build, lint, typecheck and e2e before deployment.
