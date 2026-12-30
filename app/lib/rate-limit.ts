/**
 * Fixed-window, in-memory rate limiting for abuse-prone routes (sign-up,
 * sign-in, AI generation).
 *
 * Counters live in this process only. That suits the single-instance free
 * deployment; running several instances multiplies each limit by the instance
 * count, which still bounds abuse. Limits are tuned in `constants.ts`.
 */
import type { RateLimit } from "./constants";

type Bucket = { count: number; resetAt: number };

const store = (globalThis as typeof globalThis & { __rateLimitBuckets?: Map<string, Bucket> })
  .__rateLimitBuckets ??= new Map<string, Bucket>();

let lastSweep = 0;
function sweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, bucket] of store) if (bucket.resetAt <= now) store.delete(key);
}

/** Counts one attempt for `key`. Returns the seconds to wait when over the limit, else 0. */
export function rateLimit(key: string, { limit, windowMs }: RateLimit): number {
  // Production only: local development and the e2e suite sign up a fresh
  // account per test from one address.
  if (process.env.NODE_ENV !== "production") return 0;
  const now = Date.now();
  sweep(now);
  let bucket = store.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + windowMs };
    store.set(key, bucket);
  }
  bucket.count++;
  return bucket.count > limit ? Math.ceil((bucket.resetAt - now) / 1000) : 0;
}

/**
 * The client's address as the hosting proxy reports it. Render sits behind
 * Cloudflare, which sets CF-Connecting-IP itself (a client's own copy is
 * replaced), whereas Render only appends to X-Forwarded-For, so its last
 * entry can be a proxy that every visitor shares. `CLIENT_IP_HEADER` names
 * another header for a different host.
 */
export function clientIp(req: Request): string {
  for (const name of [process.env.CLIENT_IP_HEADER, "cf-connecting-ip", "true-client-ip"]) {
    const value = name ? req.headers.get(name)?.split(",")[0]?.trim() : "";
    if (value) return value;
  }
  const forwarded = req.headers.get("x-forwarded-for");
  const last = forwarded?.split(",").map((part) => part.trim()).filter(Boolean).pop();
  return last || req.headers.get("x-real-ip")?.trim() || "unknown";
}

export function tooManyRequests(retryAfterSeconds: number, message = "Too many requests. Try again shortly.") {
  return Response.json({ error: message }, { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } });
}
