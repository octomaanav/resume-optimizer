"use client";
import { useState } from "react";
import { Mark, CompanyMark, MakerCredits } from "../brand";
import Link from "next/link";
import { Puzzle, Check, Plus, RotateCcw, ArrowUpRight, Star } from "lucide-react";
import { CHROME_EXTENSION_URL, GITHUB_REPO_URL } from "../../lib/constants";
const questions = [
  [
    "Do I need an account?",
    "Yes, a free one. Sign in with Google, GitHub or an email and password. Your account keeps your profile, documents and saved answers in sync across devices and in the Chrome extension.",
  ],
  [
    "Where does my information go?",
    "Your profile and documents are stored in your Tailr account. To write, Tailr sends the parts of your profile a draft needs, plus the job posting, to the AI provider you pick (Gemini, Claude, OpenAI and others). Your API keys never leave your device.",
  ],
  [
    "Can I edit what Tailr writes?",
    "Yes. Compare a suggested change with your profile, edit the draft, and save a separate document for each role. Your original profile stays intact.",
  ],
  [
    "Does Tailr submit applications for me?",
    "You control submission. The Chrome extension helps fill the form and adds a record to Applications after you submit. You can also add a job manually.",
  ],
  [
    "Can I self-host Tailr and control my own data?",
    "Yes. Tailr is open source—clone the repo to run your own instance, keep full control of your data, and customize templates, prompts, or tools to your liking. A GitHub star is always appreciated.",
  ],
];
import { jobs } from "./demo-data";
import { feedbackMailto } from "@/app/lib/constants";
export default function More({ systems }: { systems: boolean }) {
  const job = jobs[Number(systems)];

  const [stage, set] = useState(0);
  return (
    <>
      <section className="extension wrap" id="extension">
        <div className="land-panel browser">
          <div className="flex gap-2 p-4 items-center bg-surface-sunken border-b border-border">
            <Puzzle size={18} />
            <span className="text-sm text-muted">Careers / Application</span>
            <div className="ml-auto">
              <Mark size={23} />
            </div>
          </div>
          <div className="p-5 sm:p-8">
            <div className="flex gap-3 items-center mb-6">
              <CompanyMark name={job.company} />
              <h3>
                {job.role} at {job.company}
              </h3>
            </div>
            <div aria-live="polite">
              {stage === 2 ? (
                <div className="reveal py-6">
                  <Check className="text-good mb-3" />
                  <h3>Logged in Applications</h3>
                  <p className="text-muted">
                    {job.company} · {job.role} · Applied
                  </p>
                </div>
              ) : (
                ["Full name", "Email address"].map((label, i) => (
                  <div key={label} className="mb-3 text-sm">
                    {label}
                    <div className="p-2.5 border border-border rounded-md mt-1 min-h-11">
                      {stage === 1 && (
                        <div className="unfold flex justify-between items-center text-base">
                          {["Alex Morgan", "alex@example.com"][i]}
                          <Check size={16} className="text-good" />
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
            <button
              className="land-btn land-primary w-full mt-3"
              onClick={() => set((stage + 1) % 3)}
            >
              {stage === 2 ? <RotateCcw size={16} /> : null}
              {
                ["Autofill with Tailr", "Simulate submission", "Try again"][
                  stage
                ]
              }
            </button>
          </div>
        </div>
        <div>
          <div className="flex items-center gap-2 mb-5 text-accent font-medium">
            <Puzzle size={20} />
            Chrome extension
          </div>
          <h2 className="display">
            Fill the form.
            <br />
            <em>Keep the record.</em>
          </h2>
          <p className="text-muted text-lg max-w-md mt-5">
            Try the sample form. One click fills your details. Once you submit,
            Tailr adds the job to your tracker so you can leave the tab behind.
          </p>
          <a href={CHROME_EXTENSION_URL} target="_blank" rel="noopener noreferrer" className="land-btn land-primary mt-7 inline-flex">
            <Puzzle size={18} /> Add to Chrome <ArrowUpRight size={16} />
          </a>
        </div>
      </section>
      <section id="faq" className="faq wrap border-t border-border">
        <h2 className="display">Questions</h2>
        <div>
          {questions.map(([q, a]) => (
            <details key={q} className="border-b border-border">
              <summary className="flex items-center gap-4 justify-between py-6 font-medium text-lg">
                {q}
                <Plus size={19} />
              </summary>
              <p className="text-muted pb-6 max-w-xl">{a}</p>
            </details>
          ))}
        </div>
      </section>
      <section className="cta bg-wash">
        <div className="wrap flex flex-wrap justify-between items-center gap-8">
          <div>
            <h2 className="display">
              Start with <em>your profile.</em>
            </h2>
            <p className="mt-3 max-w-xl text-sm text-muted">
              Want full control of your data and workflows? Clone the repo to self-host and customize Tailr to your liking—a star is appreciated.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="land-btn land-outline"
            >
              <Star size={16} /> Star / Clone repo
            </a>
            <Link href="/signup" className="land-btn land-primary">
              Get started
            </Link>
          </div>
        </div>
      </section>
      <footer className="wrap py-9 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4">
          <span className="land-brand inline-flex items-center gap-2">
            <Mark />
            Tailr
          </span>
          <MakerCredits className="text-sm text-muted" />
        </div>
        <nav aria-label="Footer" className="flex flex-wrap items-center gap-5 text-sm text-muted">
          <a href={GITHUB_REPO_URL} target="_blank" rel="noopener noreferrer" className="hover:text-foreground">GitHub</a>
          <a href={CHROME_EXTENSION_URL} target="_blank" rel="noopener noreferrer" className="hover:text-foreground">Chrome extension</a>
          <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
          <Link href="/signup" className="hover:text-foreground">Create an account</Link>
          <a href={feedbackMailto("/")} className="hover:text-foreground">Send feedback</a>
        </nav>
      </footer>
    </>
  );
}
