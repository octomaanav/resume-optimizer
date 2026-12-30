import { NextResponse } from "next/server";

import { currentUserId } from "@/auth";
import { cloudWorkspacesEnabled, loadCloudWorkspace, patchCloudWorkspace } from "@/app/lib/database/cloud-workspace";
import { WorkspacePatchSchema } from "@/app/lib/document-schemas";

export const runtime = "nodejs";

const DISABLED = "Cloud workspaces are disabled. Your data stays in device storage.";

function checkExpectedOwner(request: Request, userId: string) {
  const expectedOwner = request.headers.get("x-tailr-workspace-owner");
  return expectedOwner !== null && expectedOwner !== userId
    ? NextResponse.json({ error: "The app account changed. Connect & Sync again." }, { status: 409 })
    : null;
}

/**
 * GET /api/database/workspace/me — settings, documents, optimizations JSON.
 */
export async function GET(request: Request) {
  const userId = await currentUserId();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!cloudWorkspacesEnabled()) {
    return NextResponse.json({ error: DISABLED }, { status: 403 });
  }
  const ownerMismatch = checkExpectedOwner(request, userId);
  if (ownerMismatch) return ownerMismatch;

  try {
    return NextResponse.json({ workspace: await loadCloudWorkspace(userId) });
  } catch {
    return NextResponse.json({ error: "Workspace not found" }, { status: 500 });
  }
}

/**
 * PUT /api/database/workspace/me — partial patch; merged server-side
 * (see patchCloudWorkspace for the locking).
 */
export async function PUT(request: Request) {
  const userId = await currentUserId();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!cloudWorkspacesEnabled()) {
    return NextResponse.json({ error: DISABLED }, { status: 403 });
  }
  const ownerMismatch = checkExpectedOwner(request, userId);
  if (ownerMismatch) return ownerMismatch;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = WorkspacePatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  if (Object.keys(parsed.data).length === 0) {
    return NextResponse.json({ error: "Empty patch" }, { status: 400 });
  }

  try {
    return NextResponse.json({ workspace: await patchCloudWorkspace(userId, parsed.data) });
  } catch (error) {
    console.error("[workspace] save failed:", error);
    return NextResponse.json({ error: "Your changes couldn't be saved. Try again in a moment." }, { status: 500 });
  }
}
