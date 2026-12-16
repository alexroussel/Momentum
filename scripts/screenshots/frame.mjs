/**
 * The stage every README capture sits on (ADR-057): the window with rounded corners and a drop
 * shadow on a soft gradient. Shared by capture.mjs (browser preview) and frame-native.mjs (the
 * real app on each OS).
 */

export const FRAME = {
  dark: {
    stage:
      "radial-gradient(80% 70% at 18% 8%, rgb(229 72 77 / 0.26), transparent 62%)," +
      "radial-gradient(70% 60% at 92% 100%, rgb(99 102 241 / 0.18), transparent 62%), #17171a",
    shadow: "0 28px 56px -14px rgb(0 0 0 / 0.6), 0 0 0 1px rgb(255 255 255 / 0.07)",
  },
  light: {
    stage:
      "radial-gradient(80% 70% at 18% 8%, rgb(229 72 77 / 0.16), transparent 62%)," +
      "radial-gradient(70% 60% at 92% 100%, rgb(99 102 241 / 0.13), transparent 62%), #efede8",
    shadow: "0 28px 56px -14px rgb(23 23 26 / 0.3), 0 0 0 1px rgb(23 23 26 / 0.08)",
  },
};

/** Stage geometry for a window of `width` × `height` CSS pixels. */
export function stageOf({ width, height }, { pad = 56, radius = 12 } = {}) {
  return { width, height, pad, radius, stageW: width + 2 * pad, stageH: height + 2 * pad };
}

export function stageHtml(g, theme, inner = "") {
  const f = FRAME[theme];
  return `<!doctype html><html><body style="margin:0">
    <div style="width:${g.stageW}px;height:${g.stageH}px;background:${f.stage};display:grid;place-items:center">
      <div style="width:${g.width}px;height:${g.height}px;border-radius:${g.radius}px;overflow:hidden;box-shadow:${f.shadow}">${inner}</div>
    </div></body></html>`;
}
