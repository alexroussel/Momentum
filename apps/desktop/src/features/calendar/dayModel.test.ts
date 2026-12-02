import { describe, expect, it } from "vitest";
import type { StoredSession } from "@/lib/ipc";
import { dayStats, formatHoursMinutes, layoutDay, liveSpan } from "./dayModel";

const H = 3_600_000;
const M = 60_000;

const span = (id: string, startH: number, endH: number) => ({
  id,
  start: startH * H,
  end: endH * H,
});

function session(patch: Partial<StoredSession>): StoredSession {
  return {
    id: crypto.randomUUID(),
    kind: "focus",
    result: "fullFocus",
    intent: "",
    categoryId: "a",
    plannedSec: 1500,
    startedAt: 9 * H,
    endedAt: 9 * H + 25 * M,
    focusSec: 1500,
    pauseSec: 0,
    overtimeSec: 0,
    mood: null,
    notesMd: "",
    pauses: [],
    ...patch,
  };
}

describe("layoutDay", () => {
  it("stacks non-overlapping spans in one column", () => {
    const out = layoutDay([span("b", 10, 11), span("a", 8, 9)], 0, 24 * H);
    expect(out.map((p) => [p.item.id, p.top, p.height, p.col, p.cols])).toEqual([
      ["a", 8, 1, 0, 1],
      ["b", 10, 1, 0, 1],
    ]);
  });

  it("puts overlapping spans side by side and reuses free columns", () => {
    const out = layoutDay([span("a", 8, 10), span("b", 9, 11), span("c", 10, 12)], 0, 24 * H);
    const byId = Object.fromEntries(out.map((p) => [p.item.id, p]));
    expect([byId.a!.col, byId.b!.col, byId.c!.col]).toEqual([0, 1, 0]);
    expect(out.every((p) => p.cols === 2)).toBe(true);
  });

  it("clips spans to the day", () => {
    const out = layoutDay([span("late", 23, 25), span("other", 30, 31)], 0, 24 * H);
    expect(out).toHaveLength(1);
    expect([out[0]!.top, out[0]!.height]).toEqual([23, 1]);
  });
});

describe("dayStats", () => {
  it("sums focus by category, counts moods and skips breaks and abandoned", () => {
    const stats = dayStats(
      [
        session({ categoryId: "a", mood: "focused" }),
        session({ categoryId: "b", focusSec: 3000, mood: "neutral" }),
        session({ kind: "break", focusSec: 300 }),
        session({ result: "abandoned", focusSec: 999 }),
      ],
      0,
      24 * H,
    );
    expect(stats.focusMs).toBe(4500 * 1000);
    expect(stats.byCategory.map((c) => c.categoryId)).toEqual(["b", "a"]);
    expect(stats.moods).toEqual({ focused: 1, neutral: 1, distracted: 0 });
  });

  it("splits a session crossing midnight and adds the live run", () => {
    const crossing = session({ startedAt: 23 * H, endedAt: 25 * H, focusSec: 7200 });
    expect(dayStats([crossing], 0, 24 * H).focusMs).toBe(H);
    const live = { start: 10 * H, end: 10 * H + 15 * M, kind: "focus", categoryId: null };
    expect(dayStats([], 0, 24 * H, live).byCategory).toEqual([{ categoryId: "", ms: 15 * M }]);
  });
});

describe("liveSpan", () => {
  it("ignores idle and breathing, ends at now or at the reflection time", () => {
    expect(liveSpan(null, 0)).toBeNull();
    const run = {
      id: "r",
      kind: "focus" as const,
      intent: "x",
      categoryId: null,
      plannedMs: 0,
      startedAt: 100,
      breathingStartedAt: null,
      pausedMsClosed: 0,
      pausedAt: null,
      elapsedMs: 0,
      endedAt: null as number | null,
    };
    const snap = {
      phase: "focus" as const,
      pausedFrom: null,
      now: 0,
      run,
      reflectionDeadline: null,
      undoExpiresAt: null,
      focusStreak: 0,
      nextBreakKind: "break" as const,
    };
    expect(liveSpan(snap, 500)?.end).toBe(500);
    expect(liveSpan({ ...snap, phase: "breathing" }, 500)).toBeNull();
    expect(
      liveSpan({ ...snap, phase: "reflection", run: { ...run, endedAt: 300 } }, 500)?.end,
    ).toBe(300);
  });
});

it("formats hours and minutes", () => {
  expect(formatHoursMinutes(4 * H + 38 * M)).toBe("4H 38M");
  expect(formatHoursMinutes(5 * M)).toBe("5M");
});
