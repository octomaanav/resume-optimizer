"use client";
import Link from "next/link";
import { ArrowUpRight, ScanLine, LockKeyhole, Puzzle } from "lucide-react";
import { CHROME_EXTENSION_URL, GITHUB_REPO_URL } from "../../lib/constants";

import Artwork from "./artwork";
import Sky from "./sky";
export default function Hero({
  systems,
  onSwitch,
}: {
  systems: boolean;
  onSwitch: () => void;
}) {
  return (
    <section className="hero wrap">
      <Sky />
      <div className="hero-copy reveal">
        <h1>
          One profile.
          <br />
          <em>Every application.</em>
        </h1>
        <p>
          Turn your experience into a résumé and cover letter for each role.
          Autofill the application and track what happens next.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link className="land-btn land-primary" href="/optimize">
            <ScanLine size={18} /> Tailor an application
          </Link>
          <a className="land-btn land-outline" href={CHROME_EXTENSION_URL} target="_blank" rel="noopener noreferrer">
            <Puzzle size={18} /> Add to Chrome — free
          </a>
          <a className="land-btn land-outline" href={GITHUB_REPO_URL} target="_blank" rel="noopener noreferrer">
            GitHub <ArrowUpRight size={18} aria-hidden />
          </a>
        </div>
        <div className="mt-5 text-sm text-muted flex gap-2 items-center">
          <LockKeyhole size={15} />
          Free · Sign in with Google, GitHub or email · Your API keys stay on your device
        </div>
      </div>
      <Artwork systems={systems} onSwitch={onSwitch} />
    </section>
  );
}
