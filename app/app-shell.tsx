"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  ArrowUpRight,
  CirclePlay,
  FileText,
  FolderOpen,
  Home,
  KanbanSquare,
  MessageSquare,
  MessageSquareText,
  Puzzle,
  Search,
  Settings,
  Sparkles,
  User,
} from "lucide-react";

import { AuthHeader } from "./components/auth-header";
import { NavLinkPending } from "./components/nav-link-pending";
import { ThemeToggle } from "./components/theme-toggle";
import { ProductTour, openProductTour } from "./components/tour/product-tour";
import { MakerCredits, Mark } from "./components/brand";
import { WorkspaceProvider, useWorkspace } from "./lib/workspace-context";
import { isWorkspaceEmpty } from "./lib/workspace-empty";
import { CHROME_EXTENSION_URL, feedbackMailto } from "./lib/constants";

type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
};

/*
 * Grouped by what the user is doing: the material they keep, then the work
 * of applying. Settings sits apart at the bottom.
 */
const navGroups: Array<{ label?: string; items: NavItem[] }> = [
  { items: [{ href: "/", label: "Home", icon: Home }] },
  {
    label: "Your material",
    items: [
      { href: "/profile", label: "Profile", icon: User },
      { href: "/resume-builder", label: "Resume", icon: FileText },
      { href: "/documents", label: "Documents", icon: FolderOpen },
      { href: "/application-questions", label: "Saved answers", icon: MessageSquareText },
    ],
  },
  {
    label: "Apply",
    items: [
      { href: "/optimize", label: "Tailor", icon: Sparkles },
      { href: "/jobs", label: "Find jobs", icon: Search },
      { href: "/applications", label: "Applications", icon: KanbanSquare },
    ],
  },
];
const settingsItem: NavItem = { href: "/settings", label: "Settings", icon: Settings };
const allItems = [...navGroups.flatMap((g) => g.items), settingsItem];

/** Page title for the top bar. */
function titleFor(pathname: string) {
  const item = allItems.find((i) => isActive(pathname, i.href));
  if (item) return item.label;
  if (pathname === "/login") return "Sign in";
  if (pathname === "/signup") return "Create account";
  if (pathname === "/privacy") return "Privacy";
  if (pathname.startsWith("/oauth/")) return "Connect an app";
  return "Document";
}

function NavLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const active = isActive(pathname, item.href);
  const Icon = item.icon;
  return (
    <Link href={item.href} aria-current={active ? "page" : undefined} className="workspace-nav-item">
      <Icon size={16} className="shrink-0" />
      <span className="truncate">{item.label}</span>
      <NavLinkPending />
    </Link>
  );
}

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  // A résumé's pages belong to Resume; a cover letter's to Documents.
  if (href === "/resume-builder" && /^\/resumes(\/|$)/.test(pathname)) return true;
  if (href === "/documents" && /^\/cover-letters(\/|$)/.test(pathname)) return true;
  return pathname === href || pathname.startsWith(href + "/");
}

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <WorkspaceProvider>
      <ShellBody>{children}</ShellBody>
    </WorkspaceProvider>
  );
}

/**
 * A brand-new visitor at `/` (no profile, no documents, no applications yet)
 * gets the bare marketing landing page — no app sidebar around it, since
 * that nav assumes you're already using the workspace it links to. Everyone
 * else, on every other route, gets the regular app chrome.
 */
function ShellBody({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { ready, profile, workspace, loadError } = useWorkspace();
  const { status } = useSession();
  // Signed-in users always get the app, even with nothing saved yet (fresh signup).
  const bare = pathname === "/" && status === "unauthenticated" && ready && !loadError && isWorkspaceEmpty(profile, workspace);

  if (bare) {
    return <>{children}</>;
  }

  return (
    <div className="workspace-shell min-h-screen bg-background text-foreground">
      <a href="#main-content" className="skip-link">Skip to content</a>
      <aside className="workspace-rail">
        <Link href="/" className="workspace-brand" aria-label="Tailr home">
          <span className="brand-mark" aria-hidden><Mark size={20} /></span>
          <span>Tailr</span>
        </Link>
        <nav className="workspace-nav" aria-label="Main navigation">
          {navGroups.map((group, i) => (
            <div key={group.label ?? i} className="contents">
              {group.label && <div className="rail-label">{group.label}</div>}
              {group.items.map((item) => <NavLink key={item.href} item={item} pathname={pathname} />)}
            </div>
          ))}
          <div className="contents md:hidden"><NavLink item={settingsItem} pathname={pathname} /></div>
        </nav>
        <div className="rail-footer">
          <a href={CHROME_EXTENSION_URL} target="_blank" rel="noopener noreferrer" className="workspace-nav-item">
            <Puzzle size={16} className="shrink-0" />
            <span className="truncate">Get the extension</span>
            <ArrowUpRight size={13} className="ml-auto shrink-0" />
          </a>
          <NavLink item={settingsItem} pathname={pathname} />
          <AuthHeader />
          <div className="px-1"><ThemeToggle /></div>
        </div>
      </aside>
      <div className="workspace-body">
        <header className="workspace-topbar">
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{titleFor(pathname)}</span>
          <button
            type="button"
            onClick={() => openProductTour()}
            aria-label="Take the tour"
            title="A quick tour of every feature"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 text-[13px] text-muted transition-colors hover:bg-surface-sunken hover:text-foreground"
          >
            <CirclePlay size={14} className="shrink-0" />
            <span className="hidden sm:inline">Tour</span>
          </button>
          <a
            href={feedbackMailto(pathname)}
            aria-label="Send feedback"
            title="Send feedback by email"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 text-[13px] text-muted transition-colors hover:bg-surface-sunken hover:text-foreground"
          >
            <MessageSquare size={14} className="shrink-0" />
            <span className="hidden sm:inline">Send feedback</span>
          </a>
          {/* The rail's footer (account, sign out) is hidden on phones; keep it reachable. */}
          <div className="flex shrink-0 items-center md:hidden">
            <AuthHeader compact />
          </div>
        </header>
        <main id="main-content" tabIndex={-1} className="workspace-main">
          <div key={pathname} className="reveal">
            <WorkspaceGuard loadError={loadError}>{children}</WorkspaceGuard>
          </div>
          <footer className="mt-12 border-t border-border pt-4 text-xs text-muted">
            <MakerCredits />
          </footer>
        </main>
      </div>
      <ProductTour />
    </div>
  );
}

function WorkspaceGuard({ children, loadError }: { children: React.ReactNode; loadError: string | null }) {
  const { refresh } = useWorkspace();
  return <>
    {loadError ? <div role="alert" className="mb-4 rounded-xl border border-red-300 bg-red-50 p-4 text-red-900 dark:bg-red-950 dark:text-red-100">
      <p>Could not load your workspace: {loadError}. Editing is paused to protect your saved data.</p>
      <button type="button" onClick={() => void refresh()} className="mt-2 rounded border px-3 py-1">Retry loading</button>
    </div> : null}
    <fieldset disabled={Boolean(loadError)} className="min-w-0 border-0 p-0 m-0">{children}</fieldset>
  </>;
}
