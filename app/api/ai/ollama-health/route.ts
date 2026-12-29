import { NextResponse } from "next/server";
import { currentUserId } from "@/auth";

import { getOllamaConfig, OLLAMA_DISABLED_MESSAGE, ollamaAllowed } from "@/app/lib/ollama-config";
import { modelIsInstalled, pingOllama } from "@/app/lib/ollama-ping";
import { OLLAMA_KEEP_ALIVE } from "@/app/lib/constants";

export const runtime = "nodejs";

/** Quick Ollama connectivity check (extension + settings UI). */
export async function GET(req: Request) {
  if (!(await currentUserId())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!ollamaAllowed()) return NextResponse.json({ error: OLLAMA_DISABLED_MESSAGE }, { status: 403 });
  const { baseUrl, model } = getOllamaConfig(req);
  const ping = await pingOllama(baseUrl, model);

  if (!ping.ok) {
    return NextResponse.json(
      { ok: false, baseUrl, model, error: ping.error },
      { status: 503 },
    );
  }

  const modelInstalled = modelIsInstalled(ping.models, model);
  const installed = ping.models.slice(0, 5).join(", ");
  return NextResponse.json({
    ok: true,
    baseUrl,
    model,
    modelInstalled,
    models: ping.models,
    hint: modelInstalled
      ? undefined
      : installed
        ? `Ollama doesn't have "${model}". In the web app, open Settings and set Model to one you have (${installed}), or run: ollama pull ${model}`
        : `Ollama has no models yet. Run: ollama pull ${model}`,
  });
}

/**
 * Loads the model into memory ahead of the first request, so the first answer
 * on an application page doesn't wait for it. Returns at once; Ollama loads in
 * the background.
 */
export async function POST(req: Request) {
  if (!(await currentUserId())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!ollamaAllowed()) return NextResponse.json({ ok: false }, { status: 403 });
  const { baseUrl, model } = getOllamaConfig(req);
  // An empty prompt only loads the model.
  void fetch(`${baseUrl.replace(/\/$/, "")}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, prompt: "", keep_alive: OLLAMA_KEEP_ALIVE }),
  }).catch(() => {});
  return NextResponse.json({ ok: true, model }, { status: 202 });
}
