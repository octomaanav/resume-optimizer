import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';

// A session-level advisory lock needs a direct connection: through a
// transaction pooler (Neon's "-pooler" host) the lock and unlock can land on
// different backends. DATABASE_MIGRATION_URL can name the direct host.
const url = process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required.');
const ssl = process.env.DATABASE_REQUIRE_TLS === "true" ? { ssl: { rejectUnauthorized: true } } : {};

async function runOnce() {
  const client = postgres(url, { max: 1, prepare: false, connect_timeout: 15, ...ssl });
  try {
    await client`SELECT pg_advisory_lock(721934801)`;
    await migrate(drizzle(client), { migrationsFolder: './drizzle' });
  } finally {
    await client`SELECT pg_advisory_unlock(721934801)`.catch(() => {});
    await client.end({ timeout: 5 });
  }
}

// A database that scales to zero (Neon) can take a while to wake.
const ATTEMPTS = 4;
for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
  try {
    await runOnce();
    console.log('Database migrations complete.');
    process.exitCode = 0;
    break;
  } catch (error) {
    const message = error instanceof Error ? error.message.replace(/postgres(ql)?:\/\/\S+/g, '[database url]') : 'unknown error';
    console.error(`Database migration failed (attempt ${attempt} of ${ATTEMPTS}): ${message}`);
    process.exitCode = 1;
    if (attempt < ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, attempt * 5000));
  }
}
