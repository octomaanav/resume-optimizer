import { NextResponse } from "next/server";
import { z } from "zod";

import { currentUserId } from "@/auth";
import { compileTrustedTemplateLatex, LatexCompileError } from "@/app/lib/latex-compiler";
import { ProfileSchema } from "@/app/lib/profile-model";
import { coverLetterFilename, renderCoverLetterTex } from "@/app/lib/cover-letter-latex";

export const runtime = "nodejs";
export const maxDuration = 120;

const BodySchema = z.object({
  profile: ProfileSchema,
  letter: z.string().trim().min(1).max(20_000),
});

/** The sidebar's cover letter as a PDF, for application forms that want a file. */
export async function POST(req: Request) {
  if (!(await currentUserId())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Send the profile and the letter text." }, { status: 400 });
  const { profile, letter } = parsed.data;
  try {
    const bytes = await compileTrustedTemplateLatex(renderCoverLetterTex(profile, letter));
    const filename = coverLetterFilename(profile.name);
    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${filename}"`, "X-Resume-Filename": filename },
    });
  } catch (e) {
    if (e instanceof LatexCompileError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("[cover-letter-pdf] unexpected error:", e);
    return NextResponse.json({ error: "Could not build the PDF. Please try again." }, { status: 500 });
  }
}
