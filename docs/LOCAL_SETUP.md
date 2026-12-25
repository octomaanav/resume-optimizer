# Running Tailr locally, with your data on your own machine

This guide sets up Tailr on one computer so that your profile, résumés, cover
letters and saved answers never leave it. The only things that can go out are
AI requests (unless you use Ollama) and a one-time download of LaTeX packages
for PDF export. Both are covered below.

## Where your data lives

| What | Where it's stored when you run locally |
| --- | --- |
| Your account (email, password hash) | Postgres in a Docker container on your machine |
| Profile, résumés, cover letters, Q&A, settings | Your browser (IndexedDB) by default, or the same local Postgres if you choose (see [Choose where your workspace is saved](#choose-where-your-workspace-is-saved)) |
| AI provider API keys you enter in Settings | Your browser only. They are never written to the database or included in backups |
| Uploaded résumé PDFs | Inside the résumé, so wherever your workspace is saved |
| Generated PDFs | Built in a temporary folder by the local server, then deleted |
| Chrome extension data | The extension's own storage in your Chrome profile |

Nothing is sent to a hosted Tailr server, because there isn't one: the app,
the database and the PDF builder all run on your computer.

## What you need

- **Node.js 20 or newer** (tested on 22 and 24) and npm.
- **Docker Desktop** (macOS/Windows) or Docker Engine (Linux), for Postgres.
  You can use a Postgres you already run instead; see [Using your own Postgres](#using-your-own-postgres).
- **macOS or Linux.** PDF export runs the LaTeX compiler inside an OS sandbox
  and refuses to run without one:
  - macOS: built in (`sandbox-exec`), nothing to install.
  - Linux: install bubblewrap (`sudo apt install bubblewrap` or your distro's equivalent).
  - Windows: use WSL2 with bubblewrap installed.
- **Google Chrome**, if you want the autofill extension.
- **Ollama** (optional), if you want AI to run on your machine too.

## First-time setup

### 1. Get the code and install dependencies

```sh
git clone <repository-url> tailr
cd tailr
npm install
```

### 2. Create your environment file

```sh
cp .env.example .env.local
```

Open `.env.local` and set `AUTH_SECRET` to a random value. Generate one with:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Leave the rest as it is for now. The defaults already point at the local
database from the next step:

```sh
DATABASE_URL="postgresql://resume:resume_local_dev@localhost:5433/resume_optimizer"
AUTH_URL=http://localhost:3000
```

Leave `AUTH_GOOGLE_*` and `AUTH_GITHUB_*` empty. You'll sign in with email
and password, which works offline and needs no outside account.

`.env.local` is ignored by git. Don't commit it.

### 3. Start the database

Make sure Docker is running, then:

```sh
npm run db:up        # starts Postgres on port 5433
npm run db:migrate   # creates the tables
```

Port 5433 is used so it never clashes with a Postgres already on 5432. The
data lives in a Docker volume named `pgdata`, so it survives restarts.

### 4. Start the app

```sh
npm run dev
```

Open <http://localhost:3000>, choose **Sign up**, and create an account. This
account exists only in your local database.

That's it: fill in your profile and start using the app.

## Choose where your workspace is saved

There are two ways to keep your workspace local. Both stay on your machine;
pick one.

### Option A: in your browser (the default)

With the defaults in `.env.local`, your workspace is saved in the browser's
IndexedDB, separately for each account. The database only holds your login.

```sh
NEXT_PUBLIC_CLOUD_WORKSPACES_ENABLED=false
NEXT_PUBLIC_DEFAULT_STORAGE=local
```

Things to know:

- Clearing your browser's site data for `localhost:3000` deletes your workspace.
  In **Settings → Your data & backups**, click **Protect device storage** to
  ask the browser not to evict it, and keep an encrypted backup (below).
- The workspace belongs to that browser profile. Another browser, or another
  computer, won't see it unless you restore a backup there.
- IndexedDB isn't encrypted. Anyone who can use your browser profile can read it.

### Option B: in the local Postgres database

If you'd rather keep everything in the database (easier to back up, shared by
every browser on this computer), set:

```sh
NEXT_PUBLIC_CLOUD_WORKSPACES_ENABLED=true
NEXT_PUBLIC_DEFAULT_STORAGE=cloud
```

"Cloud" here only means "the server's database". With the default
`DATABASE_URL`, that database is the Docker container on your machine.

These two settings are built into the browser code, so **restart
`npm run dev`** after changing them (for `npm run build`, rebuild).

Once database storage is enabled, **Settings → Your data & backups** has
**Open cloud workspace** and **Use device storage** buttons. Your choice is
remembered per account in this browser, and it overrides the default above.

The two workspaces are separate. Switching never copies, merges or uploads
anything, so a newly opened database workspace starts empty. Encrypted backups
can only be restored into device storage, so there's no one-click way to move
browser data into the database: decide on Option B before you fill in your
profile, or re-enter it. Moving the other way (database to browser) works:
open the database workspace, export a backup, switch to device storage, and
restore it.

## AI: hosted provider or fully local

Writing tailored bullets, cover letters and answers needs an AI model. You
have two choices.

### Fully local with Ollama (nothing leaves your computer)

1. Install Ollama from <https://ollama.com> and start it (`ollama serve`, or open the app).
2. Download a model:

   ```sh
   ollama pull llama3.1
   ```

3. In `.env.local`, keep:

   ```sh
   OLLAMA_HOST=http://localhost:11434
   OLLAMA_MODEL=llama3.1
   ALLOW_OLLAMA=true
   ```

4. In the app, open **Settings → AI provider** and choose Ollama.

Larger models write better but need more memory; a 7–8B model is a reasonable
start on a laptop. Expect each generation to take longer than a hosted model.

### A hosted provider (Gemini, Claude, OpenAI, Groq and others)

Choose the provider in **Settings → AI provider** and paste your own API key
there. The key stays in your browser.

When you generate something, the local server sends the relevant parts of your
profile and the job posting to that provider. That's the one point where your
data leaves your machine, and the provider's own retention policy applies.

You can also put a key in `.env.local` (for example `GEMINI_API_KEY`,
`ANTHROPIC_API_KEY` or `GROQ_API_KEY`) to use it as a default for every
account on this install. Restart `npm run dev` after editing `.env.local`.

## PDF export

Résumés and cover letters are typeset with LaTeX (Tectonic, bundled through
`node-latex-compiler`). The first export downloads the LaTeX packages it needs.
Only package names are requested; your document is never sent.

The packages are cached in `~/Library/Caches/Tectonic` (macOS) or
`~/.cache/Tectonic` (Linux). After the first export, PDF builds work offline.
To make that first download happen right away, export any résumé once after
setup.

## The Chrome extension (autofill and tailoring on job sites)

1. Open `chrome://extensions`, turn on **Developer mode**, click **Load
   unpacked** and choose the `chrome-extension/` folder from this repository.
2. Open the Tailr app at <http://localhost:3000> in a tab and sign in.
3. Open the extension's side panel, go to its settings and set **Web app
   address** to `http://localhost:3000`, then click **Connect**.

The extension reads your workspace from the open, signed-in app tab and keeps a
copy in its own Chrome storage. It only talks to the address you entered, so it
stays local too. After you change the extension's files, click the reload icon
on its card in `chrome://extensions`.

## Backups

### Encrypted backup from the app (works in both storage modes)

**Settings → Your data & backups → Export encrypted backup** downloads one file
with your profile and workspace, encrypted with a passphrase you choose
(AES-256-GCM, key derived with PBKDF2-SHA-256, 600,000 iterations). The
passphrase isn't saved anywhere; if you lose it, the backup can't be opened.
API keys are never included.

To restore, use **Open backup**, enter the passphrase, then **Restore to this
device**. Restoring replaces the current device workspace for that account, and
only works while device storage is selected.

### Database backup (accounts, and workspaces in Option B)

This is the only way to back up a database workspace as a whole.

```sh
docker exec resume_optimizer_db pg_dump -U resume resume_optimizer > tailr-backup.sql
```

Restore into a running database with:

```sh
docker exec -i resume_optimizer_db psql -U resume -d resume_optimizer < tailr-backup.sql
```

`npm run db:reset` deletes the database volume and everything in it. Back up first.

## Everyday use

```sh
# Start (Docker Desktop must be running)
npm run db:up
npm run dev

# Stop
# Ctrl+C in the terminal running npm run dev, then:
npm run db:down       # stops Postgres; your data stays in the volume
```

Tip: turn on "Start Docker Desktop when you sign in" in Docker's settings so
the database is there whenever you open the app.

To run an optimized build instead of the dev server:

```sh
npm run build
npm run start
```

## Using your own Postgres

If you already run Postgres, skip `npm run db:up`. Create a database and user,
point `DATABASE_URL` in `.env.local` at it, keep `DATABASE_REQUIRE_TLS=false`
for a local server, and run `npm run db:migrate`.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `ECONNREFUSED ... :5433` or "Failed query" in the terminal | Postgres isn't running. Start Docker Desktop, then `npm run db:up`. |
| `port is already allocated` from `db:up` | Something else uses 5433. Set `POSTGRES_PORT=5434` (or another free port) in your shell and update the port in `DATABASE_URL`. |
| `drizzle.config.ts` says `DATABASE_URL` is missing | `.env.local` is missing or doesn't set it. Repeat step 2. |
| Sign-in loops back to the login page | `AUTH_SECRET` is empty or changed, or `AUTH_URL` doesn't match the address in your browser. |
| PDF export fails with "requires an OS sandbox" | On Linux, install bubblewrap. On Windows, run inside WSL2. |
| First PDF export is slow or fails offline | The one-time LaTeX package download needs internet. Connect once, export, and it's cached. |
| "Ollama is not running" | Start it with `ollama serve`, and check that the model in Settings has been pulled (`ollama list`). |
| Workspace is empty after switching browsers | In Option A, data lives in the browser you used. Restore an encrypted backup there. |
| Workspace is empty after switching storage mode | Device and database workspaces are separate; switching back shows your data again. |
| Extension says it can't connect | Open <http://localhost:3000> in a tab, sign in, and check the extension's **Web app address** is exactly `http://localhost:3000`. |

## Fully offline checklist

To make sure nothing leaves your computer:

- [ ] Email/password sign-in only (`AUTH_GOOGLE_*` and `AUTH_GITHUB_*` empty).
- [ ] `DATABASE_URL` points at `localhost`.
- [ ] AI provider set to Ollama, with no hosted provider keys in Settings or `.env.local`.
- [ ] One PDF exported while online, so the LaTeX packages are cached.
- [ ] Extension's web app address is `http://localhost:3000`.
