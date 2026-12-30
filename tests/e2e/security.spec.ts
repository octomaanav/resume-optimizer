import { test, expect } from "@playwright/test";
import { safeNextPath } from "../../app/lib/safe-redirect";
import { clientIp, rateLimit } from "../../app/lib/rate-limit";
import { latexEscape } from "../../app/lib/jake-latex";
import { hrefTex } from "../../app/lib/resume-templates/shared";
import { getOllamaConfig, ollamaAllowed } from "../../app/lib/ollama-config";
import { customBaseUrlAllowed } from "../../app/lib/openai-compatible";

test("sign-in only returns to paths on this site", () => {
  expect(safeNextPath("/resumes/1?tab=a#x")).toBe("/resumes/1?tab=a#x");
  expect(safeNextPath(null)).toBe("/");
  for (const bad of ["https://evil.com", "//evil.com", "/\\evil.com", "\\\\evil.com", "javascript:alert(1)", "evil.com"]) {
    expect(safeNextPath(bad), bad).toBe("/");
  }
});

test("rate limit allows the limit, then asks the caller to wait (production only)", () => {
  const env = process.env as Record<string, string | undefined>;
  const saved = env.NODE_ENV;
  const key = `test:${Math.random()}`;
  const rule = { limit: 2, windowMs: 60_000 };
  try {
    env.NODE_ENV = "development";
    for (let i = 0; i < 5; i++) expect(rateLimit(`${key}:dev`, rule)).toBe(0);
    env.NODE_ENV = "production";
    expect(rateLimit(key, rule)).toBe(0);
    expect(rateLimit(key, rule)).toBe(0);
    expect(rateLimit(key, rule)).toBeGreaterThan(0);
  } finally {
    if (saved === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = saved;
  }
});

test("client address is the proxy-appended one, not a forged first hop", () => {
  const req = new Request("http://x", { headers: { "x-forwarded-for": "6.6.6.6, 203.0.113.9" } });
  expect(clientIp(req)).toBe("203.0.113.9");
});

test("client address prefers the one Cloudflare sets in front of Render", () => {
  const req = new Request("http://x", { headers: { "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "6.6.6.6, 10.0.0.1" } });
  expect(clientIp(req)).toBe("198.51.100.7");
});

test("LaTeX escaping is a single pass", () => {
  expect(latexEscape("a\\b")).toBe("a\\textbackslash{}b");
  expect(latexEscape("{x}_1 & 50% #2 $3 ~^")).toBe("\\{x\\}\\_1 \\& 50\\% \\#2 \\$3 \\textasciitilde{}\\textasciicircum{}");
  expect(latexEscape("\\input{/etc/passwd}")).not.toMatch(/(^|[^{])\\input\{/);
});

test("resume links are web or mail links only", () => {
  expect(hrefTex("github.com/me", "Code")).toBe("\\href{https://github.com/me}{Code}");
  expect(hrefTex("mailto:a@b.co", "Mail")).toBe("\\href{mailto:a@b.co}{Mail}");
  expect(hrefTex("javascript:alert(1)", "X")).toBe("\\href{https://javascript:alert(1)}{X}");
  expect(hrefTex("", "Plain")).toBe("Plain");
});

test("user-supplied AI URLs are refused in production unless enabled", () => {
  const env = process.env as Record<string, string | undefined>;
  const saved = { NODE_ENV: env.NODE_ENV, ALLOW_OLLAMA: env.ALLOW_OLLAMA, ALLOW_CUSTOM_AI_BASE_URL: env.ALLOW_CUSTOM_AI_BASE_URL };
  try {
    env.NODE_ENV = "production";
    delete env.ALLOW_OLLAMA;
    delete env.ALLOW_CUSTOM_AI_BASE_URL;
    expect(ollamaAllowed()).toBe(false);
    expect(customBaseUrlAllowed()).toBe(false);
    env.ALLOW_OLLAMA = "true";
    expect(ollamaAllowed()).toBe(true);
    expect(customBaseUrlAllowed()).toBe(true);
    env.ALLOW_CUSTOM_AI_BASE_URL = "false";
    expect(customBaseUrlAllowed()).toBe(false);
    env.NODE_ENV = "development";
    delete env.ALLOW_OLLAMA;
    expect(ollamaAllowed()).toBe(true);
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete env[k];
      else env[k] = v;
    }
  }
});

test("an Ollama URL that is not a plain http(s) origin falls back to the server default", () => {
  const req = new Request("http://x", { headers: { "x-ollama-base-url": "file:///etc/passwd" } });
  expect(getOllamaConfig(req).baseUrl).not.toContain("file:");
  const ok = new Request("http://x", { headers: { "x-ollama-base-url": "http://192.168.1.5:11434" } });
  expect(getOllamaConfig(ok).baseUrl).toBe("http://192.168.1.5:11434");
});
