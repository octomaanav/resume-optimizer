"use client";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { useState } from "react";
import { Mark } from "../brand";
import { ThemeToggle } from "../theme-toggle";

export default function Header() {
  const [open, set] = useState(false);
  return (
    <header className="relative z-20 border-b border-border">
      <div className="wrap flex h-[76px] items-center justify-between">
        <Link href="/" aria-label="Tailr home" className="land-brand inline-flex items-center gap-2">
          <Mark />
          Tailr
        </Link>
        <nav
          aria-label="Main"
          className={`links ${open ? "expanded" : ""}`}
          onClick={() => set(false)}
        >
          <a href="#workflow">How it works</a>
          <a href="#extension">Chrome extension</a>
          <a href="#faq">FAQ</a>
          <Link className="md:hidden" href="/login">
            Sign in
          </Link>
        </nav>
        <div className="flex items-center gap-2 sm:gap-3">
          <ThemeToggle />
          <Link href="/login" className="land-btn hidden md:inline-flex px-3">
            Sign in
          </Link>
          <Link className="land-btn land-primary" href="/signup">
            Get started
          </Link>
          <button
            className="land-icon-btn md:hidden"
            aria-label="Menu"
            aria-expanded={open}
            onClick={() => set(!open)}
          >
            {open ? <X /> : <Menu />}
          </button>
        </div>
      </div>
    </header>
  );
}
