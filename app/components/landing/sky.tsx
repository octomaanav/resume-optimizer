/** Contours share the direction of the near pass and fade before the type. */
export default function Sky() {
  return (
    <svg
      className="sky-field"
      aria-hidden
      viewBox="0 0 1440 700"
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient id="horizon" x1="0" x2="1" y2=".33">
          <stop stopColor="var(--iris)" />
          <stop offset=".45" stopColor="var(--sky)" />
          <stop offset=".82" stopColor="var(--lagoon)" />
          <stop offset="1" stopColor="var(--apricot)" />
        </linearGradient>
        <linearGradient id="edge" x2="0" y2="1">
          <stop stopColor="var(--sky)" />
          <stop offset=".6" stopColor="var(--iris)" />
          <stop offset="1" stopColor="var(--sky)" />
        </linearGradient>
      </defs>
      <path
        fill="url(#horizon)"
        opacity=".31"
        d="M280 700C1060 650 1010 110 1440 4V700Z"
      />
      <path
        fill="url(#edge)"
        opacity=".25"
        d="M350 700C930 660 1280 365 1440 90V700Z"
      />
      <g stroke="var(--surface)" strokeWidth="1.3" fill="none" opacity=".72">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <path
            key={i}
            d={`M330 700C950 650 1250 ${340 + 22 * i} 1440 ${55 + 30 * i}`}
          />
        ))}
      </g>
    </svg>
  );
}
