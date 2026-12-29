import { test, expect } from "@playwright/test";
import { generateOpenAiCompatibleJson } from "../../app/lib/openai-compatible";
import { withoutApiKeys, deviceKeySettings } from "../../app/lib/storage-policy";
import { SettingsSchema } from "../../app/lib/document-schemas";

const req = (headers: Record<string, string>) => new Request("http://localhost/test", { headers });

async function withFetch<T>(impl: typeof fetch, run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  try { return await run(); } finally { globalThis.fetch = original; }
}

test("OpenAI gets max_completion_tokens, no temperature for gpt-5, and the key only in the header", async () => {
  const result = await withFetch(async (url, init) => {
    expect(String(url)).toBe("https://api.openai.com/v1/chat/completions");
    const body = JSON.parse(String(init?.body));
    expect(body.model).toBe("gpt-5-mini");
    expect(body.max_completion_tokens).toBeGreaterThan(0);
    expect(body.max_tokens).toBeUndefined();
    expect(body.temperature).toBeUndefined();
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(String(init?.body)).not.toContain("test-only-secret");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer test-only-secret");
    return Response.json({ choices: [{ message: { content: '{"ok":true}' } }] });
  }, () => generateOpenAiCompatibleJson(req({ "x-ai-api-key": "test-only-secret" }), "openai", "Return JSON"));
  expect(result).toBe('{"ok":true}');
});

test("xAI uses its endpoint, the chosen model and max_tokens", async () => {
  await withFetch(async (url, init) => {
    expect(String(url)).toBe("https://api.x.ai/v1/chat/completions");
    const body = JSON.parse(String(init?.body));
    expect(body.model).toBe("grok-3-mini");
    expect(body.max_tokens).toBeGreaterThan(0);
    expect(body.temperature).toBe(0.2);
    return Response.json({ choices: [{ message: { content: "{}" } }] });
  }, () => generateOpenAiCompatibleJson(req({ "x-ai-api-key": "k", "x-ai-model": "grok-3-mini" }), "xai", "Return JSON"));
});

test("Retries without JSON mode when a model rejects it, and strips thinking", async () => {
  const modes: boolean[] = [];
  const result = await withFetch(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    modes.push(Boolean(body.response_format));
    return body.response_format
      ? Response.json({ error: { message: "response_format json_object is not supported for this model" } }, { status: 400 })
      : Response.json({ choices: [{ message: { content: '<think>{maybe}</think>{"ok":1}' } }] });
  }, () => generateOpenAiCompatibleJson(req({ "x-ai-api-key": "k" }), "openrouter", "Return JSON"));
  expect(modes).toEqual([true, false]);
  expect(result).toBe('{"ok":1}');
});

test("Missing keys, rejected keys and empty answers come back as clear errors", async () => {
  const saved = process.env.MISTRAL_API_KEY;
  delete process.env.MISTRAL_API_KEY;
  try {
    const missing = await generateOpenAiCompatibleJson(req({}), "mistral", "x");
    expect((missing as Response).status).toBe(401);
    expect(await (missing as Response).text()).toMatch(/No Mistral.*API key yet.*Settings → AI provider/);
  } finally { if (saved !== undefined) process.env.MISTRAL_API_KEY = saved; }

  const rejected = await withFetch(async () => Response.json({ error: { message: "bad key test-only-secret" } }, { status: 401 }),
    () => generateOpenAiCompatibleJson(req({ "x-ai-api-key": "test-only-secret" }), "deepseek", "x"));
  expect((rejected as Response).status).toBe(401);
  expect(await (rejected as Response).text()).not.toContain("test-only-secret");

  const empty = await withFetch(async () => Response.json({ choices: [] }),
    () => generateOpenAiCompatibleJson(req({ "x-ai-api-key": "k" }), "together", "x"));
  expect((empty as Response).status).toBe(502);
});

test("A self-hosted server needs no key, uses the given base URL, and can be disabled", async () => {
  const result = await withFetch(async (url, init) => {
    expect(String(url)).toBe("http://127.0.0.1:8000/v1/chat/completions");
    expect((init?.headers as Record<string, string>).Authorization).toBeUndefined();
    return Response.json({ choices: [{ message: { content: "{}" } }] });
  }, () => generateOpenAiCompatibleJson(req({ "x-ai-base-url": "http://127.0.0.1:8000/v1/", "x-ai-model": "qwen" }), "openai-compatible", "x"));
  expect(result).toBe("{}");

  const saved = process.env.ALLOW_CUSTOM_AI_BASE_URL;
  process.env.ALLOW_CUSTOM_AI_BASE_URL = "false";
  try {
    const blocked = await generateOpenAiCompatibleJson(req({ "x-ai-base-url": "http://10.0.0.1/v1", "x-ai-model": "m" }), "openai-compatible", "x");
    expect((blocked as Response).status).toBe(403);
  } finally {
    if (saved === undefined) delete process.env.ALLOW_CUSTOM_AI_BASE_URL; else process.env.ALLOW_CUSTOM_AI_BASE_URL = saved;
  }
});

test("Registry provider keys stay on the device", () => {
  const settings = SettingsSchema.parse({ aiProvider: "openai", aiProviderKeys: { openai: "DO_NOT_SYNC" }, aiProviderModels: { openai: "gpt-5" } });
  expect(withoutApiKeys(settings).aiProviderKeys).toEqual({});
  expect(withoutApiKeys(settings).aiProviderModels).toEqual({ openai: "gpt-5" });
  expect(deviceKeySettings(settings).aiProviderKeys).toEqual({ openai: "DO_NOT_SYNC" });
});
