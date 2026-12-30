/**
 * Résumés uploaded as a finished PDF (Word, Google Docs, etc.) instead of
 * built from the global profile. Client-safe: used by the Resume pages to read
 * a file and reconstruct visual lines, and by the PDF routes to hand back bytes.
 */
import { MAX_RESUME_UPLOAD_BYTES } from "./constants";
import { emptyResumeOverrides, type ResumeDoc, type ResumeOverrides } from "./document-schemas";
import type { Profile } from "./profile-model";
import { parseResumeTextToProfile, profileEntryKey, wordingFromResumeText } from "./resume-text-import";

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
  if (!looksLikePdf(bytes)) {
    const isWordDoc = /\.(docx?|rtf)$/i.test(file.name);
    return {
      error: isWordDoc
        ? "Export your Word document as a PDF first (File → Save As / Export → PDF), then upload the .pdf."
        : "That isn't a PDF. Export your résumé as a PDF and upload that.",
    };
  }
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

export function extractedProfileHasContent(p: Profile | undefined | null): boolean {
  return Boolean(
    p && (p.experience.length > 0 || p.projects.length > 0 || p.education.length > 0 || p.skillCategories.length > 0 || p.skills.length > 0),
  );
}

type PositionedRun = { str: string; x: number; y: number; endX: number; fontSize: number };

function normalizeWingdingBullets(str: string): string {
  // Microsoft Word Symbol/Wingdings bullet glyphs often extract in the Private Use Area.
  return str.replace(/[\uf0b7\uf0a7\uf0d8\uf076\uf0fc]/g, "•");
}

function reconstructLines(runs: PositionedRun[]): string[] {
  if (!runs.length) return [];
  // Cluster runs by baseline Y descending (top of page first).
  const sorted = [...runs].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PositionedRun[][] = [];
  for (const run of sorted) {
    const tol = Math.max(3, run.fontSize * 0.45);
    const existing = rows.find((r) => Math.abs(r[0].y - run.y) <= tol);
    if (existing) existing.push(run);
    else rows.push([run]);
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    let line = "";
    let prevEnd = row[0].x;
    for (const run of row) {
      const gap = run.x - prevEnd;
      const fs = Math.max(6, run.fontSize || 10);
      if (line) {
        if (gap > fs * 1.4 && !line.endsWith(" ")) line += "   ";
        else if (gap > fs * 0.16 && !line.endsWith(" ") && !run.str.startsWith(" ")) line += " ";
      }
      line += run.str;
      prevEnd = Math.max(prevEnd, run.endX);
    }
    return line.trim();
  }).filter(Boolean);
}

function extractPageTextWithLayout(rawItems: Array<Record<string, unknown>>, pageWidth: number): string {
  const runs: PositionedRun[] = [];
  for (const raw of rawItems) {
    if (typeof raw.str !== "string") continue;
    const str = normalizeWingdingBullets(raw.str);
    if (!str.trim()) continue;
    const tr = Array.isArray(raw.transform) ? (raw.transform as number[]) : [10, 0, 0, 10, 0, 0];
    const x = Number(tr[4] ?? 0);
    const y = Number(tr[5] ?? 0);
    const fontSize = Math.hypot(Number(tr[0] ?? 10), Number(tr[1] ?? 0)) || Number(raw.height ?? 10) || 10;
    const width = Number(raw.width ?? str.length * fontSize * 0.45);
    runs.push({ str, x, y, endX: x + width, fontSize });
  }
  if (!runs.length) return "";

  // Detect a two-column Word layout (sidebar + main body) vs single-column with right-aligned dates.
  const splitX = pageWidth > 200 ? pageWidth * 0.38 : 220;
  const spansAcrossSplit = runs.filter((r) => r.x < splitX - 15 && r.endX > splitX + 25).length;
  const yBuckets = new Map<number, { leftLen: number; rightLen: number }>();
  for (const r of runs) {
    const key = Math.round(r.y / 6);
    const b = yBuckets.get(key) ?? { leftLen: 0, rightLen: 0 };
    if (r.endX <= splitX + 10) b.leftLen += r.str.trim().length;
    else if (r.x >= splitX - 10) b.rightLen += r.str.trim().length;
    yBuckets.set(key, b);
  }
  const overlappingRows = [...yBuckets.values()].filter((b) => b.leftLen >= 8 && b.rightLen >= 25).length;
  if (spansAcrossSplit <= 2 && overlappingRows >= 4) {
    const leftRuns = runs.filter((r) => r.x < splitX);
    const rightRuns = runs.filter((r) => r.x >= splitX);
    return [...reconstructLines(leftRuns), ...reconstructLines(rightRuns)].join("\n");
  }
  return reconstructLines(runs).join("\n");
}

/** The PDF's text reconstructed using X/Y item positions (Word/Docs/LaTeX-safe). */
export async function uploadedPdfText(upload: UploadedResumePdf): Promise<string> {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(uploadedPdfBytes(upload));
  const pages: string[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const viewport = page.getViewport({ scale: 1 });
    const { items } = await page.getTextContent();
    const layoutText = extractPageTextWithLayout(items as unknown as Array<Record<string, unknown>>, viewport.width);
    if (layoutText) {
      pages.push(layoutText);
    } else {
      let fallback = "";
      for (const item of items) if ("str" in item) fallback += String(item.str) + (item.hasEOL ? "\n" : "");
      if (fallback.trim()) pages.push(fallback);
    }
  }
  return pages.join("\n");
}

/**
 * Reads what an uploaded PDF says both as a standalone parsed profile
 * (`extractedProfile`) and as per-entry wording overrides (`wording`).
 * A PDF with no readable text (a scan) leaves empty fields gracefully.
 */
export async function readUploadWording(upload: UploadedResumePdf, profile: Profile): Promise<UploadedResumePdf> {
  let wording = emptyResumeOverrides();
  let extractedProfile: Profile | undefined;
  try {
    const text = await uploadedPdfText(upload);
    wording = wordingFromResumeText(profile, text).overrides;
    extractedProfile = parseResumeTextToProfile(text, profile).profile;
  } catch {
    // Unreadable PDF: keep whatever profile fallback exists.
  }
  return { ...upload, wording, wordingFor: profileEntryKey(profile), extractedProfile };
}

/** True when this résumé's active upload needs reading or re-indexing against the profile. */
export function uploadNeedsReading(doc: ResumeDoc, profile: Profile): boolean {
  const upload = activeUpload(doc);
  if (!upload || upload.editedManually) return false;
  if (!upload.extractedProfile) return true;
  return Boolean((profile.experience.length || profile.projects.length) && upload.wordingFor !== profileEntryKey(profile));
}

/**
 * This résumé's own edits with its active upload's wording on top: what
 * tailoring and its PDF start from when no separate `extractedProfile` is used.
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
