import { compileIsolatedLatex, compileTrustedTemplateLatex, LatexCompileError } from "@/app/lib/latex-compiler";
import { NextResponse } from "next/server";
import { z } from "zod";
import { currentUserId } from "@/auth";

import { RESUME_TEMPLATE_IDS } from "@/app/lib/resume-templates";
import { ProfileSchema, type Profile } from "@/app/lib/profile-model";
import { ResumeDocSchema, ResumeOverridesSchema, type ResumeDoc } from "@/app/lib/document-schemas";
import { mergeProfileForResume } from "@/app/lib/merge-profile-for-resume";
import { fitResumeToPageLimit } from "@/app/lib/resume-pdf-fit";
import { activeUpload, looksLikePdf, uploadedPdfBytes } from "@/app/lib/resume-upload";

export const runtime = "nodejs";
export const maxDuration = 120;

const BodySchema = z.object({
  profile: ProfileSchema,
  experienceBulletsById: z.record(z.string(), z.array(z.string())).default({}),
  projectBulletsById: z.record(z.string(), z.array(z.string())).default({}),
  selectedExperienceIds: z.array(z.string()).default([]),
  selectedProjectIds: z.array(z.string()).default([]),
  subsetEnabled: z.boolean().optional().default(false),
  manualOrder: z.boolean().optional().default(false),
  title: z.string().optional(),
  template: z.enum(RESUME_TEMPLATE_IDS).catch("jake").default("jake"),
  /** When tailoring: trim the bullets that show the fewest job keywords first. */
  jd: z.string().max(60_000).optional().default(""),
  /**
   * A saved résumé from the app. Its entries, order, template, per-résumé
   * edits and hand-written LaTeX replace the fields above, so the PDF matches
   * the app's Download PDF exactly.
   */
  resumeDoc: ResumeDocSchema.optional(),
  /**
   * When tailoring: the base résumé's template and own edits. Unlike
   * `resumeDoc`, the entries and bullets sent above still decide what's shown.
   */
  base: z.object({ template: z.enum(RESUME_TEMPLATE_IDS).catch("jake"), overrides: ResumeOverridesSchema.optional() }).optional(),
});

/** "Manav Sharma" → "Manav_Sharma_Resume.pdf": the name a recruiter sees on the upload. */
function resumeFilename(profile: Pick<Profile, "name">) {
  const base = (profile.name ?? "").normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "_");
  return `${base || "Resume"}${base ? "_Resume" : ""}.pdf`;
}

/** Build a one-page PDF (any built-in template) from profile + optimized bullets (Chrome extension). */
export async function POST(req: Request) {
  if (!(await currentUserId())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = BodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten().formErrors.join("; ") || "Invalid body" },
      { status: 400 },
    );
  }

  const { experienceBulletsById, projectBulletsById, jd, resumeDoc, base } = parsed.data;
  let { profile, selectedExperienceIds, selectedProjectIds, subsetEnabled, manualOrder, title, template } = parsed.data;
  if (base && !resumeDoc) {
    if (base.overrides) profile = mergeProfileForResume(profile, { overrides: base.overrides } as ResumeDoc);
    template = base.template;
  }
  if (resumeDoc) {
    profile = mergeProfileForResume(profile, resumeDoc);
    selectedExperienceIds = resumeDoc.defaults.experienceIds;
    selectedProjectIds = resumeDoc.defaults.projectIds;
    ({ subsetEnabled, manualOrder, template } = resumeDoc);
    title = resumeDoc.title;
  }
  const filename = resumeFilename(profile);


  // An uploaded résumé is the file itself: attach it exactly as the user made it.
  const upload = activeUpload(resumeDoc);
  if (upload) {
    const bytes = uploadedPdfBytes(upload);
    if (!looksLikePdf(bytes)) return NextResponse.json({ error: "The uploaded résumé isn't a readable PDF. Upload it again on the Resume page." }, { status: 422 });
    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${filename}"`, "X-Resume-Filename": filename },
    });
  }

  try {
    // Hand-written LaTeX is compiled as written, like the app's Download PDF.
    if (resumeDoc?.latexMode === "custom" && resumeDoc.customLatex.trim()) {
      const bytes = await compileIsolatedLatex(resumeDoc.customLatex);
      return new NextResponse(new Uint8Array(bytes), {
        status: 200,
        headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${filename}"`, "X-Resume-Filename": filename },
      });
    }
    const fitted = await fitResumeToPageLimit({
      profile,
      experienceIds: selectedExperienceIds,
      projectIds: selectedProjectIds,
      subsetEnabled,
      manualOrder,
      template,
      title,
      experienceBulletsById,
      projectBulletsById,
      highlightMetrics: true,
      compile: compileTrustedTemplateLatex,
      maxPages: 1,
      jd,
    });

    if (!fitted.fits) {
      return NextResponse.json({
        error: "Resume cannot fit on one page. Select fewer entries or shorten the content.",
        pages: fitted.pages,
        bulletsDropped: fitted.bulletsDropped,
      }, { status: 422 });
    }

    return new NextResponse(new Uint8Array(fitted.pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "X-Resume-Filename": filename,
        "X-Resume-Pages": String(fitted.pages),
        "X-Resume-Bullets-Trimmed": String(fitted.bulletsDropped),
        // What is on the page, so a client can score the résumé it shows.
        "X-Resume-Kept-Bullets": Buffer.from(JSON.stringify(fitted.keptBullets)).toString("base64"),
      },
    });
  } catch (e) {
    if (e instanceof LatexCompileError) {
      return NextResponse.json(
        { error: e.message },
        { status: e.status },
      );
    }
    console.error("[resume-pdf] unexpected error:", e);
    return NextResponse.json({ error: "Could not build the PDF. Please try again." }, { status: 500 });
  }
}
