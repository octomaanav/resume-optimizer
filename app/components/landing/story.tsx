"use client";
import { useEffect, useState, useRef } from "react";
import {
  UserRound,
  FilePenLine,
  Send,
  PanelsTopLeft,
  Check,
  BriefcaseBusiness,
  GraduationCap,
  Paperclip,
} from "lucide-react";
import { CompanyMark, Mark } from "../brand";
import { jobs, profile, draft } from "./demo-data";

const steps = [
  {
    label: "Profile",
    Icon: UserRound,
    title: "Put the facts",
    em: "in one place.",
    text: "Add your work, projects, education, and skills once. Keep the details you usually cut for space. A different role might need them.",
  },
  {
    label: "Tailor",
    Icon: FilePenLine,
    title: "Lead with",
    em: "what fits.",
    text: "Paste a job description. Tailr uses your profile to draft a résumé, cover letter, or answer. Compare the wording with your original before you save it.",
  },
  {
    label: "Apply",
    Icon: Send,
    title: "Skip the",
    em: "repeat typing.",
    text: "Open the application in Chrome. Fill the fields from your profile, attach your tailored résumé, then review and submit it yourself.",
  },
  {
    label: "Track",
    Icon: PanelsTopLeft,
    title: "Know where",
    em: "you stand.",
    text: "The extension logs your submission in Applications. Follow each role from the first email to an interview or offer, with your notes alongside it.",
  },
];
function Example({ index, systems }: { index: number; systems: boolean }) {
  const job = jobs[Number(systems)];
  const [original, showOriginal] = useState(false);
  const result = draft(profile, job, "Résumé");

  return (
    <div className="sample land-panel">
      <div className="flex gap-4 items-center pb-5 border-b border-border">
        {index === 0 ? (
          <div className="size-11 rounded-full bg-wash grid place-items-center text-accent font-bold">
            AM
          </div>
        ) : (
          <CompanyMark name={job.company} />
        )}
        <div>
          <h3>{index === 0 ? "Alex Morgan" : job.role}</h3>
          <div className="text-muted text-sm">
            {index === 0
              ? "Product Designer · Brooklyn, NY"
              : job.company + " · " + job.location}
          </div>
        </div>
      </div>
      <div key={index} className="step-content pt-5">
        {index === 0 && (
          <>
            <h3 className="flex gap-2 items-center">
              <BriefcaseBusiness size={18} />
              {systems ? "Projects" : "Experience"}
            </h3>
            <p className="mt-3 font-medium">
              {systems
                ? "Atlas component library"
                : "Product Designer at Forma"}
            </p>
            <p className="text-muted mt-1">
              {systems
                ? "I built 38 accessible components in Figma with two engineers."
                : "I redesigned onboarding. Activation went up 24%."}
            </p>
            <div className="flex gap-2 items-center border-t border-border mt-4 pt-4">
              <GraduationCap size={19} /> BFA in Interaction Design
            </div>
          </>
        )}
        {index === 1 && (
          <>
            <p className="land-eyebrow">From the listing</p>
            <p className="text-muted mt-2">
              &ldquo;{job.description.split(".")[0]}.&rdquo;
            </p>
            <div className="flex gap-2 items-center justify-between mt-5">
              <p className="land-eyebrow">
                {original ? "Profile" : "Tailored résumé"}
              </p>
              <button
                className="text-accent text-sm font-semibold underline underline-offset-4"
                onClick={() => showOriginal(!original)}
              >
                {original ? "See edit" : "See original"}
              </button>
            </div>
            <p
              key={String(original)}
              aria-live="polite"
              className="text-accent bg-wash p-3 rounded-lg mt-3 unfold"
            >
              {original
                ? systems
                  ? profile.projects
                  : "I redesigned onboarding. Activation went up 24%."
                : result.sentence}
            </p>
          </>
        )}
        {index === 2 && (
          <>
            {[
              "Alex Morgan",
              "alex@example.com",
              "Alex_Morgan_" + job.company + ".pdf",
            ].map((x, i) => (
              <div
                key={x}
                className="preview-field flex items-center gap-2 border border-border rounded-lg p-3 mb-2"
              >
                {i === 2 && <Paperclip size={16} />}
                {x}
                <Check className="text-accent ml-auto" size={17} />
              </div>
            ))}
          </>
        )}
        {index === 3 && (
          <ol className="timeline-preview grid gap-5">
            {["Applied via Chrome", "Recruiter screen", "Design interview"].map(
              (x, i) => (
                <li className="flex gap-3 items-center" key={x}>
                  <Check size={18} className="text-accent" />
                  {x}
                  <span className="text-muted text-sm ml-auto">
                    Dec {[4, 8, 12][i]}
                  </span>
                </li>
              ),
            )}
          </ol>
        )}
      </div>
    </div>
  );
}
const pinned =
  "(min-width: 900px) and (min-height: 680px) and (prefers-reduced-motion: no-preference)";
