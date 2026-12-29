"use client";
import { useState } from "react";
import { Mark, CompanyMark } from "../brand";
import Link from "next/link";
import { Puzzle, Check, Plus, RotateCcw } from "lucide-react";
const questions = [
  [
    "Do I need an account?",
    "You can work locally without signing in. An account is optional if you want to sync your workspace across devices.",
  ],
  [
    "Where does my information go?",
    "Your workspace is stored in this browser by default. Choosing Gemini sends the information needed for generation to Google. Choose a local Ollama model to run generation on your device. Cloud sync is optional.",
  ],
  [
    "Can I edit what TailR writes?",
    "Yes. Compare a suggested change with your profile, edit the draft, and save a separate document for each role. Your original profile stays intact.",
  ],
  [
    "Does TailR submit applications for me?",
    "You control submission. The Chrome extension helps fill the form and adds a record to Applications after you submit. You can also add a job manually.",
  ],
];
import { jobs } from "./demo-data";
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
                ["Autofill with TailR", "Simulate submission", "Try again"][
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
            TailR adds the job to your tracker so you can leave the tab behind.
          </p>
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
          <h2 className="display">
            Start with <em>your profile.</em>
          </h2>
          <Link href="/signup" className="land-btn land-primary">
            Get started
          </Link>
        </div>
      </section>
      <footer className="wrap py-9 flex items-center justify-between">
        <span className="land-brand inline-flex items-center gap-2">
          <Mark />
          Tailr
        </span>
        <Link className="text-muted" href="/profile">
          Continue locally, no account
        </Link>
      </footer>
    </>
  );
}
