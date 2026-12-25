/**
 * Résumés uploaded as a finished PDF instead of built from the profile.
 * Client-safe: used by the Resume pages to read a file, and by the PDF routes
 * to hand the stored bytes back.
 */
import { MAX_RESUME_UPLOAD_BYTES } from "./constants";
import type { ResumeDoc } from "./document-schemas";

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
