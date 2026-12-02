import { useCallback, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  DEG_PER_MIN,
  accumulatedForPointer,
  angleFromPoint,
  arcPath,
  clampMinutes,
  handAngle,
  polar,
  sectorPath,
  snapMinutes,
  tickEndpoints,
  unwrapDelta,
} from "./dialMath";

const SIZE = 400;
const C = SIZE / 2;
const R_TICKS = 194;
const R_DISC = 160;
const R_SECTOR = 156;
const R_HAND = 172;
const R_LAP = 179;

export interface DialProps {
  /** Signed minutes shown by the sector/hand (may be fractional while draining). */
  value: number;
  /** Whether the user can turn the dial. */
  interactive?: boolean;
  /** Allow crossing zero into breaks (idle) — false while a session runs (scrubbing). */
  allowBreak?: boolean;
  /** Lower bound in minutes while scrubbing (time already elapsed can't be removed). */
  min?: number;
  /** Called with snapped minutes on every detent while dragging / on keys. */
  onChange?: (minutes: number) => void;
  /** Called when a drag ends (or after a key press) with the final snapped value. */
  onCommit?: (minutes: number) => void;
  /** Overtime: hide the sector. */
  hideSector?: boolean;
  ariaLabel: string;
  ariaValueText: string;
  /** Typing a digit while the dial is focused (to open the duration field). */
  onTypeStart?: (firstChar: string) => void;
}

/**
 * Watch-like dial (docs/DESIGN.md §2): 60 ticks, inner disc, colored sector, hand and hub.
 * Exposed as an accessible slider.
 */
