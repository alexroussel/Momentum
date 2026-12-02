import { addDays } from "@/lib/date";
import type { Granularity, Range } from "./analytics";

/** "24H 42M" style duration, matching the calendar header. */
export function formatDuration(ms: number): string {
  const total = Math.round(ms / 60_000);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}M`;
  return `${h}H${String(m).padStart(2, "0")}M`;
}

/** Compact duration for axes and tooltips: "2h 05m", "45m". */
export function formatShort(ms: number): string {
  const total = Math.round(ms / 60_000);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

export function formatClock(ms: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(ms);
}

export function periodLabel(g: Granularity, r: Range, locale: string): string {
  if (g === "month") {
    return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(r.from);
  }
  if (g === "day") {
    return new Intl.DateTimeFormat(locale, {
      weekday: "short",
      day: "numeric",
      month: "short",
    }).format(r.from);
  }
  const last = addDays(r.to, -1);
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).formatRange(
    r.from,
    last,
  );
}

export function dayLabel(day: number, locale: string, long = false): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: long ? "long" : "short",
    day: "numeric",
    month: long ? "long" : "short",
  }).format(day);
}

/** Weekday names, Monday first. */
export function weekdayNames(
  locale: string,
  style: "short" | "narrow" | "long" = "short",
): string[] {
  const fmt = new Intl.DateTimeFormat(locale, { weekday: style });
  // 2024-01-01 was a Monday.
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(2024, 0, 1 + i)));
}

export function formatPercent(x: number, locale: string, signed = false): string {
  return new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 0,
    signDisplay: signed ? "exceptZero" : "auto",
  }).format(x);
}

/** Color of focus time without a (known) category. */
export const NO_CATEGORY_COLOR = "var(--text-3)";
