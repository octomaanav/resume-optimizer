import { defineConfig } from "drizzle-kit";

/*
 * DATABASE_URL is required rather than defaulted. A hardcoded fallback here
 * would silently point migrations at the wrong database when the env is
 * missing or mistyped — failing loudly is safer for a destructive tool.
 */
const url = process.env.DATABASE_URL;

if (!url) {
  throw new Error(
    "DATABASE_URL is not set. Copy .env.example to .env.local, then run `npm run db:up`.",
  );
}

export default defineConfig({
  schema: "./app/lib/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url },
  verbose: true,
  strict: true,
});
