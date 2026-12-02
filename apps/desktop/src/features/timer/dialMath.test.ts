import { describe, expect, it } from "vitest";
import {
  accumulatedForPointer,
  angleFromPoint,
  clampMinutes,
  handAngle,
  sectorPath,
  snapMinutes,
  unwrapDelta,
} from "./dialMath";
import { formatClock, formatCountdown, formatMinutes, parseDuration } from "@/lib/time";

describe("angleFromPoint", () => {
  it("measures clockwise from 12 o'clock with y pointing down", () => {
    expect(angleFromPoint(0, 0, 0, -10)).toBeCloseTo(0);
    expect(angleFromPoint(0, 0, 10, 0)).toBeCloseTo(90);
    expect(angleFromPoint(0, 0, 0, 10)).toBeCloseTo(180);
    expect(angleFromPoint(0, 0, -10, 0)).toBeCloseTo(270);
  });
});

describe("unwrapDelta", () => {
  it("takes the shortest way across 12 o'clock", () => {
    expect(unwrapDelta(354, 6)).toBe(12);
    expect(unwrapDelta(6, 354)).toBe(-12);
    expect(unwrapDelta(90, 100)).toBe(10);
    expect(unwrapDelta(0, 180)).toBe(180);
  });
});

describe("dragging", () => {
  it("clockwise accumulates past one lap (focus beyond 60 min)", () => {
    // From 58 min, move the pointer to the 2-minute mark: one lap later = 62 min.
    const acc = accumulatedForPointer(58, 12);
    expect(acc / 6).toBeCloseTo(62);
  });

  it("counter-clockwise from zero gives a break", () => {
    const acc = accumulatedForPointer(0, 330);
    expect(acc / 6).toBeCloseTo(-5);
  });

  it("grabbing on the same lap keeps the lap", () => {
    expect(accumulatedForPointer(25, 180) / 6).toBeCloseTo(30);
    expect(accumulatedForPointer(-10, 270) / 6).toBeCloseTo(-15);
  });
});

describe("snapping and clamping", () => {
  it("snaps to minutes with a stronger 5-minute magnet", () => {
    expect(snapMinutes(23.4)).toBe(23);
    expect(snapMinutes(24.5)).toBe(25);
    expect(snapMinutes(25.6)).toBe(25);
    expect(snapMinutes(26.7)).toBe(27);
    expect(snapMinutes(-9.5)).toBe(-10);
    expect(Object.is(snapMinutes(-0.2), 0)).toBe(true);
  });

  it("clamps to the allowed range", () => {
    expect(clampMinutes(250)).toBe(180);
    expect(clampMinutes(-90)).toBe(-60);
  });
});

describe("handAngle and sector", () => {
  it("maps minutes to the hand position", () => {
    expect(handAngle(15)).toBe(90);
    expect(handAngle(60)).toBe(360);
    expect(handAngle(75)).toBe(90);
    expect(handAngle(-15)).toBe(270);
    expect(handAngle(0)).toBe(0);
  });

  it("draws clockwise for focus and counter-clockwise for breaks", () => {
    expect(sectorPath(200, 200, 100, 15)).toBe("M 200 200 L 200 100 A 100 100 0 0 1 300 200 Z");
    expect(sectorPath(200, 200, 100, -15)).toBe("M 200 200 L 200 100 A 100 100 0 0 0 100 200 Z");
    expect(sectorPath(200, 200, 100, 0)).toBe("");
    expect(sectorPath(200, 200, 100, 45)).toContain(" 0 1 1 ");
  });
});

describe("parseDuration", () => {
  it.each([
    ["45", 45],
    ["45m", 45],
    ["90 min", 90],
    ["1h30", 90],
    ["1h 30m", 90],
    ["1:30", 90],
    ["2h", 120],
    ["-10", -10],
    ["-1h", -60],
  ])("%s → %d", (input, expected) => {
    expect(parseDuration(input)).toBe(expected);
  });

  it.each(["", "abc", "0", "1:75", "12345"])("rejects %j", (input) => {
    expect(parseDuration(input)).toBeNull();
  });
});

describe("formatting", () => {
  it("formats clocks and durations", () => {
    expect(formatClock(45 * 60_000)).toBe("45:00");
    expect(formatClock(65 * 60_000 + 3_000)).toBe("1:05:03");
    expect(formatCountdown(25 * 60_000 - 1)).toBe("25:00");
    expect(formatCountdown(400)).toBe("00:01");
    expect(formatCountdown(0)).toBe("00:00");
    expect(formatMinutes(80)).toBe("1h 20m");
    expect(formatMinutes(45)).toBe("45m");
    expect(formatMinutes(120)).toBe("2h");
  });
});
