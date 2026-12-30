"use client";

/*
 * Animated demos for the product tour. Each scene is a small mock of the real
 * screen drawn in HTML/CSS (no video files to download, and it follows the
 * light/dark theme). Animations run once with a delay (`--d`) and the tour
 * remounts the scene to loop it. An element's resting style is its final
 * frame, so with reduced motion every scene just shows the finished state.
 *
 * Sizes are in em: the stage sets 1em = 1/48 of its width, so a scene drawn
 * for a 480px-wide stage scales to any width.
 */
import type { CSSProperties, ReactNode } from "react";
import { Check, Download, FileText, Lock, MousePointer2, Send, Sparkles, User } from "lucide-react";
import type { TourSceneId } from "./tour-steps";

/** How long one pass of a scene lasts before it starts again, in ms. */
export const SCENE_LOOP_MS = 8000;

type Vars = Record<`--${string}`, string>;
const at = (delay: number, extra: Vars = {}): CSSProperties => ({ "--d": `${delay}s`, ...extra }) as CSSProperties;

function Win({ title, children, className = "" }: { title: string; children: ReactNode; className?: string }) {
  return (
    <div className={`m-win ${className}`}>
      <div className="m-win-bar"><i /><i /><i /><span>{title}</span></div>
      <div className="m-win-body">{children}</div>
    </div>
  );
}

/** A grey text placeholder that "types" in from the left. */
function Line({ w, d, tone }: { w: number; d: number; tone?: "strong" | "accent" }) {
  return <span className={`m-line t-grow ${tone ? `m-line-${tone}` : ""}`} style={at(d, { "--w": `${w}%` })} />;
}

function Cursor({ d, from, to, press }: { d: number; from: [number, number]; to: [number, number]; press: number }) {
  return (
    <span
      className="m-cursor t-move"
      style={at(d, { "--fx": `${from[0]}%`, "--fy": `${from[1]}%`, "--tx": `${to[0]}%`, "--ty": `${to[1]}%` })}
      aria-hidden
    >
      <span className="t-press-cursor" style={at(press)}><MousePointer2 /></span>
    </span>
  );
}

function Welcome() {
  const nodes = [
    { label: "Profile", Icon: User },
    { label: "Résumé", Icon: FileText },
    { label: "Tailor", Icon: Sparkles },
    { label: "Apply", Icon: Send },
  ];
  return (
    <div className="s-welcome">
      <div className="s-welcome-row">
        {nodes.map((n, i) => (
          <div key={n.label} className="contents">
            {i > 0 && <span className="s-welcome-link"><span className="t-grow-x" style={at(0.3 + i * 0.8 - 0.4)} /></span>}
            <div className="s-welcome-node t-pop" style={at(0.3 + i * 0.8)}>
              <span className="s-welcome-icon"><n.Icon /></span>
              <span>{n.label}</span>
            </div>
          </div>
        ))}
      </div>
      <div className="s-welcome-cards">
        {["Résumé for Stripe", "Cover letter for Figma", "Answer: “Why Notion?”"].map((t, i) => (
          <div key={t} className="m-card t-rise" style={at(3.6 + i * 0.35)}>
            <FileText /><span>{t}</span><Check className="m-good" />
          </div>
        ))}
      </div>
    </div>
  );
}

function Profile() {
  const entries = [
    { kind: "Experience", title: "Software Engineer · Acme", w: [92, 78] },
    { kind: "Project", title: "Open-source CLI · 2k stars", w: [84, 66] },
    { kind: "Education", title: "B.S. Computer Science", w: [58] },
  ];
  return (
    <Win title="Profile">
      <div className="s-profile">
        <div className="s-profile-basics">
          <span className="m-avatar t-pop" style={at(0.2)}>AK</span>
          <div className="m-stack">
            <Line w={56} d={0.4} tone="strong" />
            <Line w={80} d={0.8} />
          </div>
          <span className="m-pill m-pill-good t-pop" style={at(5)}><Check />Saved</span>
        </div>
        {entries.map((e, i) => (
          <div key={e.kind} className="m-entry t-slide" style={at(1.4 + i * 1.1)}>
            <span className="m-tag">{e.kind}</span>
            <strong>{e.title}</strong>
            {e.w.map((w, j) => <Line key={j} w={w} d={1.7 + i * 1.1 + j * 0.25} />)}
          </div>
        ))}
      </div>
    </Win>
  );
}

