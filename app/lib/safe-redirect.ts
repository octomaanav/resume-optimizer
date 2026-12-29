/**
 * Where to go after signing in, from the ?next= parameter. Only a path on this
 * site: "//evil.com", "/\\evil.com" or "https://evil.com" would send a fresh
 * login to another site.
 */
export function safeNextPath(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return "/";
  try {
    const url = new URL(raw, "http://local.invalid");
    return url.origin === "http://local.invalid" ? url.pathname + url.search + url.hash : "/";
  } catch {
    return "/";
  }
}
