import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

/**
 * Next.js only auto-loads `.env*` from the project root. Some editors put
 * `app/.env` next to the app folder; merge it so those vars still work.
 */
function parseDotEnvFile(filePath: string): Record<string, string> {
  if (!existsSync(filePath)) return {};
  const text = readFileSync(filePath, "utf8");
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!key || key.startsWith("#")) continue;
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function applyEnvRecord(record: Record<string, string>) {
  for (const [key, val] of Object.entries(record)) {
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

if (process.env.NODE_ENV === "development") applyEnvRecord(parseDotEnvFile(path.join(process.cwd(), "app", ".env")));

/**
 * The app is never framed (the extension uses its own sidebar page), so
 * framing is refused outright. No script CSP: the inline theme script and
 * Next's own inline scripts would need nonces. No form-action either: Chrome
 * applies it to the OAuth redirect to Google/GitHub.
 */
const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  ...(process.env.NODE_ENV === "production"
    ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]
    : []),
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  output: "standalone",
  experimental: {
    cpus: 1,
    webpackMemoryOptimizations: true,
    agentUpgrade: "security",
    // Every request passes the proxy, which buffers its body; the largest real
    // one is a custom .tex file (1.5 MB cap). Keeps a 128 MB heap safe.
    proxyClientMaxBodySize: "4mb",
  },
  // Container builds run tsc in a separate process first to release its memory.
  typescript: { ignoreBuildErrors: process.env.TYPECHECK_ALREADY_PASSED === "true" },
  outputFileTracingExcludes: { "/*": ["./.env*", "./app/.env*", "./env.example.local", "./.npmrc", "./tests/**", "./artifacts/**", "./.git/**"] },
  serverExternalPackages: ["node-latex-compiler", "postgres", "bcryptjs"],
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
  // OAuth discovery for MCP clients (app/lib/mcp/oauth.ts). Clients ask for
  // the bare path or one suffixed with the resource path (/api/mcp).
  async rewrites() {
    const as = "/api/oauth/metadata/authorization-server";
    const pr = "/api/oauth/metadata/protected-resource";
    return [
      { source: "/.well-known/oauth-authorization-server", destination: as },
      { source: "/.well-known/oauth-authorization-server/:path*", destination: as },
      { source: "/.well-known/oauth-protected-resource", destination: pr },
      { source: "/.well-known/oauth-protected-resource/:path*", destination: pr },
    ];
  },
};

export default nextConfig;
