# Tailr

A Next.js 16 / React 19 application for maintaining a profile, tailoring application documents, and exporting resumes. Authentication uses Auth.js v5 with Drizzle and Postgres. Styling uses Tailwind v4.

Personal workspaces use browser IndexedDB by default. The zero-budget deployment keeps cloud document storage disabled and uses Postgres for accounts. Settings provides encrypted backups and an explicit optional cloud-workspace mode. AI and PDF requests still involve server processing; see the privacy boundaries in [DEPLOYMENT.md](DEPLOYMENT.md).

## Local development

To run Tailr on your own computer with your data kept there, follow
[docs/LOCAL_SETUP.md](docs/LOCAL_SETUP.md): database, storage modes, fully local
AI with Ollama, the Chrome extension, backups and troubleshooting.

```sh
npm install
cp .env.example .env.local
# Configure DATABASE_URL and a generated AUTH_SECRET in .env.local.
# Reuse the existing local Postgres server if available.
npm run db:push
node node_modules/node-latex-compiler/scripts/download-tectonic.js
node scripts/warm-latex.mjs
npm run dev
```

`db:push` is for local schema synchronization. Deployment uses checked-in migrations against a fresh database or a deliberately baselined migration history. Do not point a new deployment at an existing database initialized by `db:push` without reviewing that history.

`npm install` does not fetch the Tectonic binary `node-latex-compiler` needs — without it, PDF export fails closed with "LaTeX compiler is unavailable." The `download-tectonic.js` step above fetches it for the current platform; `warm-latex.mjs` then populates its package cache (first run only, can take several minutes — it downloads TeX packages over the network once, then the isolated compiler runs `--only-cached` for every real request afterward). Skipping either step leaves PDF export broken with no further warning in the UI beyond the error banner on the resume page.

For production output locally:

```sh
npm run build
npm run start
```

`npm run start` loads local environment values at runtime and runs standalone output with its static assets. Docker startup additionally applies migrations before serving traffic.

## Verification

```sh
npm run lint
npm run typecheck
npm run test:e2e
```

Signed-in workspaces are saved with the account (`NEXT_PUBLIC_CLOUD_WORKSPACES_ENABLED`, on by default); `tests/e2e/local-first.spec.ts` covers moving a browser's old workspace into the account, backups, and keys staying on the device. Live-provider checks are opt-in. See [test instructions](tests/e2e/README.md) and the [privacy/deployment audit](tests/PRIVACY-DEPLOYMENT-AUDIT.md).

## Free deployment

Step by step: [docs/DEPLOY_RENDER.md](docs/DEPLOY_RENDER.md) (Render web service + Neon Postgres, both free).

The prepared configuration uses a Render Free Docker service and Neon Free Postgres. No paid resources are declared. Render and Neon accounts must be connected before live provisioning, and free tiers have sleep/usage limits.

See [deployment setup and release checks](DEPLOYMENT.md), [Dockerfile](Dockerfile), and [Render blueprint](render.yaml). The Chrome extension lives in `chrome-extension/`; Connect & Sync reads a saved device workspace from an open signed-in app tab. Installing it locally or publishing it to the Chrome Web Store: [docs/CHROME_EXTENSION.md](docs/CHROME_EXTENSION.md).
