/** Pure helpers for the day calendar: block layout, day statistics. */
import { HOUR, overlap } from "@/lib/date";
import type { Mood, StoredSession, TimerSnapshot } from "@/lib/ipc";

/** Overlaps shorter than this don't push blocks side by side (back-to-back sessions). */
const OVERLAP_TOLERANCE = 30_000;

export interface Span {
  id: string;
  start: number;
  end: number;
}

export interface Placed<T extends Span> {
  item: T;
  /** Offset from the top of the day, in hours (may be clipped to the day). */
  top: number;
  height: number;
  /** Column inside its overlap cluster and the cluster's column count. */
  col: number;
  cols: number;
}

/**
 * Lays out spans for one day: clips them to `[dayStart, dayEnd)` and puts overlapping spans
 * side by side (greedy columns per overlap cluster, like most calendar apps).
 */
export function layoutDay<T extends Span>(
  items: T[],
  dayStart: number,
  dayEnd: number,
): Placed<T>[] {
  const visible = items
    .filter((s) => s.end > dayStart && s.start < dayEnd)
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Placed<T>[] = [];
  let cluster: Placed<T>[] = [];
  let clusterEnd = -Infinity;
  let columnEnds: number[] = [];

  const flush = () => {
    const cols = Math.max(1, columnEnds.length);
    cluster.forEach((p) => (p.cols = cols));
    out.push(...cluster);
    cluster = [];
    columnEnds = [];
  };

  for (const item of visible) {
    if (item.start >= clusterEnd - OVERLAP_TOLERANCE) flush();
    let col = columnEnds.findIndex((end) => end <= item.start + OVERLAP_TOLERANCE);
    if (col === -1) {
      col = columnEnds.length;
      columnEnds.push(item.end);
    } else columnEnds[col] = item.end;
    const start = Math.max(item.start, dayStart);
    const end = Math.min(item.end, dayEnd);
    cluster.push({
      item,
      top: (start - dayStart) / HOUR,
      height: (end - start) / HOUR,
      col,
      cols: 1,
    });
    clusterEnd = Math.max(clusterEnd, item.end);
  }
  flush();
  return out;
}

/** The running timer as a span to draw (hatched) in the calendar, if any. */
export function liveSpan(snapshot: TimerSnapshot | null, now: number) {
  const run = snapshot?.run;
  if (!snapshot || !run || snapshot.phase === "idle" || snapshot.phase === "breathing") return null;
  const end = run.endedAt ?? now;
  if (end <= run.startedAt) return null;
  return {
    id: `live-${run.id}`,
    start: run.startedAt,
    end,
    kind: run.kind,
    intent: run.intent,
    categoryId: run.categoryId ?? null,
  };
}

export interface DayStats {
  moods: Record<Mood, number>;
  /** Focused time in the day (recorded focus sessions + the live one), ms. */
  focusMs: number;
  /** Focused time per category id ("" = none), largest first. */
  byCategory: { categoryId: string; ms: number }[];
}

/**
 * Statistics for the day header. Sessions crossing midnight count pro rata; abandoned sessions
 * don't count. `live` adds the running focus session.
 */
export function dayStats(
  sessions: StoredSession[],
  dayStart: number,
  dayEnd: number,
  live?: { start: number; end: number; kind: string; categoryId: string | null } | null,
): DayStats {
  const moods: Record<Mood, number> = { focused: 0, neutral: 0, distracted: 0 };
  const byCat = new Map<string, number>();
  let focusMs = 0;
  const add = (cat: string | null | undefined, ms: number) => {
    if (ms <= 0) return;
    focusMs += ms;
    byCat.set(cat ?? "", (byCat.get(cat ?? "") ?? 0) + ms);
  };

  for (const s of sessions) {
    if (s.kind !== "focus" || s.result === "abandoned") continue;
    const span = s.endedAt - s.startedAt;
    const inDay = overlap(s.startedAt, s.endedAt, dayStart, dayEnd);
    if (inDay <= 0 || span <= 0) continue;
    add(s.categoryId, (s.focusSec * 1000 * inDay) / span);
    if (s.mood && s.startedAt >= dayStart && s.startedAt < dayEnd) moods[s.mood]++;
  }
  if (live && live.kind === "focus") {
    add(live.categoryId, overlap(live.start, live.end, dayStart, dayEnd));
  }
  const byCategory = [...byCat.entries()]
    .map(([categoryId, ms]) => ({ categoryId, ms }))
    .sort((a, b) => b.ms - a.ms);
  return { moods, focusMs, byCategory };
}

/** "4H 38M" as in the mono stats line. */
export function formatHoursMinutes(ms: number): string {
  const total = Math.round(ms / 60_000);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}H ${String(m).padStart(2, "0")}M` : `${m}M`;
}

/** Zoom levels of the timeline, in pixels per hour. */
export const ZOOM_LEVELS = [48, 60, 72, 96, 120, 144, 180, 240, 300] as const;
const MAX_ZOOM = ZOOM_LEVELS[ZOOM_LEVELS.length - 1] as number;
/** A block this tall shows one line of text and is a 24 px target (WCAG 2.5.8; blocks lose 1 px). */
export const MIN_TEXT_PX = 25;
/** Shorter spans don't zoom further in (a 1 min abandoned session stays a sliver). */
const MIN_READABLE_SPAN = 5 * 60_000;
/** Room kept above the first and below the last session when they fit the view. */
export const ZOOM_MARGIN = 0.5 * HOUR;

/**
 * Pixels per hour for a day: zoomed in enough for the shortest span to show its text, and
 * otherwise as much as lets the first-to-last span (plus margins) fit the view. Snapped to
 * {@link ZOOM_LEVELS} so the zoom doesn't creep while a session runs.
 */
export function hourHeight(spans: Span[], viewportPx: number): number {
  if (spans.length === 0 || viewportPx <= 0) return ZOOM_LEVELS[0];
  const shortest = Math.max(MIN_READABLE_SPAN, Math.min(...spans.map((s) => s.end - s.start)));
  const need = MIN_TEXT_PX / (shortest / HOUR);
  const first = Math.min(...spans.map((s) => s.start));
  const last = Math.max(...spans.map((s) => s.end));
  const fit = viewportPx / ((last - first + 2 * ZOOM_MARGIN) / HOUR);
  const readable = ZOOM_LEVELS.find((z) => z >= need) ?? MAX_ZOOM;
  const fitting = [...ZOOM_LEVELS].reverse().find((z) => z <= fit) ?? ZOOM_LEVELS[0];
  return Math.max(readable, fitting);
}
