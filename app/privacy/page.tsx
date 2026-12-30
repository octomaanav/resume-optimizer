import type { Metadata } from "next";

import { PageHeader } from "../components/ui";

export const metadata: Metadata = {
  title: "Privacy policy · Tailr",
  description: "What the Tailr web app and Chrome extension store, where it lives, and who it is sent to.",
};

const UPDATED = "December 28, 2026";
const REPO_ISSUES = "https://github.com/octomaanav/resume-optimizer/issues";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg">{title}</h2>
      <div className="flex flex-col gap-2 text-sm leading-relaxed text-muted [&_li]:ml-5 [&_li]:list-disc [&_strong]:text-foreground">
        {children}
      </div>
    </section>
  );
}

/**
 * Public privacy policy for the hosted app and the Chrome Web Store listing.
 * Keep it in step with the code: storage-policy.ts (what stays on the device),
 * the extension's chrome.storage keys, and the AI request headers.
 */
export default function PrivacyPage() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-8">
      <PageHeader
        eyebrow="Legal"
        title="Privacy policy"
        description={`Covers the Tailr web app and the Tailr Chrome extension. Last updated ${UPDATED}.`}
      />

      <Section title="The short version">
        <ul>
          <li>Your profile, résumés, cover letters and saved answers are saved to your account on our server, so they&apos;re the same on every device. They&apos;re used only to run Tailr for you.</li>
          <li>To sign you in, it also keeps your name, email, and a password hash or the Google/GitHub account you sign in with.</li>
          <li>AI features use your own API key for the provider you pick. Your key stays on your device, is never saved on our server, and is sent only with the request it is needed for.</li>
          <li>No ads, no analytics, no tracking, and nothing is sold or shared for marketing.</li>
        </ul>
      </Section>

      <Section title="What the server stores">
        <p>
          <strong>Account details.</strong> Your name, email address and profile picture (if your Google or
          GitHub account has one), plus either a bcrypt hash of your password or the link to the Google or
          GitHub account you signed in with. This is used only to sign you in.
        </p>
        <p>
          <strong>AI app connections, if you make any.</strong> When you create an access token or connect an
          AI app (Claude, ChatGPT and others, under Settings → AI apps &amp; MCP), the server keeps a one-way hash
          of each token, its name, its permissions, the app&apos;s name and redirect address, and when it was
          last used, so it can check the token and you can revoke it. The token itself is never stored.
        </p>
        <p>
          <strong>Your workspace.</strong> Your profile, résumés, cover letters, saved answers, notes, settings
          (other than API keys) and saved AI results are stored with your account, so the web app, the extension
          and AI apps you connect all see the same data. Nobody else can read it, and it isn&apos;t used for
          anything but running Tailr for you. You can download an encrypted backup from Settings → Your data.
        </p>
      </Section>

      <Section title="What passes through the server without being kept">
        <ul>
          <li>
            <strong>PDF builds.</strong> To make a résumé or cover-letter PDF, the document text is sent to the
            server, compiled, and returned. The finished PDF may stay in server memory for a short time so a
            repeat download is fast; it is gone when the server restarts.
          </li>
          <li>
            <strong>AI requests.</strong> When you ask for a tailored résumé, cover letter or answer, the parts of
            your profile and the job posting that request needs are sent through the server to the AI provider
            you chose (for example Anthropic, OpenAI or Google), with your API key. The server doesn&apos;t save the
            request, the reply or your key. The provider handles the request under its own privacy policy.
          </li>
        </ul>
      </Section>

      <Section title="The Chrome extension">
        <p>The extension only works with the Tailr web app address set in its settings. It:</p>
        <ul>
          <li>
            <strong>Reads the page you are on</strong> (the job description and the application form&apos;s fields)
            when you open its sidebar, so it can match keywords and fill in the form.
          </li>
          <li>
            <strong>Fills in forms</strong> with answers from your own profile and saved answers, and attaches
            your résumé or cover-letter PDF when you ask it to. You review and submit the application yourself.
          </li>
          <li>
            <strong>Keeps a list of your applications</strong>: when it autofills a form or you submit one, it
            records the company, role, page address and job description in Applications in your Tailr
            workspace (your account, or this browser if you don&apos;t sign in). You can turn this off in the
            sidebar&apos;s settings and edit or delete any entry.
          </li>
          <li>
            <strong>Stores on your device</strong> (Chrome&apos;s extension storage): its settings, your AI provider
            choice and API key, a copy of your profile and saved answers synced from the web app, and the last
            résumé PDF it built.
          </li>
          <li>
            <strong>Sends data only to the Tailr web app</strong>, and from there to the AI provider you picked,
            as described above. It doesn&apos;t send your browsing history anywhere and doesn&apos;t read pages
            you don&apos;t open the sidebar on.
          </li>
        </ul>
        <p>
          <strong>Optional local AI bridge.</strong> If you install the TailR MCP bridge on your computer, AI apps
          you run there (such as Claude Desktop or Cursor) can ask the extension to do the same things: read the
          page in a tab, open job postings, fill a form and move through its steps, attach your PDFs, and read or
          change your profile, notes and saved answers. They can press an application&apos;s Submit button only if
          you turn on &quot;Let AI apps submit applications&quot; in the sidebar, up to the daily limit you set; each
          application sent this way is listed there, and that list is kept only in this browser. Only
          job pages (job boards, application forms, pages with a jobs or apply address) and sites you allow in the
          sidebar&apos;s Settings → AI apps are reachable this way; other tabs aren&apos;t shown to the AI app. The
          bridge talks to the extension through Chrome&apos;s native messaging, only on your computer; the
          extension still sends data only to the Tailr web app. Without the bridge installed, the extension never
          uses this permission. The AI app itself, and the model it uses, handle what they receive under their own
          privacy policies.
        </p>
        <p>
          It asks for access to all websites because job applications are hosted on many different sites and
          often inside embedded frames from another domain.
        </p>
      </Section>

      <Section title="Your choices">
        <ul>
          <li>Delete documents and answers in the web app at any time. API keys are kept only in your browser; clearing the site&apos;s storage removes them.</li>
          <li>Remove the extension to delete everything it stored.</li>
          <li>Remove or change your AI key in Settings whenever you like.</li>
          <li>
            To have your account deleted from the server, open an issue at{" "}
            <a className="text-accent underline" href={REPO_ISSUES}>
              github.com/octomaanav/resume-optimizer
            </a>{" "}
            saying so. Don&apos;t post your email there; we&apos;ll arrange the details privately.
          </li>
        </ul>
      </Section>

      <Section title="Changes">
        <p>
          If this policy changes, the new version will be posted on this page with a new date. The source code is
          public, so you can check exactly what the app and extension do.
        </p>
      </Section>
    </div>
  );
}
