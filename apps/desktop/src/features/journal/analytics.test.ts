import { describe, expect, it } from "vitest";
import { addDays, HOUR, MINUTE } from "@/lib/date";
import type { StoredSession } from "@/lib/ipc";
import { parseExportJson } from "@/lib/mockInterchange";
import {
  applyFilters,
  barcode,
  buildReport,
  delta,
  EMPTY_FILTERS,
  focusSegments,
  periodOf,
  recentPeriods,
  shiftPeriod,
  streaks,
} from "./analytics";
import { generateDemoSessions } from "./demoData";

const at = (y: number, mo: number, d: number, h = 0, mi = 0) =>
  new Date(y, mo - 1, d, h, mi).getTime();

let seq = 0;
function session(
  start: number,
  minutes: number,
  patch: Partial<StoredSession> = {},
): StoredSession {
  return {
    id: `s${seq++}`,
    kind: "focus",
    result: "fullFocus",
    intent: "Work",
    categoryId: "a",
    plannedSec: minutes * 60,
    startedAt: start,
    endedAt: start + minutes * MINUTE,
    focusSec: minutes * 60,
    pauseSec: 0,
    overtimeSec: 0,
    mood: null,
    notesMd: "",
    pauses: [],
    ...patch,
  };
}

describe("periods", () => {
  it("computes month, week and day bounds in local time", () => {
    const t = at(2026, 11, 18, 15);
    expect(periodOf("month", t, "fr")).toEqual({ from: at(2026, 11, 1), to: at(2026, 12, 1) });
    // 2026-11-18 is a Wednesday; French weeks start on Monday.
    expect(periodOf("week", t, "fr")).toEqual({ from: at(2026, 11, 16), to: at(2026, 11, 23) });
    expect(periodOf("day", t, "fr")).toEqual({ from: at(2026, 11, 18), to: at(2026, 11, 19) });
  });

  it("shifts periods and lists the recent ones newest first", () => {
    const nov = periodOf("month", at(2026, 11, 18), "fr");
    expect(shiftPeriod("month", nov, -1, "fr").from).toBe(at(2026, 10, 1));
    expect(shiftPeriod("month", nov, 2, "fr").from).toBe(at(2027, 1, 1));
    const weeks = recentPeriods("week", at(2026, 11, 18), 3, "fr");
    expect(weeks.map((w) => w.from)).toEqual([at(2026, 11, 16), at(2026, 11, 9), at(2026, 11, 2)]);
  });
});

describe("report", () => {
  it("splits focus by day, hour and category, excluding pauses", () => {
    const day = at(2026, 11, 16); // Monday
    const s1 = session(at(2026, 11, 16, 9), 60, {
      pauses: [{ startedAt: at(2026, 11, 16, 9, 30), endedAt: at(2026, 11, 16, 9, 40) }],
      mood: "focused",
    });
    const s2 = session(at(2026, 11, 17, 14), 30, { categoryId: "b", mood: "distracted" });
    const brk = session(at(2026, 11, 17, 14, 30), 5, { kind: "break" });
    const range = { from: day, to: addDays(day, 7) };
    const r = buildReport([s1, s2, brk], range, at(2026, 11, 22, 23));

    expect(r.focusMs).toBe(50 * MINUTE + 30 * MINUTE);
    expect(r.breakMs).toBe(10 * MINUTE + 5 * MINUTE);
    expect(r.focusSessions).toBe(2);
    expect(r.moods).toEqual({ focused: 1, neutral: 0, distracted: 1 });
    expect(r.daily[0]!.byCategory).toEqual({ a: 50 * MINUTE });
    expect(r.daily[1]!.byCategory).toEqual({ b: 30 * MINUTE });
    expect(r.mostProductiveHour).toBe(9);
    expect(r.mostFocusedWeekday).toBe(0);
    expect(r.mostDistracted).toEqual({ weekday: 1, hour: 14 });
    expect(r.heatmap[0]![9]).toBe(50 * MINUTE);
    expect(r.byCategory.map((c) => c.categoryId)).toEqual(["a", "b"]);
    expect(r.avgPerDayMs).toBeCloseTo(r.focusMs / 7);
  });

  it("clips sessions that cross midnight or the period edges", () => {
    const s = session(at(2026, 11, 30, 23, 30), 60);
    const nov = periodOf("month", at(2026, 11, 1), "fr");
    const r = buildReport([s], nov, at(2026, 12, 2));
    expect(r.focusMs).toBe(30 * MINUTE);
    expect(r.daily.at(-1)!.totalMs).toBe(30 * MINUTE);
  });

  it("averages only over elapsed days of the current period", () => {
    const s = session(at(2026, 11, 2, 9), 120);
    const r = buildReport([s], periodOf("month", at(2026, 11, 2), "fr"), at(2026, 11, 2, 12));
    expect(r.elapsedDays).toBe(2);
    expect(r.avgPerDayMs).toBe(HOUR);
  });

  it("returns null deltas without a previous value", () => {
    expect(delta(10, 0)).toBeNull();
    expect(delta(15, 10)).toBeCloseTo(0.5);
  });

  it("subtracts pauses from the focused segments", () => {
    const s = session(0, 60, {
      pauses: [
        { startedAt: 10 * MINUTE, endedAt: 20 * MINUTE },
        { startedAt: 50 * MINUTE, endedAt: 70 * MINUTE },
      ],
    });
    expect(focusSegments(s)).toEqual([
      [0, 10 * MINUTE],
      [20 * MINUTE, 50 * MINUTE],
    ]);
  });
});

