import { currentUserId } from "@/auth";
import { generateForUser } from "@/app/lib/ai-generate";

export const runtime = "nodejs";
export const maxDuration = 300;

/** All AI generation (résumé, cover letter, application answer, profile bullet). Logic: app/lib/ai-generate.ts. */
export async function POST(req: Request) {
  const userId = await currentUserId();
  if (!userId) return new Response("Unauthorized", { status: 401 });
  return generateForUser(req, userId);
}
