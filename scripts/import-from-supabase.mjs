#!/usr/bin/env node
/**
 * One-shot import of profile + workspace data from the old Supabase project
 * into the local Postgres database.
 *
 *   node scripts/import-from-supabase.mjs --list
 *   node scripts/import-from-supabase.mjs --dry-run
 *   node scripts/import-from-supabase.mjs --email you@example.com
 *
 * Reads SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY from app/.env and
 * DATABASE_URL from .env.local. The service-role key bypasses RLS, so every
 * row is visible regardless of which account owns it.
 *
 * Column names happen to match between the two schemas, so this is a straight
 * copy — only the owning user id is remapped onto your local account.
 */
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";

const root = process.cwd();

function loadEnv(file) {
  const p = path.join(root, file);
  if (!existsSync(p)) return {};
  const out = {};
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq <= 0) continue;
    let v = t.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    out[t.slice(0, eq).trim()] = v;
  }
  return out;
}

const env = { ...loadEnv("app/.env"), ...loadEnv(".env"), ...loadEnv(".env.local") };
const SUPABASE_URL = env.SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY =
  env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const DATABASE_URL = env.DATABASE_URL || process.env.DATABASE_URL;

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const val = (f) => {
  const i = args.indexOf(f);
  return i >= 0 ? args[i + 1] : undefined;
};

const DRY_RUN = has("--dry-run");
const LIST_ONLY = has("--list");
const wantEmail = val("--email");
const wantSupabaseId = val("--supabase-id");
const wantLocalId = val("--local-id");

function die(msg) {
  console.error(`\n✗ ${msg}\n`);
  process.exit(1);
}

if (!SUPABASE_URL || !SERVICE_KEY) {
  die("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not found (looked in app/.env).");
}
if (!DATABASE_URL) die("DATABASE_URL not found (looked in .env.local).");

async function sb(pathname) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${pathname}`, {
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
    },
  });
  const text = await res.text();
  if (!res.ok) {
    if (res.status === 521 || res.status === 502 || res.status === 503) {
      die(
        `Supabase returned ${res.status} — the project is paused or its database is down.\n` +
          `  Open https://supabase.com/dashboard/project/${SUPABASE_URL.replace(/https:\/\/|\.supabase\.co/g, "")}\n` +
          `  and click "Restore project" / "Resume". Then re-run this script.`,
      );
    }
    die(`Supabase ${pathname} failed (${res.status}): ${text.slice(0, 300)}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    die(`Supabase ${pathname} returned non-JSON: ${text.slice(0, 200)}`);
  }
}

const PROFILE_COLS = [
  "name", "email", "phone", "location", "summary",
  "links", "skills", "skill_categories", "experience", "projects", "education",
];

const WORKSPACE_COLS = [
  "settings", "resumes", "cover_letters", "application_answer_docs",
  "resume_optimizations", "cover_letter_optimizations",
  "application_answer_optimizations",
];

const size = (v) =>
  Array.isArray(v) ? `${v.length} item(s)` : v && typeof v === "object" ? `${Object.keys(v).length} key(s)` : v ? "set" : "empty";

async function main() {
  console.log(`\nSupabase : ${SUPABASE_URL}`);
  console.log(`Local DB : ${DATABASE_URL.replace(/:[^:@]*@/, ":****@")}\n`);

  const profiles = await sb("profiles?select=*");
  const workspaces = await sb("user_workspace?select=*");

  console.log(`Found ${profiles.length} profile row(s), ${workspaces.length} workspace row(s) in Supabase.\n`);

  for (const p of profiles) {
    console.log(`  ${p.id}`);
    console.log(`    name       ${p.name || "(blank)"}   email ${p.email || "(blank)"}`);
    console.log(`    experience ${size(p.experience)}   projects ${size(p.projects)}   education ${size(p.education)}`);
    const w = workspaces.find((x) => x.id === p.id);
    if (w) {
      console.log(`    resumes ${size(w.resumes)}   cover letters ${size(w.cover_letters)}   Q&A ${size(w.application_answer_docs)}`);
    }
    console.log();
  }

  if (LIST_ONLY) return;

  const sql = postgres(DATABASE_URL, { max: 2 });
  try {
    const localUsers = await sql`select id, email, name from users order by created_at`;
    if (localUsers.length === 0) {
      die("No local users. Sign in to the app once, then re-run this script.");
    }

    let target = localUsers[0];
    if (wantLocalId) {
      target = localUsers.find((u) => u.id === wantLocalId) || die(`No local user ${wantLocalId}`);
    } else if (localUsers.length > 1 && !wantEmail) {
      console.log("Multiple local users — pass --local-id to choose:");
      for (const u of localUsers) console.log(`  ${u.id}  ${u.email}`);
      die("Ambiguous target user.");
    }

    let source = null;
    if (wantSupabaseId) source = profiles.find((p) => p.id === wantSupabaseId);
    else if (wantEmail) source = profiles.find((p) => (p.email || "").toLowerCase() === wantEmail.toLowerCase());
    else if (profiles.length === 1) source = profiles[0];
    else {
      source = profiles.find((p) => (p.email || "").toLowerCase() === (target.email || "").toLowerCase());
    }

    if (!source) {
      die("Could not pick a Supabase profile. Re-run with --supabase-id <uuid> (see --list).");
    }

    const ws = workspaces.find((w) => w.id === source.id) || null;

    console.log(`Importing Supabase ${source.id}`);
    console.log(`         → local    ${target.id}  (${target.email})\n`);

    if (DRY_RUN) {
      console.log("--dry-run: nothing written.\n");
      return;
    }

    const profileValues = Object.fromEntries(
      PROFILE_COLS.map((c) => [c, source[c] ?? (Array.isArray(source[c]) ? [] : null)]),
    );

    await sql`
      insert into profiles ${sql({ id: target.id, ...profileValues }, "id", ...PROFILE_COLS)}
      on conflict (id) do update set ${sql(profileValues, ...PROFILE_COLS)}, updated_at = now()
    `;
    console.log("✓ profiles imported");

    if (ws) {
      const wsValues = Object.fromEntries(WORKSPACE_COLS.map((c) => [c, ws[c] ?? null]));
      await sql`
        insert into user_workspace ${sql({ id: target.id, ...wsValues }, "id", ...WORKSPACE_COLS)}
        on conflict (id) do update set ${sql(wsValues, ...WORKSPACE_COLS)}, updated_at = now()
      `;
      console.log("✓ user_workspace imported");
    } else {
      console.log("• no workspace row for that user — skipped");
    }

    const [check] = await sql`
      select jsonb_array_length(experience) exp,
             jsonb_array_length(projects) proj,
             jsonb_array_length(resumes) res
      from profiles p join user_workspace w using (id) where p.id = ${target.id}
    `;
    console.log(`\nVerified locally: ${check?.exp ?? 0} experience, ${check?.proj ?? 0} projects, ${check?.res ?? 0} resumes.\n`);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => die(e?.message || String(e)));
