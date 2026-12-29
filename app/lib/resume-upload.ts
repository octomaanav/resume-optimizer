/**
 * Résumés uploaded as a finished PDF instead of built from the profile.
 * Client-safe: used by the Resume pages to read a file, and by the PDF routes
 * to hand the stored bytes back.
 */
import { MAX_RESUME_UPLOAD_BYTES } from "./constants";
import { emptyResumeOverrides, type ResumeDoc, type ResumeOverrides } from "./document-schemas";
import type { Profile } from "./profile-model";
import { profileEntryKey, wordingFromResumeText } from "./resume-text-import";

export type UploadedResumePdf = NonNullable<ResumeDoc["uploadedPdf"]>;

/** Every PDF starts with these bytes ("%PDF-"). */
export function looksLikePdf(bytes: Uint8Array): boolean {
  return bytes.length > 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function uploadedPdfBytes(upload: UploadedResumePdf): Uint8Array {
  const binary = atob(upload.dataBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Reads a chosen file as an uploaded résumé, or says why it can't be one. */
export async function readResumeUpload(file: File): Promise<UploadedResumePdf | { error: string }> {
  if (file.size > MAX_RESUME_UPLOAD_BYTES) {
    return { error: `That file is ${(file.size / 1024 / 1024).toFixed(1)} MB. Résumé PDFs can be up to ${MAX_RESUME_UPLOAD_BYTES / 1024 / 1024} MB.` };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!looksLikePdf(bytes)) return { error: "That isn't a PDF. Export your résumé as a PDF and upload that." };
  return { filename: file.name.slice(0, 200) || "resume.pdf", dataBase64: toBase64(bytes), size: bytes.length, uploadedAt: Date.now(), active: true };
}

/** "Jane_Doe_Resume.pdf" → "Jane Doe Resume": a title for a résumé made from an upload. */
export function titleFromFilename(filename: string): string {
  return filename.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Uploaded résumé";
}

/** The uploaded PDF this résumé currently uses, if any (an inactive upload is only kept). */
export function activeUpload(doc: Pick<ResumeDoc, "uploadedPdf"> | null | undefined): UploadedResumePdf | null {
  return doc?.uploadedPdf && doc.uploadedPdf.active !== false ? doc.uploadedPdf : null;
}

/** The PDF's text, line by line (pdf.js, loaded only when needed). */
export async function uploadedPdfText(upload: UploadedResumePdf): Promise<string> {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(uploadedPdfBytes(upload));
  let text = "";
  for (let n = 1; n <= pdf.numPages; n++) {
    const { items } = await (await pdf.getPage(n)).getTextContent();
    for (const item of items) if ("str" in item) text += item.str + (item.hasEOL ? "\n" : "");
    text += "\n";
  }
  return text;
}

/**
 * Reads what an uploaded PDF says about each profile entry, for tailoring.
 * A PDF with no readable text (a scan) gives empty wording, so tailoring falls
 * back to the profile as before.
 */
export async function readUploadWording(upload: UploadedResumePdf, profile: Profile): Promise<UploadedResumePdf> {
  let wording = emptyResumeOverrides();
  try {
    wording = wordingFromResumeText(profile, await uploadedPdfText(upload)).overrides;
  } catch {
    // Unreadable PDF: keep the profile's wording.
  }
  return { ...upload, wording, wordingFor: profileEntryKey(profile) };
}

/** True when this résumé's active upload hasn't been read against the current profile. */
export function uploadNeedsReading(doc: ResumeDoc, profile: Profile): boolean {
  const upload = activeUpload(doc);
  return Boolean(upload && (profile.experience.length || profile.projects.length) && upload.wordingFor !== profileEntryKey(profile));
}

/**
 * This résumé's own edits with its active upload's wording on top: what
 * tailoring and its PDF start from. Mirrored in the extension's tailoringBase().
 */
export function resumeOverridesFor(doc: Pick<ResumeDoc, "overrides" | "uploadedPdf">): ResumeOverrides | undefined {
  const wording = activeUpload(doc)?.wording;
  if (!wording) return doc.overrides;
  const own = doc.overrides ?? emptyResumeOverrides();
  const merge = <T extends Record<string, object>>(a: T, b: T) => {
    const out: Record<string, object> = { ...a };
    for (const [id, entry] of Object.entries(b)) out[id] = { ...(a[id] ?? {}), ...entry };
    return out as T;
  };
  return {
    profileHeader: wording.profileHeader ? { ...own.profileHeader, ...wording.profileHeader } : own.profileHeader,
    experience: merge(own.experience, wording.experience),
    projects: merge(own.projects, wording.projects),
    education: merge(own.education, wording.education),
  };
}
