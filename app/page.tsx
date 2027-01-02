"use client";

import { useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { ArrowRight, ArrowUpRight, Check, Copy, FileText, Mail, MessageSquareText, Plus, Puzzle, Sparkles, Star } from "lucide-react";
import { CHROME_EXTENSION_URL, GITHUB_REPO_URL } from "./lib/constants";
import { useWorkspace } from "./lib/workspace-context";
import { buttonPrimary, buttonSecondary } from "./components/ui";
import { formatListTimestamp } from "./lib/format-date";
import { hasAiKey } from "./lib/ai-client";
import { isWorkspaceEmpty } from "./lib/workspace-empty";
import Landing from "./components/landing/landing";

const SAMPLE_APPLY_PROMPT = "Use Tailr's /apply workflow: find 5 backend engineer jobs matching my profile and prepare all 5 applications in Chrome.";

const workflows = [
  { href: "/resume-builder", title: "Resume", detail: "Select the experience that fits the role.", icon: FileText },
  { href: "/optimize/cover-letter", title: "Cover letter", detail: "Connect your experience to the company.", icon: Mail },
  { href: "/optimize/application-question", title: "Application answer", detail: "Give a specific, grounded response.", icon: MessageSquareText },
];

export default function Home() {
  const { workspace, profile, ready } = useWorkspace();
  const { status } = useSession();
  if (status === "unauthenticated" && ready && isWorkspaceEmpty(profile, workspace)) {
    return <Landing />;
  }
  return <Dashboard />;
}

function Dashboard() {
  const { workspace, profile, ready } = useWorkspace();
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const documents = [
    ...workspace.resumes.map(doc => ({ ...doc, kind: "Resume", href: `/resumes/${doc.id}`, icon: FileText })),
    ...workspace.coverLetters.map(doc => ({ ...doc, kind: "Cover letter", href: `/cover-letters/${doc.id}`, icon: Mail })),
    ...workspace.applicationAnswerDocs.map(doc => ({ ...doc, kind: "Saved answer", href: `/application-questions/${doc.id}`, icon: MessageSquareText })),
  ].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 4);
  const total = workspace.resumes.length + workspace.coverLetters.length + workspace.applicationAnswerDocs.length;
  const tasks = [
    { href: "/profile", title: "Build your source profile", detail: "Experience, projects, education, and skills.", complete: Boolean(profile.name && profile.experience.length) },
    { href: "/documents", title: "Create a base document", detail: "A starting point you can reuse for every role.", complete: total > 0 },
    { href: "/settings", title: "Choose your AI provider", detail: "Pick a hosted API, an open-weight host, or a local model.", complete: hasAiKey(workspace.settings) },
  ];
  return <div>
    <div className="workbench-intro">
      <div>
        <h1 className="workbench-heading">{profile.name ? `Welcome back, ${profile.name.split(" ")[0]}` : "Welcome to Tailr"}</h1>
        <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-muted">Paste a job posting to get a tailored résumé, cover letter or answer built from your profile.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <a href={GITHUB_REPO_URL} target="_blank" rel="noopener noreferrer" className={buttonSecondary}>
          GitHub <ArrowUpRight size={14} aria-hidden />
        </a>
        <Link href="/optimize" className={buttonPrimary}><Sparkles size={15} />Tailor for a job</Link>
      </div>
    </div>
    <div className="workbench-columns" aria-busy={!ready}>
      <div>
        <div className="workbench-section-label"><h2>Recent documents</h2><Link href="/documents" className="text-xs font-normal text-muted hover:text-accent">View library <span aria-hidden>↗</span></Link></div>
        {!ready ? <p className="py-8 text-sm text-muted" role="status">Loading your workspace…</p> : documents.length ? <div className="workbench-list">{documents.map(doc => <Link href={doc.href} key={`${doc.kind}-${doc.id}`} className="workbench-row">
          <span className="workbench-row-icon"><doc.icon size={15} /></span>
          <span className="min-w-0 flex-1"><span className="workbench-row-title block truncate text-sm font-medium">{doc.title}</span><span className="mt-1 block text-xs text-muted">{doc.kind} · Updated {formatListTimestamp(doc.updatedAt)}</span></span>
          <ArrowRight size={14} className="shrink-0 text-faint" />
        </Link>)}</div> : <div className="workbench-panel"><h3 className="text-sm">No documents yet</h3><p className="mt-1 mb-4 text-sm text-muted leading-relaxed">Create a base résumé. Tailored versions are saved separately, so the original never changes.</p><Link href="/resumes/new" className={buttonSecondary}><Plus size={14} />Create a resume</Link></div>}
        <div className="mt-8 workbench-section-label"><h2>Tailor for a job</h2></div>
        <div className="workbench-list">{workflows.map(({ href, title, detail, icon: Icon }) => <Link href={href} key={href} className="workbench-row"><span className="workbench-row-icon"><Icon size={15} /></span><span className="flex-1 min-w-0"><span className="workbench-row-title text-sm font-medium">{title}</span><span className="block mt-0.5 text-xs text-muted">{detail}</span></span><ArrowRight size={14} className="text-faint shrink-0" /></Link>)}</div>
      </div>
      <div>
        <section className="workbench-panel" aria-labelledby="foundation-title">
          <h2 id="foundation-title" className="text-sm font-semibold">Get set up</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">{tasks.filter(t => t.complete).length} of {tasks.length} done</p>
          {tasks.map((task, index) => <Link href={task.href} key={task.href} className="workbench-task"><span className={`mt-px flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border text-[10px] ${ready && task.complete ? "border-accent bg-accent text-on-accent" : "border-border-hover text-muted"}`}>{ready && task.complete ? <Check size={12} /> : index + 1}</span><span><span className={`block text-[13px] font-medium ${ready && task.complete ? "text-muted line-through decoration-border-hover" : ""}`}>{task.title}</span><span className="block mt-0.5 text-xs leading-relaxed text-muted">{task.detail}</span></span></Link>)}
        </section>
        <section className="workbench-panel mt-4" aria-labelledby="extension-title">
          <h2 id="extension-title" className="text-sm font-semibold">Autonomous apply (Chrome + Claude)</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">Autofill applications, tailor résumés in parallel across 5 jobs at once, and attach PDFs from Chrome.</p>
          <ol className="mt-3 space-y-2.5 text-xs">
            <li className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border border-border-hover text-[10px] text-muted">4</span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">Install the Chrome extension</span>
                <span className="mt-0.5 block text-muted">Open any job page and click the Tailr icon to launch the sidebar.</span>
                <a href={CHROME_EXTENSION_URL} target="_blank" rel="noopener noreferrer" className={`${buttonSecondary} mt-2`}><Puzzle size={14} />Add to Chrome <ArrowUpRight size={14} /></a>
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border border-border-hover text-[10px] text-muted">5</span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">Connect Claude in one command</span>
                <span className="mt-0.5 block text-muted">In the sidebar (<strong className="font-medium text-foreground">Settings → AI apps</strong>), copy the one-line bridge setup. It auto-configures Claude Desktop, Claude Code &amp; Cursor.</span>
                <Link href="/settings#mcp" className="mt-1 inline-flex items-center gap-1 font-medium text-accent hover:underline">Bridge &amp; MCP settings <ArrowRight size={12} /></Link>
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border border-border-hover text-[10px] text-muted">6</span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">Try a sample prompt (or <code className="font-mono">/apply</code>)</span>
                <span className="mt-1 block rounded-md border border-border bg-surface-sunken px-2.5 py-2 text-[11px] leading-relaxed text-foreground break-words">
                  {SAMPLE_APPLY_PROMPT}
                </span>
                <button
                  type="button"
                  onClick={() => void navigator.clipboard.writeText(SAMPLE_APPLY_PROMPT).then(() => { setCopiedPrompt(true); setTimeout(() => setCopiedPrompt(false), 1800); }).catch(() => {})}
                  className={`${buttonSecondary} mt-2`}
                >
                  {copiedPrompt ? <Check size={13} /> : <Copy size={13} />}
                  {copiedPrompt ? "Copied prompt" : "Copy sample prompt"}
                </button>
              </span>
            </li>
          </ol>
        </section>
        <section className="workbench-panel mt-4" aria-labelledby="opensource-title">
          <h2 id="opensource-title" className="text-sm font-semibold">Self-host &amp; own your data</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Want full control of your data or to customize Tailr to your liking? Clone the repo and run your own copy — a star is appreciated!
          </p>
          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={`${buttonSecondary} mt-3`}
          >
            <Star size={14} /> Star or clone on GitHub <ArrowUpRight size={14} />
          </a>
        </section>
      </div>
    </div>
  </div>;
}
