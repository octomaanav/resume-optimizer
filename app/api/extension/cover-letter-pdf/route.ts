import { NextResponse } from "next/server";
import { currentUserId } from "@/auth";
import { coverLetterPdfResponse } from "@/app/lib/cover-letter-pdf-response";

export const runtime = "nodejs";
export const maxDuration = 120;

/** The sidebar's cover letter as a PDF. Logic: app/lib/cover-letter-pdf-response.ts. */
export async function POST(req: Request) {
  if (!(await currentUserId())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return coverLetterPdfResponse(await req.json().catch(() => null));
}