function Resume() {
  return (
    <div className="s-resume">
      <div className="s-resume-templates">
        {["Jake", "Modern", "Compact", "Classic"].map((t, i) => (
          <div key={t} className={`s-resume-swatch t-rise s-swatch-${i}`} style={at(0.2 + i * 0.15)}>
            <span /><span /><span />
            <em>{t}</em>
          </div>
        ))}
        <span className="s-resume-ring t-shift" style={at(1.4, { "--fx": "0px", "--fy": "0px", "--tx": "0px", "--ty": "calc(100% + 0.6em)" })} />
      </div>
      <div className="s-resume-sheet">
        <div className="s-resume-head t-fade" style={at(0.5)}><b>Alex Kim</b><small>alex@kim.dev · github.com/alexk</small></div>
        {["Experience", "Projects", "Skills"].map((section, s) => (
          <div key={section} className="s-resume-section">
            <span className="s-resume-h t-fade" style={at(0.9 + s * 0.9)}>{section}</span>
            {(s === 2 ? [80] : [94, 86, 72]).map((w, i) => <Line key={i} w={w - s * 6} d={1.1 + s * 0.9 + i * 0.2} />)}
          </div>
        ))}
        <span className="m-btn m-btn-accent s-resume-dl t-press" style={at(4.3)}><Download />Download PDF</span>
        <span className="m-pill m-pill-good s-resume-done t-pop" style={at(4.8)}><Check />resume.pdf · 1 page</span>
        <Cursor d={3.4} from={[30, 30]} to={[74, 93]} press={4.2} />
      </div>
    </div>
  );
}

function Answers() {
  return (
    <div className="s-answers">
      <Win title="Saved answers" className="s-answers-saved">
        <div className="m-qa t-rise" style={at(0.2)}>
          <span className="m-q">Are you authorized to work in the US?</span>
          <span className="m-a t-type" style={at(0.7)}>Yes, no sponsorship needed</span>
        </div>
        <div className="m-qa t-rise" style={at(1.4)}>
          <span className="m-q">Tell us about a project you&apos;re proud of.</span>
          <Line w={96} d={1.9} /><Line w={88} d={2.1} /><Line w={52} d={2.3} />
        </div>
      </Win>
      <div className="s-answers-arrow t-fade" style={at(3)}>↓ reused on every form</div>
      <Win title="jobs.lever.co · Application" className="s-answers-form">
        <span className="m-label">Are you legally authorized to work in the US? *</span>
        <span className="m-field">
          <span className="t-type" style={at(3.6)}>Yes, no sponsorship needed</span>
        </span>
        <span className="m-pill m-pill-soft t-pop" style={at(4.3)}>From Saved answers</span>
      </Win>
    </div>
  );
}

function Tailor() {
  return (
    <div className="s-tailor">
      <Win title="Job posting" className="s-tailor-jd">
        <p>
          We&apos;re hiring a backend engineer to build services in{" "}
          <mark className="t-hl" style={at(0.6)}>Python</mark> on{" "}
          <mark className="t-hl" style={at(1.0)}>AWS</mark>, deploy with{" "}
          <mark className="t-hl" style={at(1.4)}>Kubernetes</mark> and own{" "}
          <mark className="t-hl" style={at(1.8)}>Postgres</mark> performance.
        </p>
        <Line w={90} d={0.2} /><Line w={70} d={0.3} />
      </Win>
      <span className="s-tailor-arrow t-pop" style={at(2.3)}><Sparkles /></span>
      <Win title="Tailored résumé" className="s-tailor-out">
        {[
          ["Built", "Python", "ingest service handling 40k events/min"],
          ["Moved deploys to", "Kubernetes", "on AWS, cutting release time"],
          ["Tuned", "Postgres", "queries behind the billing API"],
        ].map(([a, k, b], i) => (
          <div key={k} className="s-tailor-bullet t-slide" style={at(2.7 + i * 0.5)}>
            • {a} <b className="m-kw t-pop" style={at(3 + i * 0.5)}>{k}</b> {b}
          </div>
        ))}
        <div className="s-tailor-score">
          <span>Keyword match</span>
          <span className="s-tailor-bar"><i className="t-fill-from" style={at(4.6, { "--from": "42%", "--to": "87%" })} /></span>
          <span className="s-tailor-num">
            <em className="t-out" style={at(4.6)}>42%</em>
            <b className="t-fade" style={at(5.4)}>87%</b>
          </span>
        </div>
      </Win>
    </div>
  );
}

function Jobs() {
  const jobs = [
    ["Stripe", "Backend Engineer", "92%"],
    ["Figma", "Platform Engineer", "85%"],
    ["Notion", "Software Engineer, Infra", "71%"],
  ];
  return (
    <div className="s-jobs">
      <Win title="Find jobs" className="s-jobs-list">
        {jobs.map(([co, role, score], i) => (
          <div key={co} className="s-jobs-row t-slide" style={at(0.3 + i * 0.4)}>
            <span className="m-logo">{co[0]}</span>
            <span className="m-stack"><b>{role}</b><small>{co} · Remote</small></span>
            <span className="m-pill m-pill-soft">{score} match</span>
          </div>
        ))}
      </Win>
      <Win title="Applications" className="s-jobs-board">
        <div className="s-board">
          {["Applied", "Interview", "Offer"].map((c, i) => (
            <div key={c} className="s-board-col t-fade" style={at(1.8 + i * 0.15)}>
              <span className="s-board-h">{c}</span>
              {i === 0 && <span className="s-board-card ghost" />}
            </div>
          ))}
          <span className="s-board-mover t-shift" style={at(3.2, { "--fx": "0px", "--fy": "0px", "--tx": "calc(100% + 0.6em)", "--ty": "0px" })}>
            <span className="s-board-mover-inner t-shift" style={at(4.6, { "--fx": "0px", "--fy": "0px", "--tx": "calc(100% + 1.6em)", "--ty": "0px" })}>
              <span className="s-board-card t-pop" style={at(2.4)}>Stripe<small>Backend Engineer</small></span>
            </span>
          </span>
        </div>
      </Win>
    </div>
  );
}

