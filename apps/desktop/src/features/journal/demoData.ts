/**
 * Realistic demo history (about three months) in Momentum's JSON export format, so it goes
 * through the real import path (`import_sessions_text`) rather than a test-only shortcut.
 * Deterministic for a given seed and "now".
 */
import { addDays, MINUTE, startOfDay } from "@/lib/date";
import type { Mood, SessionResult } from "@/lib/ipc";
import { exportType, type ExportCategory, type ExportSession } from "@/lib/mockInterchange";

const CATEGORIES: ExportCategory[] = [
  {
    id: "7c1f9a52-0d2e-4a7e-9b0f-1d5b1c3e0a01",
    title: "Deep work",
    status: "active",
    color: "#E5484D",
  },
  {
    id: "7c1f9a52-0d2e-4a7e-9b0f-1d5b1c3e0a02",
    title: "Code review",
    status: "active",
    color: "#3B82F6",
  },
  {
    id: "7c1f9a52-0d2e-4a7e-9b0f-1d5b1c3e0a03",
    title: "Writing",
    status: "active",
    color: "#14B8A6",
  },
  {
    id: "7c1f9a52-0d2e-4a7e-9b0f-1d5b1c3e0a04",
    title: "Learning",
    status: "active",
    color: "#7C3AED",
  },
  {
    id: "7c1f9a52-0d2e-4a7e-9b0f-1d5b1c3e0a05",
    title: "Admin",
    status: "active",
    color: "#F59E0B",
  },
];

const INTENTS: Record<string, string[]> = {
  "Deep work": [
    "Refactor the sync engine",
    "Design the import pipeline",
    "Prototype offline mode",
    "Fix the calendar drag bug",
    "Profile startup time",
    "Write the migration for v2 schema",
    "Spike: background audio",
  ],
  "Code review": [
    "Review PR #128",
    "Review the auth changes",
    "Pair on flaky tests",
    "Triage new issues",
  ],
  Writing: [
    "Draft the release notes",
    "Write the onboarding guide",
    "Blog post outline",
    "Update the README",
  ],
  Learning: [
    "Read: Designing Data-Intensive Apps",
    "Rust async course",
    "Watch the WWDC session",
    "SQLite internals",
  ],
  Admin: ["Inbox zero", "Plan the week", "Expense report", "1:1 prep"],
};

const NOTES = [
  "Good flow, finished earlier than expected.",
  "Slack kept pinging, muted it halfway.",
  "Found the root cause: a stale cache key.",
  "Need to follow up with design tomorrow.",
  "Wrote tests first, it paid off.",
  "Tired after lunch — shorter session next time.",
  "Outline done, the intro still needs work.",
  "Blocked on API access; switched to docs.",
];

/** mulberry32: tiny seeded PRNG. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

export function generateDemoSessions(now: number, days = 92, seed = 42): ExportSession[] {
  const r = rng(seed);
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)]!;
  const out: ExportSession[] = [];
  let n = 0;
  const id = () =>
    `d3m0${(seed % 1000).toString().padStart(4, "0")}-0000-4000-8000-${(n++).toString(16).padStart(12, "0")}`;

  const push = (
    kind: ExportSession["kind"],
    start: number,
    plannedMin: number,
    category: ExportCategory | null,
    opts: {
      title?: string;
      mood?: Mood | null;
      notes?: string;
      pauseMin?: number;
      focusMin?: number;
    } = {},
  ) => {
    const focusMin = opts.focusMin ?? plannedMin;
    const pauseMin = opts.pauseMin ?? 0;
    const end = start + (focusMin + pauseMin) * MINUTE;
    if (end > now) return null;
    const pauses = [];
    if (pauseMin > 0) {
      const ps = start + Math.round(focusMin * 0.5) * MINUTE;
      pauses.push({ startDate: iso(ps), endDate: iso(ps + pauseMin * MINUTE) });
    }
    let result: SessionResult | null = "fullFocus";
    if (kind === "focus") {
      result =
        focusMin >= plannedMin
          ? "fullFocus"
          : focusMin * 2 >= plannedMin
            ? "partialFocus"
            : "endEarly";
    }
    out.push({
      id: id(),
      title: opts.title ?? "",
      category,
      type: exportType(kind, result),
      duration: focusMin * 60,
      pauseDuration: pauseMin * 60,
      startDate: iso(start),
      endDate: iso(end),
      notes: opts.notes ?? "",
      pauses,
      mood: opts.mood ?? null,
      plannedDuration: plannedMin * 60,
      kind,
      result,
    });
    return end;
  };

  const today = startOfDay(now);
  for (let d = days - 1; d >= 0; d--) {
    const day = addDays(today, -d);
    const weekday = new Date(day).getDay(); // 0 = Sunday
    const weekend = weekday === 0 || weekday === 6;
    // Some days off, lighter weekends, a slow ramp-up over the period.
    if (r() < (weekend ? 0.65 : 0.06)) continue;
    const ramp = 0.75 + 0.35 * ((days - d) / days);
    const target = Math.max(1, Math.round((weekend ? 2 + r() * 2 : 5 + r() * 5) * ramp));
    let t = day + (8 * 60 + 15 + Math.floor(r() * 100)) * MINUTE;
    let streak = 0;
    for (let i = 0; i < target; i++) {
      const hour = new Date(t).getHours();
      if (hour >= 12 && hour < 13 && r() < 0.8) t += (45 + Math.floor(r() * 30)) * MINUTE; // lunch
      const cat = r() < 0.42 ? CATEGORIES[0]! : pick(CATEGORIES);
      const planned = pick(cat.title === "Admin" ? [15, 20, 25] : [25, 25, 40, 50, 50]);
      const afternoon = new Date(t).getHours() >= 14;
      const roll = r();
      const mood: Mood | null =
        roll < (afternoon ? 0.18 : 0.07)
          ? "distracted"
          : roll < 0.62
            ? "focused"
            : roll < 0.95
              ? "neutral"
              : null;
      const ending = r();
      const focusMin =
        mood === "distracted" && ending < 0.5
          ? Math.round(planned * (0.3 + r() * 0.4))
          : ending < 0.06
            ? Math.round(planned * 0.6)
            : planned;
      const end = push("focus", t, planned, cat, {
        title: pick(INTENTS[cat.title]!),
        mood,
        notes: r() < 0.28 ? pick(NOTES) : "",
        pauseMin: r() < 0.15 ? 2 + Math.floor(r() * 8) : 0,
        focusMin,
      });
      if (end === null) break;
      t = end;
      streak++;
      const long = streak % 4 === 0;
      const brk = long ? 15 : 5;
      const bEnd = push(long ? "long_break" : "break", t, brk, null, {
        focusMin: brk + Math.floor(r() * 4),
      });
      if (bEnd === null) break;
      t = bEnd + Math.floor(r() * 12) * MINUTE;
    }
    // The occasional late-night session that crosses midnight.
    if (!weekend && r() < 0.08) {
      push("focus", day + (23 * 60 + 40 + Math.floor(r() * 15)) * MINUTE, 50, CATEGORIES[0]!, {
        title: pick(INTENTS["Deep work"]!),
        mood: "focused",
        notes: "Late night, but the house was quiet.",
        focusMin: 50 + Math.floor(r() * 25),
      });
    }
  }
  return out;
}
