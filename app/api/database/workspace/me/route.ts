import { NextResponse } from "next/server";

import { currentUserId } from "@/auth";
import { cloudWorkspacesEnabled, loadCloudWorkspace, patchCloudWorkspace } from "@/app/lib/database/cloud-workspace";
import { WorkspacePatchSchema } from "@/app/lib/document-schemas";

export const runtime = "nodejs";

const DISABLED = "Cloud workspaces are disabled. Your data stays in device storage.";

/**
 * GET /api/database/workspace/me — settings, documents, optimizations JSON.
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
  } catch {
    return NextResponse.json({ error: "Workspace read failed" }, { status: 500 });
  }
}
