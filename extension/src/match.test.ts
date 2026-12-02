import { describe, expect, it } from "vitest";
import cases from "./match.cases.json";
import { normalizeSitePattern, siteMatches } from "./match";
import {
  blockedPageUrl,
  effectivePolicy,
  formatClock,
  OFFLINE_GRACE_MS,
  originalUrl,
  remainingNow,
  shouldBlock,
} from "./policy";
import type { SitePolicy } from "./protocol";

describe("site patterns (shared with Rust)", () => {
  it.each(cases.normalize)("normalizes %s", (input, expected) => {
    expect(normalizeSitePattern(input)).toBe(expected);
  });

  it.each(cases.matching)("$pattern vs $url → $matches", ({ pattern, url, matches }) => {
    expect(siteMatches(pattern, url)).toBe(matches);
  });
});

const policy = (patch: Partial<SitePolicy> = {}): SitePolicy => ({
  active: true,
  list: "focus",
  mode: "block",
  patterns: ["youtube.com"],
  intent: "Write the report",
  categoryColor: "#E5484D",
  kind: "focus",
  paused: false,
  plannedMs: 25 * 60_000,
  remainingMs: 20 * 60_000,
  serverNow: 0,
  emergencyUntil: null,
  emergencyAvailable: true,
  emergencyMinutes: 5,
  ...patch,
});

describe("blocking decisions", () => {
  it("blocks listed sites, or everything but the list in allow-list mode", () => {
    expect(shouldBlock(policy(), "https://www.youtube.com/watch?v=1")).toBe(true);
    expect(shouldBlock(policy(), "https://github.com/")).toBe(false);
    expect(shouldBlock(policy(), "chrome://newtab/")).toBe(false);
    const allow = policy({ mode: "allow", patterns: ["github.com"] });
    expect(shouldBlock(allow, "https://github.com/x")).toBe(false);
    expect(shouldBlock(allow, "https://news.example/")).toBe(true);
    expect(shouldBlock(allow, "about:blank")).toBe(false);
    expect(shouldBlock(policy({ active: false }), "https://youtube.com")).toBe(false);
  });

  it("round-trips the original URL through the blocked page", () => {
    const base = "chrome-extension://abc/blocked.html";
    const original = "https://www.youtube.com/watch?v=1&t=2#x";
    const blocked = blockedPageUrl(base, original);
    expect(originalUrl(base, blocked)).toBe(original);
    expect(originalUrl(base, "https://youtube.com")).toBeNull();
    expect(originalUrl(base, `${base}?u=${encodeURIComponent("javascript:alert(1)")}`)).toBeNull();
  });

  it("keeps blocking offline only until the planned end + grace", () => {
    const stored = { policy: policy({ remainingMs: 60_000 }), receivedAt: 1_000 };
    expect(remainingNow(stored, 31_000)).toBe(30_000);
    expect(effectivePolicy(stored, false, 31_000)).not.toBeNull();
    expect(effectivePolicy(stored, false, 61_000 + OFFLINE_GRACE_MS + 1_000)).toBeNull();
    expect(effectivePolicy(stored, true, 61_000 + OFFLINE_GRACE_MS + 1_000)).not.toBeNull();
    const paused = { policy: policy({ paused: true, remainingMs: 60_000 }), receivedAt: 0 };
    expect(remainingNow(paused, 10 * 60_000)).toBe(60_000);
  });

  it("formats clocks", () => {
    expect(formatClock(25 * 60_000)).toBe("25:00");
    expect(formatClock(59_001)).toBe("1:00");
    expect(formatClock(3_725_000)).toBe("1:02:05");
    expect(formatClock(-192_000)).toBe("+3:12");
  });
});
