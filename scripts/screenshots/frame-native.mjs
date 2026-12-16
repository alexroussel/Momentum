#!/usr/bin/env node
/**
 * Frames the real app's window captures (scripts/screenshots/native/run.sh, one folder per OS)
 * like the other README captures, and renders a recorded CLI transcript as a terminal:
 *
 *   node scripts/screenshots/frame-native.mjs <dir>
 *
 * <dir>/{windows,macos,linux}/window.png (+ geometry.json) → docs/assets/os-<os>.png
 * (folders may also be named native-<os>, as the CI artifacts are)
 * <dir>/macos/cli.txt (or the first cli.txt found)        → docs/assets/terminal.png
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { stageHtml, stageOf } from "./frame.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = path.join(ROOT, "docs/assets");
const dir = process.argv[2];
if (!dir) {
  console.error("usage: frame-native.mjs <dir>");
  process.exit(2);
}

const FONT = path.join(
  ROOT,
  "apps/desktop/node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
);

/** PNG width × height from its header. */
function pngSize(file) {
  const b = fs.readFileSync(file);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

const escape = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** `<dir>/<os>` or `<dir>/native-<os>` (CI artifact name). */
const folder = (os) =>
  [os, `native-${os}`].map((n) => path.join(dir, n)).find((d) => fs.existsSync(d)) ??
  path.join(dir, os);

const browser = await chromium.launch();
try {
  for (const os of ["macos", "windows", "linux"]) {
    const png = path.join(folder(os), "window.png");
    if (!fs.existsSync(png)) {
      console.warn(`  (no ${os} capture)`);
      continue;
    }
    const geometryFile = path.join(folder(os), "geometry.json");
    const scale = fs.existsSync(geometryFile)
      ? JSON.parse(fs.readFileSync(geometryFile, "utf8")).scale || 1
      : 1;
    const px = pngSize(png);
    // screencapture -l on a Retina display is 2x whatever the reported scale; trust the pixels.
    const cssWidth = 1120;
    const ratio = px.width / cssWidth;
    const size = { width: cssWidth, height: Math.round(px.height / ratio) };
    const g = stageOf(size, { pad: 56, radius: 10 });
    const context = await browser.newContext({
      deviceScaleFactor: Math.max(1, Math.min(2, ratio)),
    });
    const page = await context.newPage();
    await page.setViewportSize({ width: g.stageW, height: g.stageH });
    const src = `data:image/png;base64,${fs.readFileSync(png).toString("base64")}`;
    await page.setContent(
      stageHtml(g, "dark", `<img src="${src}" style="display:block;width:100%;height:100%">`),
    );
    await page.locator("img").evaluate((img) => img.decode());
    await page.screenshot({ path: path.join(OUT, `os-${os}.png`) });
    await context.close();
    console.log(`  os-${os}.png (${px.width}×${px.height}, scale ${scale})`);
  }

  const transcript = ["macos", "linux", "windows"]
    .map((os) => path.join(folder(os), "cli.txt"))
    .find((f) => fs.existsSync(f) && fs.statSync(f).size > 0);
  if (transcript) {
    const lines = fs
      .readFileSync(transcript, "utf8")
      .replace(/\r/g, "")
      .trimEnd()
      .split("\n")
      .map((line) =>
        line.startsWith("$ ")
          ? `<div class="cmd"><span class="prompt">$</span> ${escape(line.slice(2))}</div>`
          : `<div class="out">${escape(line)}</div>`,
      )
      .join("");
    const font = fs.existsSync(FONT)
      ? `@font-face{font-family:"JetBrains Mono";src:url(data:font/woff2;base64,${fs.readFileSync(FONT).toString("base64")}) format("woff2");font-weight:100 800}`
      : "";
    const context = await browser.newContext({ deviceScaleFactor: 2 });
    const page = await context.newPage();
    const width = 760;
    const body = `<style>${font}
      .term{background:#161618;color:#f2f2f3;font:14px/1.7 "JetBrains Mono",ui-monospace,monospace;height:100%;box-sizing:border-box}
      .bar{height:34px;display:flex;align-items:center;gap:8px;padding:0 14px;background:#232326;border-bottom:1px solid rgb(63 63 69 / .6)}
      .bar i{width:11px;height:11px;border-radius:50%;background:#3f3f45}
      .bar span{margin-left:8px;color:#9c9ca4;font-size:12px}
      .body{padding:16px 20px 20px}
      .cmd{color:#f2f2f3}.cmd+.cmd,.out+.cmd{margin-top:10px}
      .prompt{color:#e5484d;font-weight:700}
      .out{color:#b1b1b9;white-space:pre-wrap}
    </style><div class="term"><div class="bar"><i></i><i></i><i></i><span>Terminal</span></div><div class="body">${lines}</div></div>`;
    // Measure the content height first, then frame it.
    await page.setViewportSize({ width, height: 200 });
    await page.setContent(`<body style="margin:0;width:${width}px">${body}</body>`);
    const height = Math.ceil(
      await page.evaluate(
        () =>
          document.querySelector(".bar").offsetHeight +
          document.querySelector(".body").offsetHeight,
      ),
    );
    const g = stageOf({ width, height }, { pad: 48, radius: 10 });
    await page.setViewportSize({ width: g.stageW, height: g.stageH });
    await page.setContent(stageHtml(g, "dark", body));
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(OUT, "terminal.png") });
    await context.close();
    console.log(`  terminal.png (from ${path.relative(dir, transcript)})`);
  }
} finally {
  await browser.close();
}
