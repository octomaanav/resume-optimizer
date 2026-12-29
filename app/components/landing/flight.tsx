"use client";
import { useEffect, useRef, useState, ReactNode } from "react";
import { Pause, Play } from "lucide-react";
import { angleAt, flightFrames, trail, period } from "./orbit";

const frames = flightFrames();
const initial = frames[0];
const loop = trail(angleAt(0), Math.PI * 2);
const front = trail(0, Math.PI);

function Plane({ near }: { near: boolean }) {
  return (
    <g data-layer={near ? "near" : "far"} opacity={near ? 1 : 0}>
      <g data-plane="" style={{ transform: initial.transform }}>
        <path
          data-fold=""
          style={{ transform: initial.fold }}
          d="M145 0 L-74 -21 L-120 36 L-74 21Z"
          fill="url(#keel)"
        />
        <g data-wings="" style={{ transform: initial.wing }}>
          <path d="M-106 -116 145 0 -74 -16Z" fill="url(#farWing)" />
          <path
            d="M-74 -16 145 0 -106 -116"
            fill="none"
            stroke="#c4eeff"
            strokeWidth="1.5"
          />
          <path d="M-74 16 145 0 -106 116Z" fill="url(#nearWing)" />
          <path
            d="M-74 16 145 0 -106 116"
            fill="none"
            stroke="#83b5ff"
            strokeWidth="1.4"
          />
          <path d="M-74 16 145 0 -81 34Z" fill="#ffffff" opacity=".13" />
        </g>
      </g>
    </g>
  );
}

// Precompute the poses once and let the browser interpolate on its own clock.
// No animation frame loop or React updates during flight.
export default function Flight({ children }: { children: ReactNode }) {
  const svg = useRef<SVGSVGElement>(null);
  const [paused, setPaused] = useState(false);
  const playback = useRef<Animation[]>([]);
  const suspended = useRef(false);
  useEffect(() => {
    const el = svg.current!;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    if (!el.animate) return;
    const animations: Animation[] = [];
    function play(selector: string, keys: Keyframe[]) {
      for (const node of el.querySelectorAll(selector)) {
        const a = node.animate(keys, {
          duration: period,
          iterations: Infinity,
          easing: "linear",
          fill: "both",
        });
        a.pause();
        animations.push(a);
      }
    }
    play(
      "[data-plane]",
      frames.map((p) => ({ transform: p.transform })),
    );
    play(
      "[data-wings]",
      frames.map((p) => ({ transform: p.wing })),
    );
    play(
      "[data-fold]",
      frames.map((p) => ({ transform: p.fold })),
    );
    play(
      "[data-paper]",
      frames.map((p) => ({ transform: p.paper })),
    );
    for (const near of [true, false]) {
      play(
        near ? '[data-layer="near"]' : '[data-layer="far"]',
        frames.map((p) => ({
          opacity: p.front === near ? 1 : 0,
          easing: "steps(1,end)",
        })),
      );
    }
    const length = frames[frames.length - 1].distance;
    play(
      "[data-wake]",
      frames.map((p) => ({
        strokeDashoffset: (1000 * p.distance) / length + "",
      })),
    );
    playback.current = animations;

    const sync = () => {
      for (const a of animations) {
        if (document.hidden || suspended.current || reduce.matches) a.pause();
        else a.play();
        if (reduce.matches) a.currentTime = 0;
      }
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    reduce.addEventListener("change", sync);
    return () => {
      animations.forEach((a) => a.cancel());
      document.removeEventListener("visibilitychange", sync);
      reduce.removeEventListener("change", sync);
    };
  }, []);
  function toggle() {
    suspended.current = !paused;
    setPaused(!paused);
    for (const a of playback.current) {
      if (paused) a.play();
      else a.pause();
    }
  }
  return (
    <>
      <svg
        ref={svg}
        role="img"
        aria-label="A folded blue plane circling Alex Morgan's résumé"
        viewBox="0 0 650 560"
        className="w-full overflow-visible"
      >
        <defs>
          <linearGradient id="farWing" x1=".3" y1="0" x2=".5" y2="1">
            <stop stopColor="#87ddff" />
            <stop offset=".47" stopColor="#5184ff" />
            <stop offset="1" stopColor="#2548fa" />
          </linearGradient>
          <linearGradient id="nearWing" x1="0" y1="0" x2=".35" y2=".93">
            <stop stopColor="#91c6ff" />
            <stop offset=".37" stopColor="#3865ff" />
            <stop offset="1" stopColor="#1234e0" />
          </linearGradient>
          <linearGradient id="keel" x2="0" y2="1">
            <stop stopColor="#051991" />
            <stop offset=".55" stopColor="#193cdd" />
            <stop offset="1" stopColor="#0c207c" />
          </linearGradient>
          <linearGradient id="air" x2="1" y2=".45">
            <stop stopColor="var(--teal)" />
            <stop offset=".55" stopColor="var(--accent)" />
            <stop offset="1" stopColor="var(--violet)" />
          </linearGradient>

          <mask
            id="trail-mask"
            maskUnits="userSpaceOnUse"
            x="-30"
            y="-30"
            width="720"
            height="640"
          >
            <path
              data-wake=""
              d={loop}
              pathLength="1000"
              strokeDasharray="235 765"
              stroke="white"
              strokeWidth="8"
              fill="none"
            />
          </mask>
          <g
            id="route-line"
            fill="none"
            stroke="url(#air)"
            strokeLinecap="round"
          >
            <path
              d={loop}
              strokeWidth="1.8"
              strokeDasharray="5 9"
              opacity=".55"
            />
            <path
              d={loop}
              strokeWidth="2.75"
              strokeDasharray="5 9"
              mask="url(#trail-mask)"
            />
          </g>
          <clipPath id="front-pass">
            <path d={front + " L-100 0 L-100 760 L800 760 L800 0 Z"} />
          </clipPath>
        </defs>
        <use href="#route-line" />
        <Plane near={false} />
        <g data-paper="" style={{ transform: initial.paper }}>
          {children}
        </g>
        <use href="#route-line" clipPath="url(#front-pass)" />
        <Plane near />
      </svg>
      <button
        type="button"
        className="flight-control land-icon-btn"
        onClick={toggle}
        title={paused ? "Resume flight" : "Pause flight"}
        aria-label={paused ? "Resume flight" : "Pause flight"}
      >
        {paused ? (
          <Play size={15} fill="currentColor" />
        ) : (
          <Pause size={15} fill="currentColor" />
        )}
      </button>
    </>
  );
}
