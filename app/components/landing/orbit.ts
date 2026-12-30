// A continuous closed curve in the résumé's 650 × 560 coordinate system.
// The time table factors out the curve's changing arc length. This makes
// the intentional slowdown on approach independent of frame rate.
const turn = 2 * Math.PI;
const resolution = 720;
export const period = 13_600;
export function point(angle: number) {
  const s = Math.sin(angle),
    c = Math.cos(angle);
  // Bow the rear left turn away from the top corner of the paper.
  // Both the displacement and its slope vanish at the joins.
  const outer = s < 0 && c < 0;
  const turnOut = outer ? 4 * s * s * c * c : 0;
  const slope = outer ? 8 * s * c * (s * s - c * c) : 0;
  return {
    x: 322 + 244 * c - 30 * turnOut,
    y:
      249 +
      189 * s -
      73 * c -
      50 * s * c -
      17 * Math.min(0, s) ** 2 -
      18 * turnOut,
    dx: 244 * s - 30 * slope,
    dy:
      -189 * c -
      73 * s +
      50 * (c * c - s * s) +
      34 * Math.min(0, s) * c -
      18 * slope,
    depth: 0.5 + 0.5 * Math.sin(angle + 0.48),
  };
}
function timeTable() {
  const times = [0];
  for (let i = 0; i < resolution; i++) {
    const { dx, dy, depth } = point((-(i + 0.5) * turn) / resolution);
    const speed = 1.17 - 0.34 * depth;
    times.push(times[i] + Math.hypot(dx, dy) / speed);
  }
  return times.map((t) => t / times[resolution]);
}
const times = timeTable();
export function angleAt(elapsed: number) {
  const phase = (elapsed / period + 0.953) % 1;
  let left = 0,
    right = resolution;
  while (right - left > 1) {
    const mid = (left + right) >> 1;
    if (times[mid] < phase) left = mid;
    else right = mid;
  }
  const fraction = (phase - times[left]) / (times[right] - times[left]);
  return (-(left + fraction) * turn) / resolution;
}

// Unwrap the heading once. Interpolating from +179 to -179 would spin
// the artwork through a full turn at the far end of each lap.
export function flightFrames() {
  const frames = [];
  let heading = -60,
    distance = 0;
  let prev = point(angleAt(0));
  for (let i = 0; i <= 240; i++) {
    const angle = angleAt((i * period) / 240);
    const p = point(angle);
    const { x, y, dx, dy, depth } = p;
    distance += Math.hypot(x - prev.x, y - prev.y);
    prev = p;
    let direction = (Math.atan2(dy, dx) * 180) / Math.PI;
    while (direction - heading > 180) direction -= 360;
    while (direction - heading < -180) direction += 360;
    heading = direction;
    const size = 0.54 + 0.35 * depth;
    const bank =
      0.5 + 0.33 * Math.cos(2 * angle - 0.6) + 0.12 * Math.sin(angle);
    const span = Math.cos(bank);
    const keel = 42 * Math.sin(bank);
    const transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) rotate(${heading.toFixed(3)}deg) scale(${size.toFixed(4)})`;
    const wing = `scaleY(${span.toFixed(4)})`;
    const fold = `scaleY(${(0.56 + keel / 55).toFixed(4)})`;
    // Exchange layers at the sides, outside the document.
    const front = Math.sin(angle) >= 0;
    frames.push({
      transform,
      wing,
      fold,
      front,
      distance,
      paper: `translate(47px,${(20 - 8 * depth).toFixed(3)}px) translate(268px,260px) rotate(${((depth - 0.5) * 2.2).toFixed(3)}deg) translate(-268px,-260px) scale(.92)`,
    });
  }
  return frames;
}
export function trail(angle: number, arc: number) {
  const steps = Math.ceil(arc * 18);
  const path = [];
  for (let i = 0; i <= steps; i++) {
    const { x, y } = point(angle + (arc * i) / steps);
    path.push(x.toFixed(1) + "," + y.toFixed(1));
  }
  return "M" + path.join(" L");
}
