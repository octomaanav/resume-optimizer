import { test, expect } from "@playwright/test";
import { generateAnthropicJson } from "../../app/lib/anthropic";
import { buildAiHeaders } from "../../app/lib/ai-client";
import { SettingsSchema } from "../../app/lib/document-schemas";
import { withoutApiKeys } from "../../app/lib/storage-policy";

const message = (text: string, extra: Record<string, unknown> = {}) => ({
  id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-5",
  content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 }, ...extra,
});

async function withFetch(fake: typeof fetch, run: () => Promise<void>) {
  const original = globalThis.fetch;
  globalThis.fetch = fake;
  try { await run(); } finally { globalThis.fetch = original; }
}

test("Anthropic sends the chosen model with effort and fallbacks, and keeps the key out of the prompt", async () => {
  await withFetch(async (url, init) => {
    expect(String(url)).toContain("/v1/messages");
    const body = JSON.parse(String(init?.body));
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.output_config).toEqual({ effort: "medium" });
    expect(body.fallbacks).toBe("default");
    expect(body.thinking).toBeUndefined();
    expect(String(init?.body)).not.toContain("test-only-secret");
    const sent = new Headers(init?.headers);
    expect(`${sent.get("x-api-key")} ${sent.get("authorization")}`).toContain("test-only-secret");
    expect(new Headers(init?.headers).get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    return Response.json(message('{"optimizedAnswer":"Grounded answer"}'));
  }, async () => {
    const req = new Request("http://localhost/test", { headers: { "x-anthropic-api-key": "test-only-secret", "x-anthropic-model": "claude-opus-5-5" } });
    expect(await generateAnthropicJson(req, "Return JSON from these facts.")).toContain("Grounded answer");
  });
});

test("Anthropic leaves out fallbacks and effort for models that don't take them", async () => {
  await withFetch(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    expect(body.fallbacks).toBeUndefined();
    expect(body.output_config).toBeUndefined();
    return Response.json(message("{}"));
  }, async () => {
    const req = new Request("http://localhost/test", { headers: { "x-anthropic-api-key": "k", "x-anthropic-model": "claude-haiku-4-5" } });
    expect(await generateAnthropicJson(req, "x")).toBe("{}");
  });
});

test("Anthropic reports a bad key, a refusal and a missing key plainly", async () => {
  const original = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    const missing = await generateAnthropicJson(new Request("http://localhost/test"), "x");
    expect((missing as Response).status).toBe(401);

    const req = new Request("http://localhost/test", { headers: { "x-anthropic-api-key": "test-only-secret" } });
    await withFetch(async () => Response.json({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, { status: 401 }), async () => {
      const result = await generateAnthropicJson(req, "x") as Response;
      expect(result.status).toBe(401);
      expect(await result.text()).not.toContain("test-only-secret");
    });
    await withFetch(async () => Response.json(message("", { content: [], stop_reason: "refusal" })), async () => {
      expect((await generateAnthropicJson(req, "x") as Response).status).toBe(422);
    });
  } finally {
    if (original !== undefined) process.env.ANTHROPIC_API_KEY = original;
  }
});

test("Anthropic settings build headers and never reach cloud storage", () => {
  const settings = SettingsSchema.parse({ aiProvider: "anthropic", anthropicApiKey: "sk-ant-secret" });
  expect(settings.anthropicModel).toBe("claude-opus-5-5");
  expect(buildAiHeaders(settings)).toMatchObject({ "x-ai-provider": "anthropic", "x-anthropic-api-key": "sk-ant-secret", "x-anthropic-model": "claude-opus-5-5" });
  expect(withoutApiKeys(settings).anthropicApiKey).toBe("");
});