function Extension() {
  const fields = [
    ["Full name", "Alex Kim"],
    ["Email", "alex@kim.dev"],
    ["Current company", "Acme"],
    ["Why do you want to join?", "I've used your API for two years…"],
  ];
  return (
    <Win title="boards.greenhouse.io · Backend Engineer" className="s-ext">
      <div className="s-ext-split">
        <div className="s-ext-form">
          {fields.map(([label, value], i) => (
            <div key={label} className="s-ext-field">
              <span className="m-label">{label}</span>
              <span className="m-field">
                <span className="t-type" style={at(2.7 + i * 0.45)}>{value}</span>
                <Check className="m-good t-pop" style={at(2.9 + i * 0.45)} />
              </span>
            </div>
          ))}
          <span className="m-upload"><span className="t-pop m-pill m-pill-soft" style={at(4.8)}><FileText />resume.pdf attached</span></span>
        </div>
        <div className="s-ext-side">
          <span className="s-ext-brand">Tailr</span>
          <span className="m-pill m-pill-soft t-fade" style={at(0.4)}>12 fields found</span>
          <span className="m-btn m-btn-accent t-press" style={at(2.1)}><Sparkles />Autofill</span>
          <Line w={84} d={0.6} /><Line w={60} d={0.8} />
          <span className="s-ext-done t-rise" style={at(5.4)}>Ready. Review it, then press Submit yourself.</span>
        </div>
      </div>
      <Cursor d={1.1} from={[25, 80]} to={[85, 41]} press={2} />
    </Win>
  );
}

function AiApps() {
  const calls = [
    ["find_jobs", "5 openings that match"],
    ["prepare_applications", "5 tabs autofilled"],
    ["tailor_and_attach_resume", "5 résumés attached"],
  ];
  return (
    <Win title="Claude" className="s-ai">
      <div className="s-ai-user t-rise" style={at(0.2)}>
        <span className="t-type" style={at(0.4)}>Find 5 backend jobs that fit me and prepare the applications.</span>
      </div>
      <div className="s-ai-bot">
        {calls.map(([tool, result], i) => (
          <div key={tool} className="s-ai-call t-slide" style={at(2 + i * 0.8)}>
            <span className="m-mono">tailr · {tool}</span>
            <span className="s-ai-result t-fade" style={at(2.5 + i * 0.8)}><Check className="m-good" />{result}</span>
          </div>
        ))}
        <div className="s-ai-tabs">
          {["Stripe", "Figma", "Notion", "Ramp", "Linear"].map((t, i) => (
            <span key={t} className="m-tab t-pop" style={at(4.6 + i * 0.15)}>{t}<i /></span>
          ))}
        </div>
        <span className="s-ai-reply t-fade" style={at(5.6)}>All 5 are ready for you to review in Chrome.</span>
      </div>
    </Win>
  );
}

function Settings() {
  const providers = ["Gemini", "Claude", "OpenAI", "Groq", "Ollama", "Mistral"];
  return (
    <Win title="Settings · AI provider" className="s-settings">
      <div className="s-settings-grid">
        {providers.map((p, i) => (
          <span key={p} className={`s-settings-card t-rise ${i === 1 ? "s-pick" : ""}`} style={at(0.2 + i * 0.1)}>
            {p}
            {i === 1 && <span className="s-settings-ring t-pop" style={at(2.1)} />}
          </span>
        ))}
      </div>
      <span className="m-label">API key</span>
      <span className="m-field m-mono"><span className="t-type" style={at(2.8)}>sk-ant-••••••••••••••••••</span></span>
      <div className="s-settings-foot">
        <span className="m-pill m-pill-good t-pop" style={at(4.4)}><Check />Connected</span>
        <span className="s-settings-lock t-fade" style={at(4.8)}><Lock />Stays in this browser</span>
      </div>
      <Cursor d={1} from={[80, 85]} to={[48, 22]} press={2} />
    </Win>
  );
}

const SCENES: Record<TourSceneId, () => ReactNode> = {
  welcome: Welcome,
  profile: Profile,
  resume: Resume,
  answers: Answers,
  tailor: Tailor,
  jobs: Jobs,
  extension: Extension,
  "ai-apps": AiApps,
  settings: Settings,
};

export function TourScene({ id }: { id: TourSceneId }) {
  const Scene = SCENES[id];
  return <div className="tour-scene" aria-hidden><Scene /></div>;
}
