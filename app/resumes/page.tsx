import { redirect } from "next/navigation";

/**
 * The resume list moved into the Resume builder hub, which also carries
 * templates, tailoring and bullet rewriting. Kept as a redirect so existing
 * links and bookmarks still land somewhere sensible.
 */
export default function ResumesPage() {
  redirect("/resume-builder");
}
