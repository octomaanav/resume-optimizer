"use client";

import Link from "next/link";
import { LogOut } from "lucide-react";
import { signOut, useSession } from "next-auth/react";

/** `compact` (the phone top bar) keeps only the avatar and the sign-out button. */
export function AuthHeader({ compact = false }: { compact?: boolean } = {}) {
  const { data: session, status } = useSession();

  if (status === "loading") {
    return <span className="mx-1 h-8 animate-pulse rounded-md bg-border/60" />;
  }

  if (!session?.user) {
    return (
      <Link
        href="/login"
        className="mx-1 flex h-8 items-center justify-center rounded-md bg-accent px-3 text-[13px] font-medium text-on-accent transition-colors hover:bg-accent-hover"
      >
        Sign in
      </Link>
    );
  }

  const label = session.user.name || session.user.email || "Signed in";

  return (
    <div className="flex min-w-0 items-center gap-2 px-1">
      <span aria-hidden={!compact} title={compact ? label : undefined} className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-[11px] font-semibold text-on-accent">
        {label.trim().charAt(0).toUpperCase()}
      </span>
      {compact ? null : (
        <span className="min-w-0 flex-1 truncate text-[13px] text-foreground" title={label}>
          {label}
        </span>
      )}
      <button
        type="button"
        onClick={() => void signOut({ callbackUrl: "/" })}
        aria-label="Sign out"
        title="Sign out"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-faint transition-colors hover:bg-surface-raised hover:text-foreground"
      >
        <LogOut size={14} />
      </button>
    </div>
  );
}
