/**
 * Dial geometry and value mapping (docs/DESIGN.md §2).
 *
 * Values are signed minutes: positive = focus (clockwise from 12 o'clock), negative = break
 * (counter-clockwise). One full turn = 60 minutes. Dragging accumulates angle deltas ("unwrap"),
 * so crossing 12 o'clock never jumps from 59 to 0; crossing zero flips focus ⇄ break.
 */

export const DEG_PER_MIN = 6;
export const MAX_FOCUS_MIN = 180;
export const MAX_BREAK_MIN = 60;
/** Capture radius (in minutes) of the stronger 5-minute magnet. */
export const MAGNET_5_MIN = 0.6;

/** Angle in degrees clockwise from 12 o'clock, in [0, 360). Screen coordinates (y down). */
export function angleFromPoint(cx: number, cy: number, x: number, y: number): number {
  const deg = (Math.atan2(x - cx, cy - y) * 180) / Math.PI;
  return (deg + 360) % 360;
}

/** Shortest signed rotation from `from` to `to`, in (-180, 180]. */
export function unwrapDelta(from: number, to: number): number {
  let d = (((to - from) % 360) + 360) % 360;
  if (d > 180) d -= 360;
  return d;
}

/**
 * Accumulated angle matching a pointer at `pointerAngle`, chosen on the lap closest to the
 * current value — used when the user grabs the dial anywhere.
 */
export function accumulatedForPointer(currentMinutes: number, pointerAngle: number): number {
  const current = currentMinutes * DEG_PER_MIN;
  const currentOnCircle = ((current % 360) + 360) % 360;
  return current + unwrapDelta(currentOnCircle, pointerAngle);
}

/** Snap raw signed minutes: whole minutes, with a stronger pull to multiples of 5. */
export function snapMinutes(raw: number): number {
  const nearest5 = Math.round(raw / 5) * 5;
  const snapped = Math.abs(raw - nearest5) <= MAGNET_5_MIN + 1e-9 ? nearest5 : Math.round(raw);
  return snapped === 0 ? 0 : snapped; // normalize -0
}

export function clampMinutes(min: number): number {
  return Math.max(-MAX_BREAK_MIN, Math.min(MAX_FOCUS_MIN, min));
}

/** Signed minutes → hand angle in [0, 360] (a full hour points straight up as 360). */
export function handAngle(minutes: number): number {
  if (minutes === 0) return 0;
  const lap = Math.abs(minutes) % 60;
  const turn = lap === 0 ? 60 : lap;
  return minutes > 0 ? turn * DEG_PER_MIN : 360 - turn * DEG_PER_MIN;
}

function polar(cx: number, cy: number, r: number, angleDeg: number): [number, number] {
  const a = (angleDeg * Math.PI) / 180;
  return [cx + r * Math.sin(a), cy - r * Math.cos(a)];
}

const fmt = (n: number) => Number(n.toFixed(3));

/**
 * SVG path of the sector covering `minutes` (signed, |minutes| ≤ 60) from 12 o'clock.
 * Returns a full circle for ≥ 60 and an empty string for 0.
 */
export function sectorPath(cx: number, cy: number, r: number, minutes: number): string {
  const m = Math.min(Math.abs(minutes), 60);
  if (m <= 0.0001) return "";
  if (m >= 59.999) {
    return `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx} ${cy + r} A ${r} ${r} 0 1 1 ${cx} ${cy - r} Z`;
  }
  const sweep = m * DEG_PER_MIN;
  const clockwise = minutes > 0;
  const [x, y] = polar(cx, cy, r, clockwise ? sweep : 360 - sweep);
  const large = sweep > 180 ? 1 : 0;
  const dir = clockwise ? 1 : 0;
  return `M ${cx} ${cy} L ${cx} ${cy - r} A ${r} ${r} 0 ${large} ${dir} ${fmt(x)} ${fmt(y)} Z`;
}

/** SVG path of an arc (no center) — used for extra laps beyond 60 minutes. */
export function arcPath(cx: number, cy: number, r: number, minutes: number): string {
  const m = Math.min(Math.abs(minutes), 59.999);
  if (m <= 0.0001) return "";
  const sweep = m * DEG_PER_MIN;
  const [x, y] = polar(cx, cy, r, sweep);
  return `M ${cx} ${cy - r} A ${r} ${r} 0 ${sweep > 180 ? 1 : 0} 1 ${fmt(x)} ${fmt(y)}`;
}

export function tickEndpoints(
  cx: number,
  cy: number,
  rOuter: number,
  index: number,
  length: number,
): [number, number, number, number] {
  const a = index * DEG_PER_MIN;
  const [x1, y1] = polar(cx, cy, rOuter, a);
  const [x2, y2] = polar(cx, cy, rOuter - length, a);
  return [fmt(x1), fmt(y1), fmt(x2), fmt(y2)];
}

export { polar };
