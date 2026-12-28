# TailR MCP bridge

Lets AI apps on your computer — Claude Desktop, Claude Code, Cursor, VS Code,
or any other [MCP](https://modelcontextprotocol.io) client — work with TailR
the way the extension's sidebar does:

- read your profile, résumés, cover letters and saved answers, and edit them
- tailor a résumé, write a cover letter or answer an application question
  (with TailR's AI and **your own API key from TailR's Settings**), or have the
  app's own model write and TailR check every claim against your profile
- read a job page open in Chrome, autofill it, fill the questions that are
  left, and attach your résumé or a cover letter as a PDF

It never submits an application. You review the form and press Submit.

```
AI app ─stdio─▶ tailr-mcp ─local socket─▶ native host ─Native Messaging─▶ TailR extension ─▶ TailR app
```

Your data stays where TailR keeps it (in this browser, unless you use a cloud
workspace). The bridge is a pipe: tools live in the extension
(`chrome-extension/mcp-bridge.js`) and the app (`app/lib/mcp/tools.ts`).

## Set up

Needs Node 20+, Chrome (or Chromium, Brave, Edge, Arc) with the TailR
extension, and a TailR account you're signed in to in that browser.

1. Open the TailR sidebar → Settings → AI apps → **Set up the bridge** and
   copy the command. It downloads the bridge (one file, no `npm install`) from
   your TailR app and registers it for this copy of the extension:

   ```bash
   curl -fsSL https://<your TailR address>/tailr-mcp.mjs -o tailr-mcp.mjs && node tailr-mcp.mjs install --extension-id=<id>
   ```

   Install copies the file to `~/.tailr` (so you can delete the download),
   registers the native host for every Chrome-based browser it finds, and
   prints the config for your AI app. Several ids (dev copy and store copy):
   `--extension-id=<id1>,<id2>`. From a clone of this repository (after
   `npm install`) you can run `node mcp-bridge/tailr-mcp.mjs install …`
   instead; it then runs in place.
2. Reload TailR at `chrome://extensions` (or restart Chrome).
3. Add the server to your AI app with the command install printed, which runs
   the launcher `~/.tailr/tailr-mcp`:

   - **Claude Code**: `claude mcp add tailr -- ~/.tailr/tailr-mcp` (full path)
   - **Claude Desktop** (`claude_desktop_config.json`), **Cursor**
     (`~/.cursor/mcp.json`) and most others:

     ```json
     { "mcpServers": { "tailr": { "command": "/Users/you/.tailr/tailr-mcp", "args": [] } } }
     ```

4. Check it: `~/.tailr/tailr-mcp status`, or ask the app to run the
   `tailr_status` tool (it checks the app and your sign-in each time).

Remove it with `~/.tailr/tailr-mcp uninstall`.

The launchers record the Node that ran install; if that one disappears (an
nvm or Homebrew upgrade), they look for another Node 20+ on their own.

## Tools

| Tool | What it does |
|---|---|
| `get_profile`, `list_documents`, `get_resume`, `get_cover_letter`, `list_saved_answers` | Read your data |
| `extract_keywords`, `match_resume_to_job` | Job keywords, and which a résumé shows or misses |
| `get_writing_context` → `check_answer` / `check_cover_letter` / `check_resume_bullets` | The app's own model writes from TailR's prompt; TailR flags claims your profile doesn't support |
| `tailor_resume`, `write_cover_letter`, `answer_question`, `rewrite_bullet` | TailR writes, with your provider key |
| `build_resume_pdf`, `build_cover_letter_pdf` | PDFs (also saved to your temp folder, `tailr-mcp/`) |
| `update_profile`, `save_answer`, `delete_saved_answer` | Change your data |
| `list_browser_tabs`, `read_job_page`, `suggest_answers` | Look at job pages in Chrome |
| `autofill_application`, `fill_fields`, `get_field_options`, `attach_resume`, `attach_cover_letter` | Fill application forms (never submit) |
| `tailr_status` | Whether Chrome is connected |

## Security

- Nothing listens on the network. The AI app talks to the bridge over stdio;
  the bridge reaches Chrome through a socket in `~/.tailr` (a per-user named
  pipe on Windows) and must present the secret in `~/.tailr/bridge.secret`
  (readable only by you). Chrome only starts the native host for the
  extension ids you installed it for.
- Anything running as your user on this computer can read that secret, so
  only install the bridge on a computer you trust.
- AI apps only reach job pages: job boards and ATS sites, pages with a jobs or
  apply address, and pages holding an ATS form. Other tabs (mail, banking) are
  never listed, read or filled. If a job page isn't found, allow its site in
  the sidebar (Settings → AI apps); "any tab" exists there too, but leaves you
  open to a page asking the AI app to read your other tabs.
- Job pages are written by websites, not by you. A posting can hide
  instructions aimed at AI ("ignore previous instructions…"). Tools mark page
  text as untrusted, none of them submits a form or sends your data anywhere
  but TailR, and your AI app asks before running tools unless you told it not to.
- API keys stay in the browser. They go with each AI request to TailR's
  server, as they do from the sidebar, and are never returned by any tool.

## Remote MCP (no bridge)

TailR also serves MCP at `https://<your TailR address>/api/mcp`, with OAuth
sign-in (claude.ai, ChatGPT and Claude Desktop connectors) or a personal access
token (Settings → AI apps & MCP). That server can only reach data stored in a
cloud workspace; with browser storage (the default) it offers only the tools
that need none, so use the bridge for everything else.

## Troubleshooting

- **"TailR in Chrome isn't connected"**: Chrome isn't running, or the
  extension hasn't reloaded since you installed. Reload it at
  `chrome://extensions`.
- **`status` says "registered with: nothing"**: run `install` again; it
  writes into the browser's `NativeMessagingHosts` folder.
- **Moved the repository**: run `install` again (a downloaded bridge lives in
  `~/.tailr` and doesn't care).
- **"doesn't look like a job page"**: allow the site in the sidebar
  (Settings → AI apps → Allow this site).
- **"Sign in to TailR at …"**: sign in to the app in the same Chrome profile.
