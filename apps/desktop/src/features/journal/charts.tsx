/**
 * Small hand-rolled SVG/HTML charts for the journal (no chart library): marks follow the
 * dataviz rules in docs/DECISIONS.md (ADR-036) — color follows the category, thin bars with
 * 4px rounded data ends, 2px surface gaps between stacked segments, recessive 1px gridlines,
 * a hover tooltip on every mark.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { DayBucket, Slot } from "./analytics";
import { SLOT_MS } from "./analytics";
import { formatShort } from "./format";
import { useTooltip } from "./useTooltip";

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

export function Swatch({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      className="inline-block size-2.5 shrink-0 rounded-[3px]"
      style={{ background: color }}
    />
  );
}

// ---------------------------------------------------------------------------------------------
// Sparkline
// ---------------------------------------------------------------------------------------------

export function Sparkline({ values, label }: { values: number[]; label: string }) {
  const max = Math.max(1, ...values);
  const n = Math.max(2, values.length);
  const pts = values.map((v, i) => `${(i / (n - 1)) * 100},${28 - (v / max) * 24}`).join(" ");
  return (
    <svg
      viewBox="0 0 100 30"
      preserveAspectRatio="none"
      className="h-7 w-full"
      role="img"
      aria-label={label}
    >
      <line
        x1="0"
        x2="100"
        y1="28"
        y2="28"
        stroke="var(--border)"
        strokeWidth="1"
        vectorEffect="non-scaling-stroke"
      />
      {values.length > 1 && (
        <polyline
          points={pts}
          fill="none"
          stroke="var(--cat)"
          strokeWidth="1.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}

// ---------------------------------------------------------------------------------------------
// 24 h barcode
// ---------------------------------------------------------------------------------------------

export function Barcode({
  slots,
  colorOf,
  nameOf,
  label,
  height = 18,
}: {
  slots: Slot[];
  colorOf: (categoryId: string) => string;
  nameOf: (categoryId: string) => string;
  label: string;
  height?: number;
}) {
  const tip = useTooltip();
  const fmt = (i: number) =>
    `${String(Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`;
  return (
    <div role="img" aria-label={label} className="relative">
      <div className="flex gap-px" style={{ height }} onPointerLeave={tip.hide}>
        {slots.map((s, i) => (
          <span
            key={i}
            className="min-w-0 flex-1 rounded-[1px]"
            style={{
              background: s.categoryId === null ? "var(--bg-inset)" : colorOf(s.categoryId),
              opacity: s.categoryId === null ? 1 : 0.25 + 0.75 * s.share,
            }}
            onPointerMove={(e) =>
              tip.show(
                e,
                s.categoryId === null ? (
                  <span className="font-mono text-2">{fmt(i)}</span>
                ) : (
                  <span className="flex items-center gap-1.5">
                    <Swatch color={colorOf(s.categoryId)} />
                    <span className="font-mono">{fmt(i)}</span>
                    <span>{nameOf(s.categoryId)}</span>
                    <span className="text-2">{formatShort(s.share * SLOT_MS)}</span>
                  </span>
                ),
              )
            }
          />
        ))}
      </div>
      {tip.node}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Stacked daily histogram
// ---------------------------------------------------------------------------------------------

const HOUR = 3_600_000;

function roundedTop(x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

export function StackedBars({
  daily,
  order,
  colorOf,
  nameOf,
  dayName,
  tickLabel,
  onSelectDay,
  label,
}: {
  daily: DayBucket[];
  /** Category ids, bottom to top. */
  order: string[];
  colorOf: (id: string) => string;
  nameOf: (id: string) => string;
  dayName: (day: number) => string;
  /** Label under a bar, or "" to skip it. */
  tickLabel: (day: number, index: number) => string;
  onSelectDay?: (day: number) => void;
  label: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const tip = useTooltip();
  const H = 168;
  const top = 8;
  const bottom = 22;
  const left = 34;
  const plotH = H - top - bottom;
  const maxMs = Math.max(HOUR, ...daily.map((d) => d.totalMs));
  const stepH = maxMs > 8 * HOUR ? 4 : maxMs > 4 * HOUR ? 2 : 1;
  const maxH = Math.ceil(maxMs / HOUR / stepH) * stepH;
  const y = (ms: number) => (ms / (maxH * HOUR)) * plotH;
  const plotW = Math.max(0, width - left);
  const slot = daily.length ? plotW / daily.length : 0;
  const barW = Math.max(2, Math.min(24, slot * 0.68));

  return (
    <div
      ref={ref}
      role="img"
      aria-label={label}
      className="relative w-full"
      onPointerLeave={tip.hide}
    >
      {width > 0 && (
        <svg width={width} height={H} aria-hidden>
          {Array.from({ length: maxH / stepH + 1 }, (_, i) => {
            const gy = top + plotH - y(i * stepH * HOUR);
            return (
              <g key={i}>
                <line x1={left} x2={width} y1={gy} y2={gy} stroke="var(--border)" strokeWidth={1} />
                <text
                  x={left - 8}
                  y={gy + 3}
                  textAnchor="end"
                  className="fill-[var(--text-3)] font-mono text-[10px]"
                >
                  {i * stepH}h
                </text>
              </g>
            );
          })}
          {daily.map((d, i) => {
            const x = left + i * slot + (slot - barW) / 2;
            let acc = 0;
            const segs = order.filter((id) => (d.byCategory[id] ?? 0) > 0);
            return (
              <g
                key={d.day}
                className={onSelectDay ? "cursor-pointer" : undefined}
                onClick={() => onSelectDay?.(d.day)}
                onPointerMove={(e) =>
                  tip.show(
                    e,
                    <div className="flex flex-col gap-1">
                      <div className="flex justify-between gap-4">
                        <span className="font-medium">{dayName(d.day)}</span>
                        <span className="font-mono">{formatShort(d.totalMs)}</span>
                      </div>
                      {[...segs].reverse().map((id) => (
                        <div key={id} className="flex items-center gap-1.5 text-2">
                          <Swatch color={colorOf(id)} />
                          <span className="flex-1">{nameOf(id)}</span>
                          <span className="font-mono">{formatShort(d.byCategory[id] ?? 0)}</span>
                        </div>
                      ))}
                    </div>,
                  )
                }
              >
                {/* Hit target taller and wider than the bar. */}
                <rect x={left + i * slot} y={top} width={slot} height={plotH} fill="transparent" />
                {segs.map((id, si) => {
                  const h = y(d.byCategory[id] ?? 0);
                  const y0 = top + plotH - acc - h;
                  acc += h;
                  const isTop = si === segs.length - 1;
                  const hh = Math.max(1, isTop ? h : h - 2); // 2px surface gap between segments
                  return isTop ? (
                    <path key={id} d={roundedTop(x, y0, barW, hh, 4)} fill={colorOf(id)} />
                  ) : (
                    <rect
                      key={id}
                      x={x}
                      y={y0 + (h - hh)}
                      width={barW}
                      height={hh}
                      fill={colorOf(id)}
                    />
                  );
                })}
                {tickLabel(d.day, i) && (
                  <text
                    x={left + i * slot + slot / 2}
                    y={H - 6}
                    textAnchor="middle"
                    className="fill-[var(--text-3)] font-mono text-[10px]"
                  >
                    {tickLabel(d.day, i)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
      {tip.node}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Donut
// ---------------------------------------------------------------------------------------------

function arc(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number) {
  const p = (r: number, a: number) => [cx + r * Math.sin(a), cy - r * Math.cos(a)] as const;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const [x0, y0] = p(r1, a0);
  const [x1, y1] = p(r1, a1);
  const [x2, y2] = p(r0, a1);
  const [x3, y3] = p(r0, a0);
  return `M${x0},${y0}A${r1},${r1} 0 ${large} 1 ${x1},${y1}L${x2},${y2}A${r0},${r0} 0 ${large} 0 ${x3},${y3}Z`;
}

export function Donut({
  parts,
  colorOf,
  nameOf,
  center,
  label,
}: {
  parts: { id: string; ms: number }[];
  colorOf: (id: string) => string;
  nameOf: (id: string) => string;
  center: ReactNode;
  label: string;
}) {
  const tip = useTooltip();
  const total = parts.reduce((s, p) => s + p.ms, 0);
  const size = 132;
  const c = size / 2;
  const gap = parts.length > 1 ? 0.035 : 0; // ≈2px surface gap at this radius
  const starts = parts.map((_, i) =>
    parts.slice(0, i).reduce((sum, q) => sum + (q.ms / total) * Math.PI * 2, 0),
  );
  return (
    <div
      className="relative shrink-0"
      style={{ width: size, height: size }}
      onPointerLeave={tip.hide}
    >
      <svg width={size} height={size} role="img" aria-label={label}>
        {total === 0 && (
          <circle cx={c} cy={c} r={c - 9} fill="none" stroke="var(--bg-inset)" strokeWidth={16} />
        )}
        {parts.map((p, i) => {
          const span = (p.ms / total) * Math.PI * 2;
          const a0 = starts[i]! + gap / 2;
          const a1 = starts[i]! + span - gap / 2;
          if (a1 <= a0) return null;
          const d =
            span >= Math.PI * 2 - 1e-6
              ? arc(c, c, c - 17, c - 1, 0, Math.PI * 2 - 1e-4)
              : arc(c, c, c - 17, c - 1, a0, a1);
          return (
            <path
              key={p.id}
              d={d}
              fill={colorOf(p.id)}
              onPointerMove={(e) =>
                tip.show(
                  e,
                  <span className="flex items-center gap-1.5">
                    <Swatch color={colorOf(p.id)} />
                    {nameOf(p.id)}
                    <span className="font-mono text-2">
                      {formatShort(p.ms)} · {Math.round((p.ms / total) * 100)}%
                    </span>
                  </span>,
                )
              }
            />
          );
        })}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        {center}
      </div>
      {tip.node}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Weekday × hour heatmap
// ---------------------------------------------------------------------------------------------

export function Heatmap({
  grid,
  weekdays,
  hourLabel,
  axisLabel,
  label,
}: {
  grid: number[][];
  weekdays: string[];
  hourLabel: (h: number) => string;
  /** Compact label under the hour axis (every 6 hours). */
  axisLabel: (h: number) => string;
  label: string;
}) {
  const tip = useTooltip();
  const max = Math.max(1, ...grid.flat());
  return (
    <div role="img" aria-label={label} className="relative" onPointerLeave={tip.hide}>
      <div
        className="grid gap-[2px]"
        style={{ gridTemplateColumns: "28px repeat(24, minmax(0, 1fr))" }}
      >
        {grid.map((row, wd) => (
          <div key={wd} className="contents">
            <span className="pr-1 text-right font-mono text-[10px] leading-[14px] text-3">
              {weekdays[wd]}
            </span>
            {row.map((ms, h) => (
              <span
                key={h}
                className="h-3.5 rounded-[2px]"
                style={{
                  background:
                    ms > 0
                      ? `color-mix(in oklch, var(--cat) ${Math.round(18 + 82 * (ms / max))}%, var(--bg-card))`
                      : "var(--bg-inset)",
                }}
                onPointerMove={(e) =>
                  tip.show(
                    e,
                    <span>
                      {weekdays[wd]} {hourLabel(h)} ·{" "}
                      <span className="font-mono text-2">{formatShort(ms)}</span>
                    </span>,
                  )
                }
              />
            ))}
          </div>
        ))}
        <span />
        {Array.from({ length: 24 }, (_, h) => (
          <span key={h} className="text-center font-mono text-[9px] text-3">
            {h % 6 === 0 ? axisLabel(h) : ""}
          </span>
        ))}
      </div>
      {tip.node}
    </div>
  );
}
