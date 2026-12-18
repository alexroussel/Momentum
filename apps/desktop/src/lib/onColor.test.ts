import { describe, expect, it } from "vitest";
import { DARK_TEXT, onColor } from "./onColor";

const PRESETS = [
  "#E5484D",
  "#7C3AED",
  "#14B8A6",
  "#F59E0B",
  "#3B82F6",
  "#22C55E",
  "#EC4899",
  "#F97316",
  "#6366F1",
  "#06B6D4",
  "#84CC16",
  "#8B8D98",
];

function ratio(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = parseInt(hex.replace("#", ""), 16);
    const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  };
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe("onColor", () => {
  it("reaches AA on every preset color", () => {
    for (const hex of PRESETS) {
      const { fill, text } = onColor(hex);
      const full = text === "#fff" ? "#ffffff" : text;
      expect(ratio(fill, full), hex).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps white on colors that pass and darkens nearly-passing ones slightly", () => {
    expect(onColor("#7C3AED")).toEqual({ fill: "#7C3AED", text: "#fff" });
    const red = onColor("#E5484D");
    expect(red.text).toBe("#fff");
    expect(red.fill).not.toBe("#E5484D");
  });

  it("puts dark text on light colors instead of darkening them a lot", () => {
    expect(onColor("#F59E0B")).toEqual({ fill: "#F59E0B", text: DARK_TEXT });
    expect(onColor("#14B8A6").text).toBe(DARK_TEXT);
  });
});
