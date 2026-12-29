"use client";
import { useState } from "react";
import Hero from "./hero";
import Header from "./header";
import Story from "./story";
import More from "./more";
import "./landing.css";

/** The marketing front door — shown at `/` only to a visitor with no workspace yet. */
export default function Landing() {
  const [systems, setSystems] = useState(false);
  return (
    <>
      <Header />
      <main className="marketing">
        <Hero systems={systems} onSwitch={() => setSystems(!systems)} />
        <Story systems={systems} />
        <More systems={systems} key={String(systems)} />
      </main>
    </>
  );
}
