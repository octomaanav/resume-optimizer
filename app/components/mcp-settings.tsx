"use client";

/**
 * Settings → AI apps & MCP: how to connect Claude, ChatGPT, Cursor and other
 * MCP clients to Tailr, personal access tokens, and connected apps.
 * Server side: /api/mcp/tokens, app/lib/mcp/.
 */
import { useCallback, useEffect, useState } from "react";
import { Check, Copy, KeyRound, Plug, Trash2 } from "lucide-react";

import { Tile, buttonDanger, buttonPrimary, buttonSecondary, inputClass, inputMonoClass } from "./ui";

type Scope = "read" | "write" | "ai";
type PersonalToken = { id: string; name: string; prefix: string; scopes: Scope[]; createdAt: string; lastUsedAt: string | null; expiresAt: string | null };
type ConnectedApp = { id: string; name: string; scopes: Scope[]; connectedAt: string; lastUsedAt: string | null };
type Overview = { mcpUrl: string; cloudWorkspaces: boolean; personal: PersonalToken[]; apps: ConnectedApp[] };

const SCOPE_TEXT: Record<Scope, string> = {
  read: "Read profile & documents",
  write: "Edit profile & saved answers",
  ai: "Run Tailr's AI writing",
};

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "never");

function CopyField({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <input readOnly aria-label={label} value={value} className={`${inputMonoClass} min-w-0 flex-1`} onFocus={(e) => e.currentTarget.select()} />
      <button
        type="button"
        className={buttonSecondary}
        onClick={() => void navigator.clipboard.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}
      >
        {copied ? <Check size={14} /> : <Copy size={14} />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

export function McpSettings() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<Scope[]>(["read"]);
  const [expires, setExpires] = useState<string>("90");
  const [created, setCreated] = useState<{ id: string; token: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/mcp/tokens", { cache: "no-store" });
    if (res.status === 401) return setError("Sign in to connect AI apps.");
    if (!res.ok) return setError("Couldn't load your connections.");
    setError("");
    setData(await res.json());
  }, []);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void load(); });
    return () => { active = false; };
  }, [load]);

  async function create() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/mcp/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), scopes, expiresInDays: expires === "never" ? null : Number(expires) }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Couldn't create the token.");
      setCreated({ id: body.id, token: body.token, name: name.trim() });
      setName("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't create the token.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string, what: string) {
    if (!window.confirm(`${what}? Apps using it stop working right away.`)) return;
    const res = await fetch(`/api/mcp/tokens/${id}`, { method: "DELETE" });
    if (!res.ok) setError("Couldn't revoke it. Try again.");
    // Don't leave a revoked token on screen as if it could still be used.
    else setCreated((c) => (c?.id === id ? null : c));
    await load();
  }

  const url = data?.mcpUrl ?? "";
  const claudeCode = created ? `claude mcp add --transport http tailr ${url} --header "Authorization: Bearer ${created.token}"` : "";
  const jsonConfig = created ? JSON.stringify({ mcpServers: { tailr: { url, headers: { Authorization: `Bearer ${created.token}` } } } }, null, 2) : "";

  return (
    <Tile
      span={6}
      title={<span id="mcp">AI apps &amp; MCP</span>}
      icon={<Plug size={16} />}
      description="Let Claude, ChatGPT, Cursor or any app that supports the Model Context Protocol use your Tailr profile, documents and writing checks."
    >
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap gap-6">
          <div className="min-w-0 flex-1 basis-80">
            <p className="text-sm font-medium">Connect an app with sign-in (OAuth)</p>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              In claude.ai or Claude Desktop: Settings → Connectors → Add custom connector. In ChatGPT: Settings → Connectors (developer mode). Paste this address; the app opens a Tailr page where you approve it.
            </p>
            <div className="mt-3">{url ? <CopyField value={url} label="MCP server address" /> : <p className="text-xs text-muted">Loading…</p>}</div>
            {data && !data.cloudWorkspaces && (
              <p className="mt-3 rounded-md border border-border bg-surface-sunken p-3 text-xs leading-relaxed text-muted">
                This server keeps your profile and documents in your browser, so an app connected this way can only use tools that don&apos;t need them (like job keywords). For full access, use the local bridge below: it reaches your browser data through the Tailr extension.
              </p>
            )}
          </div>

          <div className="min-w-0 flex-1 basis-80">
            <p className="text-sm font-medium">Local bridge (desktop apps + your browser)</p>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              For Claude Desktop, Claude Code, Cursor and other apps on this computer. It works through the Tailr Chrome extension, so it can use your Tailr data and device API keys, find jobs, prepare multiple applications in parallel (<code className="font-mono">/apply</code>), and fill forms ready to review. Install needs Node.js 20+ and automatically configures Claude Desktop, Claude Code, and Cursor:
            </p>
            <div className="mt-3">
              {url ? (
                <CopyField value={`curl -fsSL ${new URL(url).origin}/tailr-mcp.mjs -o tailr-mcp.mjs && node tailr-mcp.mjs install --extension-id=<id>`} label="Bridge setup command" />
              ) : (
                <p className="text-xs text-muted">Loading…</p>
              )}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              Open the Tailr sidebar (<strong className="font-medium text-foreground">Settings → AI apps</strong>) to copy this command with your extension&apos;s ID already filled in and check your live bridge connection. AI apps can only use job pages, plus sites you allow in the sidebar.
            </p>
          </div>
        </div>

        <div className="border-t border-border pt-5">
          <p className="flex items-center gap-1.5 text-sm font-medium"><KeyRound size={14} /> Personal access tokens</p>
          <p className="mt-1 text-xs leading-relaxed text-muted">For apps that take a bearer token instead of signing in (Claude Code, Cursor, scripts). Treat a token like a password.</p>

          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="flex min-w-48 flex-1 flex-col gap-1.5 text-xs font-medium">
              Name
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Claude Code on laptop" maxLength={100} className={inputClass} />
            </label>
            <fieldset className="flex flex-wrap gap-3 text-xs">
              <legend className="sr-only">Permissions</legend>
              {(Object.keys(SCOPE_TEXT) as Scope[]).map((s) => (
                <label key={s} className="flex items-center gap-1.5">
                  <input type="checkbox" checked={scopes.includes(s)} onChange={(e) => setScopes((cur) => (e.target.checked ? [...cur, s] : cur.filter((x) => x !== s)))} />
                  {SCOPE_TEXT[s]}
                </label>
              ))}
            </fieldset>
            <label className="flex flex-col gap-1.5 text-xs font-medium">
              Expires
              <select value={expires} onChange={(e) => setExpires(e.target.value)} className={inputClass}>
                <option value="30">in 30 days</option>
                <option value="90">in 90 days</option>
                <option value="365">in a year</option>
                <option value="never">never</option>
              </select>
            </label>
            <button type="button" className={buttonPrimary} disabled={busy || !name.trim() || !scopes.length} onClick={() => void create()}>
              Create token
            </button>
          </div>

          {created && (
            <div className="mt-4 flex flex-col gap-2 rounded-md border border-accent p-3 text-xs">
              <p className="font-medium">Copy “{created.name}” now. It won&apos;t be shown again.</p>
              <CopyField value={created.token} label="New token" />
              <p className="mt-2 text-muted">Claude Code:</p>
              <CopyField value={claudeCode} label="Claude Code command" />
              <p className="mt-2 text-muted">Apps configured with JSON (Cursor&apos;s mcp.json and similar):</p>
              <pre className="overflow-x-auto rounded-md bg-surface-sunken p-3 text-[11px]">{jsonConfig}</pre>
              <button type="button" className={`${buttonSecondary} self-start`} onClick={() => setCreated(null)}>Done</button>
            </div>
          )}

          {!!data?.personal.length && (
            <ul className="mt-4 divide-y divide-border rounded-md border border-border">
              {data.personal.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-xs">
                  <span className="font-medium">{t.name}</span>
                  <code className="text-muted">{t.prefix}…</code>
                  <span className="text-muted">{t.scopes.join(", ")}</span>
                  <span className="text-muted">last used {when(t.lastUsedAt)}{t.expiresAt ? ` · expires ${when(t.expiresAt)}` : ""}</span>
                  <button type="button" className={`${buttonDanger} ml-auto`} onClick={() => void revoke(t.id, `Revoke “${t.name}”`)}><Trash2 size={13} />Revoke</button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="border-t border-border pt-5">
          <p className="text-sm font-medium">Connected apps</p>
          {data && !data.apps.length && <p className="mt-1 text-xs text-muted">No apps connected with sign-in yet.</p>}
          {!!data?.apps.length && (
            <ul className="mt-3 divide-y divide-border rounded-md border border-border">
              {data.apps.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-xs">
                  <span className="font-medium">{a.name}</span>
                  <span className="text-muted">{a.scopes.join(", ")}</span>
                  <span className="text-muted">connected {when(a.connectedAt)} · last used {when(a.lastUsedAt)}</span>
                  <button type="button" className={`${buttonDanger} ml-auto`} onClick={() => void revoke(a.id, `Disconnect ${a.name}`)}><Trash2 size={13} />Disconnect</button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      </div>
    </Tile>
  );
}
