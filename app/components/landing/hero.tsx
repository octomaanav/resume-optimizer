"use client";
import Link from "next/link";
import { ScanLine, LockKeyhole } from "lucide-react";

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
          <a className="land-btn land-outline" href="#workflow">
            How it works
          </a>
        </div>
        <div className="mt-5 text-sm text-muted flex gap-2 items-center">
          <LockKeyhole size={15} />
          Local-first · No account required to start.
        </div>
      </div>
      <Artwork systems={systems} onSwitch={onSwitch} />
    </section>
  );
}