export function Dial({
  value,
  interactive = true,
  allowBreak = true,
  min,
  onChange,
  onCommit,
  hideSector = false,
  ariaLabel,
  ariaValueText,
  onTypeStart,
}: DialProps) {
  const gradientId = useId();
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ acc: number; lastAngle: number; value: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const isBreak = value < 0;
  const lower = min ?? (allowBreak ? -60 : 1);

  const constrain = useCallback(
    (raw: number) => {
      let v = clampMinutes(snapMinutes(raw));
      if (!allowBreak && v < 1) v = 1;
      return Math.max(lower, v);
    },
    [allowBreak, lower],
  );

  const pointerAngle = (e: PointerEvent) => {
    const rect = svgRef.current!.getBoundingClientRect();
    return angleFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
      e.clientX,
      e.clientY,
    );
  };

  const emit = (next: number) => {
    if (drag.current && next !== drag.current.value) {
      drag.current.value = next;
      onChange?.(next);
    }
  };

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (!interactive || e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    svgRef.current?.focus();
    const angle = pointerAngle(e);
    const acc = accumulatedForPointer(value, angle);
    drag.current = { acc, lastAngle: angle, value };
    setDragging(true);
    emit(constrain(acc / DEG_PER_MIN));
  };

  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const angle = pointerAngle(e);
    d.acc += unwrapDelta(d.lastAngle, angle);
    d.lastAngle = angle;
    // Keep the accumulator inside the reachable range so reversing direction feels immediate.
    d.acc = Math.max(lower * DEG_PER_MIN - 3, Math.min(180 * DEG_PER_MIN + 3, d.acc));
    emit(constrain(d.acc / DEG_PER_MIN));
  };

  const endDrag = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    setDragging(false);
    onCommit?.(d.value);
  };

  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    if (!interactive) return;
    const step = e.shiftKey ? 5 : 1;
    const current = Math.round(value);
    let next: number;
    switch (e.key) {
      case "ArrowUp":
      case "ArrowRight":
        next = current + step;
        break;
      case "ArrowDown":
      case "ArrowLeft":
        next = current - step;
        break;
      case "PageUp":
        next = current + 5;
        break;
      case "PageDown":
        next = current - 5;
        break;
      case "Home":
        next = allowBreak ? -60 : lower;
        break;
      case "End":
        next = 180;
        break;
      default:
        if (/^[0-9-]$/.test(e.key)) {
          e.preventDefault();
          onTypeStart?.(e.key);
        }
        return;
    }
    e.preventDefault();
    // Skip zero with the keyboard: from 1 down goes to -1 (break) and back.
    if (next === 0) next = current > 0 ? (allowBreak ? -1 : 1) : 1;
    const v = constrain(next);
    onChange?.(v);
    onCommit?.(v);
  };

  const onWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    if (!interactive) return;
    const step = (e.shiftKey ? 5 : 1) * (e.deltaY < 0 ? 1 : -1);
    let next = Math.round(value) + step;
    if (next === 0) next = step > 0 ? 1 : allowBreak ? -1 : 1;
    const v = constrain(next);
    onChange?.(v);
    onCommit?.(v);
  };

  const abs = Math.abs(value);
  const sectorMinutes = Math.min(abs, 60) * Math.sign(value);
  const extraLaps = Math.max(0, abs - 60);
  const hand = handAngle(value);
  const [hx, hy] = polar(C, C, R_HAND, hand);
  const fill = isBreak ? "var(--brk)" : `url(#${gradientId})`;

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      style={{ width: "clamp(170px, calc(100vh - 560px), 340px)" }}
      className={`dial aspect-square shrink-0 touch-none outline-none select-none ${
        interactive ? (dragging ? "cursor-grabbing" : "cursor-grab") : ""
      }`}
      role="slider"
      tabIndex={interactive ? 0 : -1}
      aria-label={ariaLabel}
      aria-valuemin={allowBreak ? -60 : lower}
      aria-valuemax={180}
      aria-valuenow={Math.round(value)}
      aria-valuetext={ariaValueText}
      aria-readonly={!interactive}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onKeyDown={onKeyDown}
      onWheel={onWheel}
    >
      <defs>
        <radialGradient id={gradientId} cx={C} cy={C} r={R_SECTOR} gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="var(--cat)" />
          <stop offset="1" stopColor="var(--cat-hi)" />
        </radialGradient>
      </defs>

      {/* Ticks: 60, longer and thicker every 5 minutes. */}
      <g strokeLinecap="round">
        {Array.from({ length: 60 }, (_, i) => {
          const major = i % 5 === 0;
          const [x1, y1, x2, y2] = tickEndpoints(C, C, R_TICKS, i, major ? 15 : 7);
          return (
            <line
              key={i}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={major ? "var(--text-2)" : "var(--text-3)"}
              strokeOpacity={major ? 0.9 : 0.6}
              strokeWidth={major ? 2.5 : 1.25}
            />
          );
        })}
      </g>

      {/* Soft halo behind the sector. */}
      <circle
        cx={C}
        cy={C}
        r={R_DISC + 6}
        fill={isBreak ? "var(--brk)" : "var(--cat)"}
        opacity={hideSector || value === 0 ? 0 : 0.07}
        style={{ transition: "opacity 400ms var(--ease-out)" }}
      />
      <circle cx={C} cy={C} r={R_DISC} fill="var(--bg-inset)" stroke="var(--border)" />

      <g style={{ opacity: hideSector ? 0 : 1, transition: "opacity 400ms var(--ease-out)" }}>
        <path d={sectorPath(C, C, R_SECTOR, sectorMinutes)} fill={fill} />
        {extraLaps > 0 && (
          <path
            d={arcPath(C, C, R_LAP, Math.min(extraLaps, 60))}
            fill="none"
            stroke="var(--cat)"
            strokeWidth={3}
            strokeLinecap="round"
          />
        )}
        {extraLaps > 60 && (
          <path
            d={arcPath(C, C, R_LAP + 6, extraLaps - 60)}
            fill="none"
            stroke="var(--cat-hi)"
            strokeWidth={3}
            strokeLinecap="round"
          />
        )}
      </g>

      {/* Hand and hub. */}
      <line
        x1={C}
        y1={C}
        x2={hx}
        y2={hy}
        stroke={isBreak ? "var(--brk)" : "var(--cat)"}
        strokeWidth={2.5}
        strokeLinecap="round"
      />
      <circle
        cx={C}
        cy={C}
        r={9}
        fill="var(--text-1)"
        stroke={isBreak ? "var(--brk)" : "var(--cat)"}
        strokeWidth={3}
      />
    </svg>
  );
}