export default function Story({ systems }: { systems: boolean }) {
  const root = useRef<HTMLElement>(null),
    pin = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const el = root.current!,
      mq = matchMedia(pinned);

    function update() {
      const bounds = el.getBoundingClientRect();
      if (bounds.bottom < 0 || bounds.top > innerHeight) return;
      if (!pin.current) return; // unmounting: a last scroll event can arrive after the ref is cleared
      if (mq.matches) {
        const delta = Math.max(1, el.offsetHeight - pin.current.offsetHeight);
        const progress = Math.min(1, Math.max(0, -bounds.top / delta));
        el.style.setProperty("--travel", 12.5 + 75 * progress + "%");
        setIndex(Math.round(progress * 3));
      } else {
        const cards = Array.from(el.querySelectorAll<HTMLElement>("article"));
        let best = Infinity,
          closest = 0;
        cards.forEach((c, i) => {
          const b = c.getBoundingClientRect(),
            d = Math.abs(b.top + b.height / 2 - innerHeight / 2);
          if (d < best) {
            best = d;
            closest = i;
          }
        });
        setIndex(closest);
      }
    }
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    mq.addEventListener("change", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      mq.removeEventListener("change", update);
    };
  }, []);
  function jump(i: number) {
    const el = root.current!;
    setIndex(i);
    el.style.setProperty("--travel", 12.5 + i * 25 + "%");
    if (matchMedia(pinned).matches)
      window.scrollBy({
        top:
          el.getBoundingClientRect().top +
          ((el.offsetHeight - pin.current!.offsetHeight) * i) / 3,
        behavior: "instant",
      });
    else
      el.querySelectorAll("article")[i].scrollIntoView({
        block: "start",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
  }
  return (
    <section
      id="workflow"
      aria-label="How it works"
      ref={root}
      className="story wrap"
    >
      <div ref={pin} className="story-pin">
        <nav aria-label="Application steps" className="step-nav">
          {steps.map(({ Icon, label }, i) => (
            <button
              key={label}
              aria-current={index === i ? "step" : undefined}
              onClick={() => jump(i)}
            >
              <Icon size={22} />
              {label}
            </button>
          ))}
          <div
            className="plane-stop"
            aria-hidden
            style={{ left: (index + 0.5) * 25 + "%" }}
          >
            <Mark size={23} />
          </div>
        </nav>
        <div className="chapters">
          {steps.map(({ Icon, label, title, text, em }, i) => (
            <article className={index === i ? "current" : ""} key={label}>
              <div className="chapter-copy">
                <div className="chapter-label">
                  <Icon size={18} />
                  {label}
                </div>
                <h2 className="display">
                  {title}
                  <br />
                  <em>{em}</em>
                </h2>
                <p className="mt-5 text-muted text-lg">{text}</p>
                <div className="chapter-action">
                  {i < 3 ? (
                    <button onClick={() => jump(i + 1)}>
                      {
                        [
                          "See the tailored version",
                          "Preview the form",
                          "See the timeline",
                        ][i]
                      }
                    </button>
                  ) : (
                    <a href="#extension">Try the extension demo</a>
                  )}
                </div>
              </div>
              <Example index={i} systems={systems} />
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
