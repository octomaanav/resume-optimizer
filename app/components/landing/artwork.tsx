import Flight from "./flight";
import { Repeat2 } from "lucide-react";
import { CompanyMark } from "../brand";

/** Vector artwork stays sharp and scales with the document. The page is white paper in either theme. */
export default function Artwork({
  systems,
  onSwitch,
}: {
  systems: boolean;
  onSwitch: () => void;
}) {
  return (
    <div className="art">
      <Flight>
        <defs>
          <linearGradient id="paper" x2=".92" y2="1">
            <stop stopColor="white" />
            <stop offset=".68" stopColor="#fdfdff" />
            <stop offset="1" stopColor="#eff3ff" />
          </linearGradient>
        </defs>
        <g stroke="var(--grid)" strokeWidth="1.4">
          <path d="M46 158h14m-7-7v14M530 363h14m-7-7v14M215 31h14m-7-7v14M593 247h14m-7-7v14" />
        </g>
        <g className="sheet-shadow">
          <rect
            x="144"
            y="84"
            width="324"
            height="402"
            rx="9"
            fill="#8adbfa"
            stroke="#51c1f6"
            transform="rotate(9 306 285)"
          />
          <rect
            x="134"
            y="80"
            width="328"
            height="410"
            rx="9"
            fill="#b9c7ff"
            stroke="#8b9cff"
            transform="rotate(2 298 285)"
          />
        </g>
        <g transform="rotate(-9 285 285)">
          <rect
            className="sheet-shadow"
            x="114"
            y="64"
            width="337"
            height="425"
            rx="9"
            fill="url(#paper)"
            stroke="#d4deef"
          />
          <g transform="translate(145 95)" fill="#192038">
            <text
              fontFamily="var(--font-serif)"
              fontSize="39"
              y="31"
              letterSpacing="-1"
            >
              Alex Morgan
            </text>
            <text fontSize="13" y="54" fill="#536078">
              Product Designer
            </text>
            <path d="M0 74H274" stroke="#ccd3e1" />
            <g fontSize="10.5" letterSpacing="1.5" fontWeight="700">
              <text y="102">{systems ? "FEATURED PROJECT" : "EXPERIENCE"}</text>
              <text y="283">SKILLS</text>
            </g>
            <text y="129" fontSize="13" fontWeight="650">
              {systems ? "Atlas · Design system" : "Product Designer · Forma"}
            </text>
            <text
              y="129"
              x="274"
              textAnchor="end"
              fontSize="10.5"
              fill="#637189"
            >
              {systems ? "2024" : "2022 – Present"}
            </text>
            <g key={String(systems)} className="unfold">
              <g fill={systems ? "#dfd6ff" : "#9ff3de"}>
                <rect y="143" x="9" width="218" height="17" rx="2" />
                <rect
                  y="163"
                  x="9"
                  width={systems ? 185 : 118}
                  height="17"
                  rx="2"
                />
              </g>
              <g fontSize="12.1" fill="#253960">
                <text y="156">
                  {systems
                    ? "•　Built 38 accessible components"
                    : "•　Redesigned onboarding, increasing"}
                </text>
                <text y="176" x="12">
                  {systems
                    ? "in Figma with two engineers."
                    : "activation by 24%."}
                </text>
              </g>
              <path
                d="m242 161 5 6 15-15"
                stroke={systems ? "#6843ca" : "#008467"}
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            </g>
            <g fill="#d2d9e8">
              {[242, 195, 259, 147].map((v, i) => (
                <rect
                  key={v}
                  y={196 + 16 * i}
                  width={v}
                  height="5.5"
                  rx="2.75"
                />
              ))}
            </g>
            {["Figma", "Prototyping", "Design systems"].map((s, i) => (
              <g key={s} transform={`translate(${[0, 58, 143][i]} 298)`}>
                <rect
                  width={[51, 78, 99][i]}
                  height="23"
                  rx="5"
                  fill={["#ffe0c9", "#e1ddff", "#c5f4ed"][i]}
                />
                <text fontSize="11.5" x="9" y="15.4" fill="#536078">
                  {s}
                </text>
              </g>
            ))}
            <rect y="346" width="213" height="5" fill="#dce2ee" rx="2" />
          </g>
        </g>
      </Flight>
      <button
        className="job-float reveal text-left"
        onClick={onSwitch}
        title="Switch sample role"
        aria-label={
          systems
            ? "Show Linear product design example"
            : "Show Figma design systems example"
        }
      >
        <CompanyMark name={systems ? "Figma" : "Linear"} />
        <div aria-live="polite">
          <strong>{systems ? "Design Systems" : "Product Designer"}</strong>
          <span>{systems ? "Figma" : "Linear"}</span>
        </div>
        <div className="switch-role">
          <Repeat2 size={17} />
          Switch role
        </div>
      </button>
    </div>
  );
}
