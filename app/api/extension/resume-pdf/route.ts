import { NextResponse } from "next/server";
import { currentUserId } from "@/auth";
import { resumePdfResponse } from "@/app/lib/resume-pdf-response";

export const runtime = "nodejs";
export const maxDuration = 120;

/** One-page résumé PDF for the Chrome extension. Logic: app/lib/resume-pdf-response.ts. */
export async function POST(req: Request) {
  const userId = await currentUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  return resumePdfResponse(json, userId, req.signal);
}