describe("filters", () => {
  const sessions = [
    session(0, 25, { categoryId: "a", mood: "focused", notesMd: "note" }),
    session(0, 25, { categoryId: "b", result: "partialFocus" }),
    session(0, 5, { kind: "break", categoryId: null }),
    session(0, 25, { result: "abandoned" }),
  ];

  it("drops abandoned sessions and applies each filter", () => {
    expect(applyFilters(sessions, EMPTY_FILTERS, null)).toHaveLength(3);
    expect(applyFilters(sessions, { ...EMPTY_FILTERS, categoryIds: ["a"] }, null)).toHaveLength(1);
    expect(applyFilters(sessions, { ...EMPTY_FILTERS, moods: ["focused"] }, null)).toHaveLength(1);
    expect(applyFilters(sessions, { ...EMPTY_FILTERS, types: ["break"] }, null)).toHaveLength(1);
    expect(
      applyFilters(sessions, { ...EMPTY_FILTERS, types: ["partialFocus"] }, null),
    ).toHaveLength(1);
    expect(applyFilters(sessions, { ...EMPTY_FILTERS, withNotes: true }, null)).toHaveLength(1);
    expect(applyFilters(sessions, EMPTY_FILTERS, new Set([sessions[1]!.id]))).toHaveLength(1);
  });
});

describe("barcode", () => {
  it("colors each 15-minute slot by its dominant category with the focused share", () => {
    const day = at(2026, 11, 16);
    const slots = barcode(
      [
        session(at(2026, 11, 16, 9), 15, { categoryId: "a" }),
        session(at(2026, 11, 16, 9, 15), 10, { categoryId: "b" }),
        session(at(2026, 11, 16, 9, 25), 2, { categoryId: "a" }),
      ],
      day,
    );
    expect(slots).toHaveLength(96);
    expect(slots[36]).toEqual({ categoryId: "a", share: 1 });
    expect(slots[37]!.categoryId).toBe("b");
    expect(slots[37]!.share).toBeCloseTo(12 / 15);
    expect(slots[38]).toEqual({ categoryId: null, share: 0 });
  });
});

describe("streaks", () => {
  it("counts consecutive days that reached the goal", () => {
    const now = at(2026, 11, 20, 10);
    const days = [15, 16, 17, 19, 20];
    const sessions = days.flatMap((d) => [
      session(at(2026, 11, d, 9), 25),
      session(at(2026, 11, d, 10), 25),
    ]);
    expect(streaks(sessions, 2, now)).toEqual({ current: 2, best: 3 });
    // Today's goal still open: the streak counts up to yesterday.
    expect(streaks(sessions.slice(0, -1), 2, now)).toEqual({ current: 1, best: 3 });
    expect(streaks(sessions, 0, now)).toEqual({ current: 0, best: 0 });
  });
});

describe("demo data", () => {
  it("generates about three months of plausible sessions that import cleanly", () => {
    const now = at(2026, 12, 2, 18);
    const rows = generateDemoSessions(now);
    expect(rows.length).toBeGreaterThan(500);
    expect(rows.every((r) => Date.parse(r.endDate) <= now)).toBe(true);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    expect(generateDemoSessions(now)).toEqual(rows); // deterministic
    const first = Math.min(...rows.map((r) => Date.parse(r.startDate)));
    expect(now - first).toBeGreaterThan(80 * 24 * HOUR);

    const { rows: parsed, issues } = parseExportJson(JSON.stringify(rows));
    expect(issues).toEqual([]);
    expect(parsed).toHaveLength(rows.length);
    expect(parsed.some((p) => p.session.mood === "distracted")).toBe(true);
    expect(parsed.some((p) => p.session.notesMd)).toBe(true);
    expect(parsed.some((p) => p.session.kind === "long_break")).toBe(true);
  });
});
