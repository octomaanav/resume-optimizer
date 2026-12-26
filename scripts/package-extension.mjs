/**
 * Builds the Chrome Web Store copy of the extension.
 *
 *   npm run package:extension
 *   npm run package:extension -- --app-url=https://your-app.example.com
 *   TAILR_APP_URL=https://your-app.example.com npm run package:extension
 *
 * The `chrome-extension/` folder stays the development copy (load unpacked,
 * points at http://localhost:3000). This writes dist/extension/ and
 * dist/tailr-extension-<version>.zip with:
 *   - config.js pointing at the production app,
 *   - the localhost host permissions removed,
 *   - homepage_url set to the app.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_PRODUCTION_URL = "https://tailr-oxzj.onrender.com";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = path.join(root, "chrome-extension");
const dist = path.join(root, "dist");
const out = path.join(dist, "extension");

const flag = process.argv.find((arg) => arg.startsWith("--app-url="));
const rawUrl = flag?.slice("--app-url=".length) || process.env.TAILR_APP_URL || DEFAULT_PRODUCTION_URL;

let appUrl;
try {
  const url = new URL(rawUrl);
  if (url.protocol !== "https:") throw new Error("not https");
  appUrl = url.origin;
} catch {
  console.error(`App address must be a full https:// URL, got "${rawUrl}".`);
  process.exit(1);
}

// The keyword bundle must match the web app's matcher before shipping it.
execFileSync(process.execPath, [path.join(root, "scripts/build-extension.mjs"), "--check"], { stdio: "inherit" });

rmSync(out, { recursive: true, force: true });
cpSync(source, out, {
  recursive: true,
  filter: (file) => !/(^|[/\\])\.DS_Store$/.test(file) && !file.endsWith(".svg"),
});

const configPath = path.join(out, "config.js");
const config = readFileSync(configPath, "utf8");
const nextConfig = config.replace(/defaultAppUrl:\s*"[^"]*"/, `defaultAppUrl: ${JSON.stringify(appUrl)}`);
if (nextConfig === config) {
  console.error("Could not find defaultAppUrl in chrome-extension/config.js.");
  process.exit(1);
}
writeFileSync(configPath, nextConfig);

const manifestPath = path.join(out, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.host_permissions = manifest.host_permissions.filter((p) => !/^http:\/\/(localhost|127\.0\.0\.1)\//.test(p));
manifest.homepage_url = appUrl;
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

const zip = path.join(dist, `tailr-extension-${manifest.version}.zip`);
if (existsSync(zip)) rmSync(zip);
// manifest.json must sit at the top of the zip, so zip from inside the folder.
execFileSync("zip", ["-r", "-X", "-q", zip, "."], { cwd: out, stdio: "inherit" });

console.log(`Tailr ${manifest.version} → ${path.relative(root, zip)}`);
console.log(`Default app address: ${appUrl}`);
