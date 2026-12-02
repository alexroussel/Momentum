/**
 * Journal analytics, computed from recorded sessions in the user's local time zone
 * (ADR-032). Pure functions: no I/O, no `Date.now()` unless passed in.
 */
import { addDays, HOUR, overlap, startOfDay, startOfWeek } from "@/lib/date";
import type { Mood, StoredSession } from "@/lib/ipc";

export type Granularity = "day" | "week" | "month";
export type SessionType = "fullFocus" | "partialFocus" | "endEarly" | "break";

export interface Range {
  from: number;
  to: number;
}

// ---------------------------------------------------------------------------------------------
// Periods
// ---------------------------------------------------------------------------------------------

export function startOfMonth(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

function addMonths(monthStart: number, n: number): number {
  const d = new Date(monthStart);
  return new Date(d.getFullYear(), d.getMonth() + n, 1).getTime();
}

/** The day / week / month containing `ms`. */
export function periodOf(g: Granularity, ms: number, locale: string): Range {
  if (g === "day") {
    const from = startOfDay(ms);
    return { from, to: addDays(from, 1) };
  }
  if (g === "week") {
    const from = startOfWeek(ms, locale);
    return { from, to: addDays(from, 7) };
  }
  const from = startOfMonth(ms);
  return { from, to: addMonths(from, 1) };
}

/** The period `n` steps before (negative) or after (positive) `range`. */
export function shiftPeriod(g: Granularity, range: Range, n: number, locale: string): Range {
  if (g === "month") return periodOf(g, addMonths(range.from, n), locale);
  return periodOf(g, addDays(range.from, n * (g === "week" ? 7 : 1)), locale);
}

/** `count` consecutive periods ending with the one containing `now`, newest first. */
export function recentPeriods(g: Granularity, now: number, count: number, locale: string): Range[] {
  const out: Range[] = [];
  let p = periodOf(g, now, locale);
  for (let i = 0; i < count; i++) {
    out.push(p);
    p = shiftPeriod(g, p, -1, locale);
  }
  return out;
}

/** Local day starts within `range` (DST-safe). */
export function daysIn(range: Range): number[] {
  const out: number[] = [];
  for (let d = range.from; d < range.to; d = addDays(d, 1)) out.push(d);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------------------------

export interface Filters {
  categoryIds: string[];
  moods: Mood[];
  types: SessionType[];
  withNotes: boolean;
  query: string;
}

export const EMPTY_FILTERS: Filters = {
  categoryIds: [],
  moods: [],
  types: [],
  withNotes: false,
  query: "",
};

export function hasFilters(f: Filters): boolean {
  return (
    f.categoryIds.length > 0 ||
    f.moods.length > 0 ||
    f.types.length > 0 ||
    f.withNotes ||
    f.query.trim() !== ""
  );
}

export function sessionType(s: StoredSession): SessionType | "abandoned" {
  if (s.kind !== "focus") return "break";
  if (s.result === "abandoned") return "abandoned";
  return s.result === "partialFocus"
    ? "partialFocus"
    : s.result === "endEarly"
      ? "endEarly"
      : "fullFocus";
}

/**
 * Applies the journal filters. `matches` is the set of ids found by full-text search (null
 * when there is no query). Abandoned sessions never show in the journal.
 */
export function applyFilters(
  sessions: StoredSession[],
  f: Filters,
  matches: Set<string> | null,
): StoredSession[] {
  return sessions.filter((s) => {
    const type = sessionType(s);
    if (type === "abandoned") return false;
    if (f.types.length && !f.types.includes(type)) return false;
    // Category and mood filters describe focus sessions; breaks pass only without them.
    if (f.categoryIds.length && !f.categoryIds.includes(s.categoryId ?? "")) return false;
    if (f.moods.length && (!s.mood || !f.moods.includes(s.mood))) return false;
    if (f.withNotes && !s.notesMd.trim()) return false;
    if (matches && !matches.has(s.id)) return false;
    return true;
  });
}

// ---------------------------------------------------------------------------------------------
// Time allocation
// ---------------------------------------------------------------------------------------------

/** The focused stretches of a session: its span minus its pauses. */
export function focusSegments(s: StoredSession): [number, number][] {
  const pauses = [...s.pauses].sort((a, b) => a.startedAt - b.startedAt);
  const out: [number, number][] = [];
  let cursor = s.startedAt;
  for (const p of pauses) {
    const a = Math.max(p.startedAt, s.startedAt);
    const b = Math.min(p.endedAt, s.endedAt);
    if (b <= a) continue;
    if (a > cursor) out.push([cursor, a]);
    cursor = Math.max(cursor, b);
  }
  if (s.endedAt > cursor) out.push([cursor, s.endedAt]);
  return out;
}

/** Calls `cb(hourStart, ms)` for every local clock hour a segment covers. */
function eachHour(a: number, b: number, cb: (hourStart: number, ms: number) => void) {
  let t = a;
  while (t < b) {
    const d = new Date(t);
    d.setMinutes(0, 0, 0);
    const hourStart = d.getTime();
    const next = new Date(hourStart);
    next.setHours(next.getHours() + 1);
    const end = Math.min(b, next.getTime());
    cb(hourStart, end - t);
    t = end;
  }
}

/** Monday = 0 … Sunday = 6. */
export function weekdayIndex(ms: number): number {
  return (new Date(ms).getDay() + 6) % 7;
}

// ---------------------------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------------------------

export interface DayBucket {
  day: number;
  totalMs: number;
  byCategory: Record<string, number>;
}

export interface Report {
  range: Range;
  /** Days of the range up to `now` (the divisor for daily averages). */
  elapsedDays: number;
  focusMs: number;
  /** Breaks taken: break sessions plus pauses inside focus sessions. */
  breakMs: number;
  avgPerDayMs: number;
  focusSessions: number;
  moods: Record<Mood, number>;
  /** Local hour (0–23) with the most focus, or null without data. */
  mostProductiveHour: number | null;
  /** Weekday index (Monday = 0) with the most focus. */
  mostFocusedWeekday: number | null;
  /** When "distracted" sessions cluster (weekday + hour of their start). */
  mostDistracted: { weekday: number; hour: number } | null;
  daily: DayBucket[];
  byCategory: { categoryId: string; ms: number }[];
  /** heatmap[weekday][hour] = focused ms. */
  heatmap: number[][];
}

const argmax = (values: number[]) => {
  let best = -1;
  let bestValue = 0;
  values.forEach((v, i) => {
    if (v > bestValue) {
      best = i;
      bestValue = v;
    }
  });
  return best < 0 ? null : best;
};

export function buildReport(sessions: StoredSession[], range: Range, now: number): Report {
  const days = daysIn(range);
  const daily: DayBucket[] = days.map((day) => ({ day, totalMs: 0, byCategory: {} }));
  const dayIndex = new Map(days.map((d, i) => [d, i]));
  const heatmap = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const byHour = new Array<number>(24).fill(0);
  const byWeekday = new Array<number>(7).fill(0);
  const byCat = new Map<string, number>();
  const moods: Record<Mood, number> = { focused: 0, neutral: 0, distracted: 0 };
  const distracted = new Map<string, number>();
  let focusMs = 0;
  let breakMs = 0;
  let focusSessions = 0;

  for (const s of sessions) {
    if (s.result === "abandoned") continue;
    if (s.kind !== "focus") {
      breakMs += overlap(s.startedAt, s.endedAt, range.from, range.to);
      continue;
    }
    for (const p of s.pauses) breakMs += overlap(p.startedAt, p.endedAt, range.from, range.to);
    const startsInRange = s.startedAt >= range.from && s.startedAt < range.to;
    if (startsInRange) {
      focusSessions++;
      if (s.mood) moods[s.mood]++;
      if (s.mood === "distracted") {
        const key = `${weekdayIndex(s.startedAt)}:${new Date(s.startedAt).getHours()}`;
        distracted.set(key, (distracted.get(key) ?? 0) + 1);
      }
    }
    const cat = s.categoryId ?? "";
    for (const [a, b] of focusSegments(s)) {
      const lo = Math.max(a, range.from);
      const hi = Math.min(b, range.to);
      if (hi <= lo) continue;
      eachHour(lo, hi, (hourStart, ms) => {
        focusMs += ms;
        const hour = new Date(hourStart).getHours();
        const wd = weekdayIndex(hourStart);
        byHour[hour]! += ms;
        byWeekday[wd]! += ms;
        heatmap[wd]![hour]! += ms;
        byCat.set(cat, (byCat.get(cat) ?? 0) + ms);
        const bucket = daily[dayIndex.get(startOfDay(hourStart)) ?? -1];
        if (bucket) {
          bucket.totalMs += ms;
          bucket.byCategory[cat] = (bucket.byCategory[cat] ?? 0) + ms;
        }
      });
    }
  }

  const elapsedDays = Math.max(1, days.filter((d) => d <= now).length);
  let mostDistracted: Report["mostDistracted"] = null;
  let worst = 0;
  for (const [key, n] of distracted) {
    if (n > worst) {
      worst = n;
      const [weekday, hour] = key.split(":").map(Number);
      mostDistracted = { weekday: weekday!, hour: hour! };
    }
  }

  return {
    range,
    elapsedDays,
    focusMs,
    breakMs,
    avgPerDayMs: focusMs / elapsedDays,
    focusSessions,
    moods,
    mostProductiveHour: argmax(byHour),
    mostFocusedWeekday: argmax(byWeekday),
    mostDistracted,
    daily,
    byCategory: [...byCat.entries()]
      .map(([categoryId, ms]) => ({ categoryId, ms }))
      .sort((a, b) => b.ms - a.ms),
    heatmap,
  };
}

/** Relative change vs the previous period, or null when there is nothing to compare with. */
export function delta(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return (current - previous) / previous;
}

/** Focused ms per day of the range (sparklines). */
export function dailyFocus(sessions: StoredSession[], range: Range): number[] {
  return buildReport(sessions, range, range.to).daily.map((d) => d.totalMs);
}

// ---------------------------------------------------------------------------------------------
// 24 h barcode
// ---------------------------------------------------------------------------------------------

export const SLOT_MS = 15 * 60_000;
export const SLOTS_PER_DAY = 96;

export interface Slot {
  /** Category with the most focus in the slot ("" = none), or null when empty. */
  categoryId: string | null;
  /** Share of the slot spent focusing (0–1). */
  share: number;
}

/** One slot per 15 minutes of the local day (DESIGN §4.5). */
export function barcode(sessions: StoredSession[], dayStart: number): Slot[] {
  const dayEnd = addDays(dayStart, 1);
  const slots = Array.from({ length: SLOTS_PER_DAY }, () => new Map<string, number>());
  // DST days have 92 or 100 quarter hours; index by wall-clock time so the axis stays 00–24.
  const slotOf = (t: number) => {
    const d = new Date(t);
    return Math.min(SLOTS_PER_DAY - 1, d.getHours() * 4 + Math.floor(d.getMinutes() / 15));
  };
  for (const s of sessions) {
    if (s.kind !== "focus" || s.result === "abandoned") continue;
    for (const [a, b] of focusSegments(s)) {
      let t = Math.max(a, dayStart);
      const end = Math.min(b, dayEnd);
      while (t < end) {
        const next = Math.min(end, Math.floor(t / SLOT_MS) * SLOT_MS + SLOT_MS);
        const slot = slots[slotOf(t)]!;
        const cat = s.categoryId ?? "";
        slot.set(cat, (slot.get(cat) ?? 0) + (next - t));
        t = next;
      }
    }
  }
  return slots.map((m) => {
    let total = 0;
    let top: string | null = null;
    let topMs = 0;
    for (const [cat, ms] of m) {
      total += ms;
      if (ms > topMs) {
        topMs = ms;
        top = cat;
      }
    }
    return { categoryId: top, share: Math.min(1, total / SLOT_MS) };
  });
}

// ---------------------------------------------------------------------------------------------
// Streaks
// ---------------------------------------------------------------------------------------------

/**
 * Consecutive days on which the daily goal (number of focus sessions) was reached.
 * `current` counts back from today — or from yesterday while today's goal is still open.
 */
export function streaks(
  sessions: StoredSession[],
  dailyGoal: number,
  now: number,
): { current: number; best: number } {
  if (dailyGoal <= 0) return { current: 0, best: 0 };
  const perDay = new Map<number, number>();
  for (const s of sessions) {
    if (s.kind !== "focus" || s.result === "abandoned") continue;
    const d = startOfDay(s.startedAt);
    perDay.set(d, (perDay.get(d) ?? 0) + 1);
  }
  const met = new Set([...perDay].filter(([, n]) => n >= dailyGoal).map(([d]) => d));
  let best = 0;
  for (const d of met) {
    if (met.has(addDays(d, -1))) continue; // not the first day of a run
    let len = 0;
    for (let x = d; met.has(x); x = addDays(x, 1)) len++;
    best = Math.max(best, len);
  }
  const today = startOfDay(now);
  let cursor = met.has(today) ? today : addDays(today, -1);
  let current = 0;
  while (met.has(cursor)) {
    current++;
    cursor = addDays(cursor, -1);
  }
  return { current, best };
}

/** Hours (0–23) as a short localized label, e.g. "12 PM" / "12 h". */
export function hourLabel(hour: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: "numeric" }).format(new Date(2000, 0, 1, hour));
}

export const HOURS = HOUR;
