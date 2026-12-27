import { NextResponse } from "next/server";

import { currentUserId } from "@/auth";
import { cloudWorkspacesEnabled, loadCloudProfile, saveCloudProfile } from "@/app/lib/database/cloud-workspace";
import { ProfileSchema } from "@/app/lib/profile-model";

export const runtime = "nodejs";

const DISABLED = "Cloud workspaces are disabled. Your data stays in device storage.";

/**
 * GET /api/database/profiles/me — full Profile JSON for the signed-in user.
 * Creates an empty profile row if none exists.
 */
export async function GET() {
  const userId = await currentUserId();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!cloudWorkspacesEnabled()) {
    return NextResponse.json({ error: DISABLED }, { status: 403 });
  }
  try {
    return NextResponse.json({ profile: await loadCloudProfile(userId) });
  } catch {
    return NextResponse.json({ error: "Profile could not be created" }, { status: 500 });
  }
}

/**
 * PUT /api/database/profiles/me — replace profile with validated body.
 */
export async function PUT(request: Request) {
  const userId = await currentUserId();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!cloudWorkspacesEnabled()) {
    return NextResponse.json({ error: DISABLED }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = ProfileSchema.safeParse(
    body && typeof body === "object" && "profile" in body
      ? (body as { profile: unknown }).profile
      : body,
  );
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  await saveCloudProfile(userId, parsed.data);
  return NextResponse.json({ profile: parsed.data });
}
