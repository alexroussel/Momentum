/**
 * Text on a category color (buttons, calendar blocks): picks a fill and a text color that reach
 * WCAG AA (4.5:1) for any color a category can have. White text is kept when darkening the fill
 * slightly is enough (red, blue, pink, indigo, grey); light colors (teal, amber, green, orange,
 * cyan, lime) keep their fill and get dark text instead (ADR-063).
 */

export const DARK_TEXT = "#141416";
const AA = 4.5;
/** Largest OKLab lightness drop that still reads as the same color. */
const MAX_DARKEN = 0.08;

export interface OnColor {
  /** Background to paint. */
  fill: string;
  /** Text and icon color on that background. */
  text: string;
}

type Rgb = [number, number, number];

function parseHex(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1] ?? "", 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const toHex = (rgb: Rgb) =>
  "#" +
  rgb
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");

const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gam = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

function luminance([r, g, b]: Rgb): number {
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio between two colors. */
export function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function toOklab([r, g, b]: Rgb): Rgb {
  const [lr, lg, lb] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, a, b]: Rgb): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    gam(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    gam(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    gam(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ].map((v) => Math.min(1, Math.max(0, v))) as Rgb;
}

const WHITE: Rgb = [1, 1, 1];

/** Fill and text for a surface painted with `hex`. Unknown values fall back to white text. */
export function onColor(hex: string): OnColor {
  const rgb = parseHex(hex);
  if (!rgb) return { fill: hex, text: "#fff" };
  if (contrast(rgb, WHITE) >= AA) return { fill: hex, text: "#fff" };
  const [L, a, b] = toOklab(rgb);
  for (let drop = 0.005; drop <= MAX_DARKEN + 1e-9; drop += 0.005) {
    const darker = fromOklab([L - drop, a, b]);
    if (contrast(darker, WHITE) >= AA) return { fill: toHex(darker), text: "#fff" };
  }
  return { fill: hex, text: DARK_TEXT };
}
