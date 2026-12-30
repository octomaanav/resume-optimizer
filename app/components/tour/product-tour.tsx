"use client";

import "./tour.css";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import { ArrowRight, ArrowUpRight, ChevronLeft, ChevronRight, X } from "lucide-react";
import { CHROME_EXTENSION_URL } from "../../lib/constants";
import { buttonPrimary, buttonSecondary } from "../ui";
import { TOUR_STEPS } from "./tour-steps";
import { SCENE_LOOP_MS, TourScene } from "./tour-scenes";

/** Bump to show the tour again to everyone after a big change. */
const SEEN_KEY = "tailr-tour-seen:v1";
const OPEN_EVENT = "tailr:open-tour";

/** Paths where a tour would get in the way (signing in, approving an app). */
const NO_AUTO_OPEN = [/^\/login/, /^\/signup/, /^\/oauth\//, /^\/privacy/];

/** Open the tour from anywhere in the app, e.g. a "Take the tour" button. */
export function openProductTour(step = 0) {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { step } }));
}

function markSeen() {
  try { localStorage.setItem(SEEN_KEY, String(Date.now())); } catch { /* private mode */ }
}

function hasSeen() {
  try { return Boolean(localStorage.getItem(SEEN_KEY)); } catch { return true; }
}

/**
 * The first-run walkthrough: a dialog with one chapter per feature, each with
 * a looping animated demo. It opens by itself once per browser (not under
 * automation, so end-to-end tests aren't blocked by it), and again whenever
 * `openProductTour()` is called.
 */
export function ProductTour() {
  const pathname = usePathname();
  const { status } = useSession();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [loop, setLoop] = useState(0);

  useEffect(() => {
    const onOpen = (e: Event) => {
      setStep((e as CustomEvent<{ step?: number }>).detail?.step ?? 0);
      setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (status === "loading" || hasSeen() || navigator.webdriver) return;
    if (NO_AUTO_OPEN.some((re) => re.test(pathname))) return;
    // Let the page paint first so the tour opens over something familiar.
    const t = setTimeout(() => { setStep(0); setOpen(true); }, 600);
    return () => clearTimeout(t);
  }, [status, pathname]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  // Replay the current scene on a loop while the dialog is visible.
  useEffect(() => {
    if (!open) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => { if (!document.hidden) setLoop((n) => n + 1); }, SCENE_LOOP_MS);
    return () => clearInterval(id);
  }, [open, step]);

  const close = useCallback(() => { markSeen(); setOpen(false); }, []);
  const go = useCallback((next: number) => {
    setStep(Math.max(0, Math.min(TOUR_STEPS.length - 1, next)));
    setLoop(0);
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowRight") go(step + 1);
    if (e.key === "ArrowLeft") go(step - 1);
  };

  const current = TOUR_STEPS[step];
  const last = step === TOUR_STEPS.length - 1;
  const ctaHref = current.external ? CHROME_EXTENSION_URL : current.href;

  return (
    <dialog
      ref={dialogRef}
      className="tour-dialog"
      aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); close(); }}
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
      onKeyDown={onKeyDown}
    >
      {open && (
        <div className="tour-card">
          <div className="tour-stage">
            <TourScene key={`${current.scene}-${loop}`} id={current.scene} />
            <span className="tour-count">{step + 1} / {TOUR_STEPS.length}</span>
          </div>
          <div className="tour-copy">
            <button type="button" className="tour-close" onClick={close} aria-label="Close the tour">
              <X size={16} />
            </button>
            <p className="tour-eyebrow">{current.eyebrow}</p>
            <h2 id={titleId} className="tour-title">{current.title}</h2>
            <p className="tour-body">{current.body}</p>
            <ul className="tour-points">
              {current.points.map((p) => <li key={p}>{p}</li>)}
            </ul>
            {current.where && <p className="tour-where">Find it in the sidebar: <b>{current.where}</b></p>}
            {ctaHref && (
              current.external
                ? <a href={ctaHref} target="_blank" rel="noopener noreferrer" className="tour-try">{current.cta} <ArrowUpRight size={13} /></a>
                : <Link href={ctaHref} onClick={close} className="tour-try">{current.cta} <ArrowRight size={13} /></Link>
            )}
            <div className="tour-nav">
              <div className="tour-dots" role="tablist" aria-label="Tour steps">
                {TOUR_STEPS.map((s, i) => (
                  <button
                    key={s.scene}
                    type="button"
                    role="tab"
                    aria-selected={i === step}
                    aria-label={`Step ${i + 1}: ${s.title}`}
                    className="tour-dot"
                    onClick={() => go(i)}
                  />
                ))}
              </div>
              <div className="tour-buttons">
                {step === 0
                  ? <button type="button" className={buttonSecondary} onClick={close}>Skip tour</button>
                  : <button type="button" className={buttonSecondary} onClick={() => go(step - 1)}><ChevronLeft size={14} />Back</button>}
                {last
                  ? <button type="button" className={buttonPrimary} onClick={close} autoFocus>Get started</button>
                  : <button type="button" className={buttonPrimary} onClick={() => go(step + 1)} autoFocus>
                      {step === 0 ? "Show me around" : "Next"}<ChevronRight size={14} />
                    </button>}
              </div>
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}
