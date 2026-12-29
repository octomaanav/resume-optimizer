import { headers } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { connection } from "next/server";
import { KeyRound, ShieldAlert } from "lucide-react";

import { auth } from "@/auth";
import { buttonPrimary, buttonSecondary } from "@/app/components/ui";
import { originFromHeaders, parseAuthorizeRequest, signConsent } from "@/app/lib/mcp/oauth";
import { SCOPE_LABELS } from "@/app/lib/mcp/tokens";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Where the app will send the user back to, as people read it: a host, or "the X app". */
function destination(uri: string) {
  try {
    const url = new URL(uri);
    if (url.protocol === "https:" || url.protocol === "http:") return url.host;
    return `the ${url.protocol.replace(":", "")} app on this computer`;
  } catch {
    return uri;
  }
}

function Problem({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-4 py-10 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-danger-light text-danger"><ShieldAlert size={20} /></span>
      <h1 className="text-2xl">{title}</h1>
      {children}
    </div>
  );
}

/**
 * OAuth consent: an AI app (claude.ai, ChatGPT, Claude Code, …) asks to use
 * TailR as the signed-in user. Apps arrive through /oauth/authorize
 * (route.ts), which already sent bad requests back and signed-out users to
 * /login; this page checks again and only explains when something's off.
 * Approving posts to /api/oauth/authorize, which sends the user back to the
 * app with a one-time code.
 */
export default async function ConsentPage({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const raw = await searchParams;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(raw)) if (typeof v === "string") params.set(k, v);

  const origin = originFromHeaders(await headers());
  const parsed = await parseAuthorizeRequest(params, origin);
  if (!parsed.ok) {
    return (
      <Problem title="Can’t connect this app">
        <p className="text-sm text-muted">{parsed.description}</p>
      </Problem>
    );
  }

  const session = await auth();
  if (!session?.user?.id) {
    return (
      <Problem title="Sign in to connect this app">
        <Link href={`/login?next=${encodeURIComponent(`/oauth/authorize?${params.toString()}`)}`} className={buttonPrimary}>Sign in</Link>
      </Problem>
    );
  }

  const { request } = parsed;
  const consent = signConsent(session.user.id, request);
  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-6 py-8">
      <div className="flex flex-col items-center gap-3 text-center">
        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent text-on-accent"><KeyRound size={20} /></span>
        <h1 className="text-2xl">Connect {request.clientName} to TailR?</h1>
        <p className="text-sm text-muted">
          Signed in as <span className="font-medium text-foreground">{session.user.email ?? session.user.name ?? "you"}</span>. After you approve, you&apos;ll go back to{" "}
          <span className="font-medium text-foreground">{destination(request.redirectUri)}</span>.
        </p>
      </div>

      <div className="rounded-lg border border-border bg-surface-raised p-4">
        <p className="mb-2 text-sm font-medium">It will be able to:</p>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-muted">
          {request.scopes.map((s) => <li key={s}>{SCOPE_LABELS[s]}</li>)}
        </ul>
      </div>

      <p className="text-xs text-muted">
        The name &ldquo;{request.clientName}&rdquo; is what the app calls itself; TailR can&apos;t verify it. Only approve if you just started connecting an app. You can disconnect it any time in Settings → AI apps &amp; MCP.
      </p>

      <form method="post" action="/api/oauth/authorize" className="flex gap-2">
        <input type="hidden" name="consent" value={consent} />
        <button type="submit" name="decision" value="deny" className={`${buttonSecondary} flex-1`}>Cancel</button>
        <button type="submit" name="decision" value="allow" className={`${buttonPrimary} flex-1`}>Allow</button>
      </form>
    </div>
  );
}
