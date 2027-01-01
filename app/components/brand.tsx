/**
 * The folded-page mark: a paper plane built from three flat triangles.
 * Shared by the app shell, the auth pages, and the marketing landing page
 * so the same brand mark recurs everywhere the product does.
 */
export function Mark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden>
      <path fill="var(--accent)" d="M0 13 39 2 25 37 16 23Z" />
      <path fill="var(--fold)" d="m12 19 27-17-23 21-4 8z" />
      <path fill="var(--wing)" d="M12 31 16 23 20 27Z" />
    </svg>
  );
}

/** Small company glyph used by the landing page's interactive example. */
export function CompanyMark({ name, size = 38 }: { name: string; size?: number }) {
  if (name === "Figma")
    return (
      <svg width={size} height={size} aria-hidden viewBox="0 0 32 32">
        <rect x="1" y="1" width="30" height="30" rx="8" fill="#17171d" />
        <path fill="#fd512d" d="M16 5h-3.7a3.7 3.7 0 000 7.4H16Z" />
        <path fill="#fe837a" d="M16 5h3.7a3.7 3.7 0 010 7.4H16Z" />
        <path fill="#a259ff" d="M16 12.4h-3.7a3.7 3.7 0 000 7.4H16Z" />
        <circle cx="19.7" cy="16.1" r="3.7" fill="#0acfef" />
        <path fill="#0acf83" d="M16 19.8h-3.7a3.7 3.7 0 103.7 3.7Z" />
      </svg>
    );
  if (name === "Linear")
    return (
      <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden className="shrink-0">
        <circle cx="20" cy="20" r="19" fill="currentColor" />
        <path
          d="M4.1 9.3 30.7 35.9M1.8 15.2 24.8 38.2M1 22.5 17.5 39"
          stroke="var(--surface)"
          strokeWidth="2.2"
        />
      </svg>
    );
  return (
    <span
      aria-hidden
      className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-light font-semibold text-accent-dark"
    >
      {name[0]}
    </span>
  );
}

/** Shared footer credit line linking to the makers. */
export function MakerCredits({ className = "" }: { className?: string }) {
  return (
    <span className={className}>
      made with ❤️{" "}
      <a
        href="https://manav-dev.web.app/"
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-foreground underline decoration-border-hover underline-offset-4 hover:text-accent hover:decoration-accent"
      >
        Manav
      </a>{" "}
      and{" "}
      <a
        href="https://www.linkedin.com/in/atharva-badgujar-80ab8920b/"
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-foreground underline decoration-border-hover underline-offset-4 hover:text-accent hover:decoration-accent"
      >
        Atharva
      </a>
    </span>
  );
}
