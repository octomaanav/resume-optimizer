/**
 * Bundles the local MCP bridge (mcp-bridge/tailr-mcp.mjs) with its MCP SDK into
 * one file, public/tailr-mcp.mjs, so the app serves it at /tailr-mcp.mjs and
 * anyone with Node 20+ can install the bridge without cloning this repository:
 *
 *   curl -fsSL <app>/tailr-mcp.mjs -o tailr-mcp.mjs && node tailr-mcp.mjs install --extension-id=<id>
 *
 * Runs before `next build`; the output is generated, not committed.
 */
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));

await build({
  absWorkingDir: root,
  entryPoints: ["mcp-bridge/tailr-mcp.mjs"],
  outfile: "public/tailr-mcp.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  minify: true,
  legalComments: "none",
  define: { __TAILR_BUNDLED__: "true" },
  // Some of the SDK's dependencies are CommonJS and call require().
  banner: { js: "import { createRequire as __tailrRequire } from 'node:module'; const require = __tailrRequire(import.meta.url);" },
  logLevel: "warning",
});
console.log("Wrote public/tailr-mcp.mjs");
