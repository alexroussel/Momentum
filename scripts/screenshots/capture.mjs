#!/usr/bin/env node
/**
 * README captures (DESIGN §11): drives the mocked frontend (`?showcase`: three months of demo
 * sessions, no Tauri) with Playwright and writes 2x PNGs, animated WebPs and MP4/WebM versions to
 * docs/assets/. Every capture is framed the same way: the window with rounded corners and a drop
 * shadow on a soft gradient. Needs ffmpeg on the PATH for the animations.
 *
 *   pnpm screenshots            # everything
 *   pnpm screenshots --no-video # stills only
 *   pnpm screenshots --only-video # animations only
 *
 * The clock starts on Thursday 26 November 2026 at 15:10 (Playwright's clock), so captures are
 * reproducible.
 */
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { stageHtml, stageOf } from "./frame.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = path.join(ROOT, "docs/assets");
const PORT = 1431;
const BASE = `http://localhost:${PORT}`;
const VIEWPORT = { width: 1120, height: 720 };
/** Device pixels per CSS pixel of every capture. */
const SCALE = 2;
/** The mini player's pill inside its 272 × 64 window (MiniPlayer.tsx: w-[260px] h-14, p-1). */
const MINI_PILL = { x: 6, y: 4, width: 260, height: 56 };
const withVideo = !process.argv.includes("--no-video");
const withStills = !process.argv.includes("--only-video");

fs.mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------------------------------------

async function startVite() {
  const vite = spawn(
    "pnpm",
    ["--filter", "@momentum/desktop", "exec", "vite", "--port", String(PORT), "--strictPort"],
    { cwd: ROOT, shell: process.platform === "win32", stdio: "ignore" },
  );
  let exited = null;
  vite.on("exit", (code) => (exited = code));
  for (let i = 0; i < 120; i++) {
    if (exited !== null) throw new Error(`vite exited with ${exited}`);
    try {
      if ((await fetch(BASE)).ok) return vite;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  stopVite(vite);
  throw new Error("vite did not start in 60 s");
}

function stopVite(vite) {
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/pid", String(vite.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      /* already gone */
    }
  } else vite.kill("SIGTERM");
}

/** A fixed Thursday afternoon, so captures only change when the UI does. */
function frozenNow() {
  return new Date(2026, 10, 26, 15, 10, 0);
}

async function openApp(
  browser,
  { query, theme = "dark", viewport = VIEWPORT, video = false } = {},
) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: SCALE,
    colorScheme: theme,
    locale: "en-US",
    reducedMotion: video ? "no-preference" : "reduce",
  });
  const page = await context.newPage();
  await page.clock.install({ time: frozenNow() });
  await page.goto(`${BASE}/?${query ?? "showcase"}`);
  // Time flows normally from the frozen start (animations need it); `jump` skips ahead.
  await page.clock.resume();
  await page.waitForFunction(() => "momentum" in window || !location.search.includes("showcase"));
  if (theme === "light") {
    const light = page.getByRole("radio", { name: "Light" });
    if (await light.count()) await light.first().click();
    else
      await page.evaluate(async () => {
        const m = window.momentum;
        await m.setPreferences({ ...(await m.preferences()), theme: "light" });
        document.documentElement.dataset.theme = "light";
      });
  }
  await page.waitForTimeout(300);
  return { context, page };
}

// --- Framing ---------------------------------------------------------------------------------

let composer;
async function composerPage(browser, scale) {
  composer ??= {};
  if (!composer[scale]) {
    const context = await browser.newContext({ deviceScaleFactor: scale });
    composer[scale] = await context.newPage();
  }
  return composer[scale];
}

/** Puts a 2x screenshot of a window into the stage and writes `<name>.png`. */
async function framed(browser, buffer, name, size, { theme = "dark", ...geometry } = {}) {
  const g = stageOf(size, geometry);
  const page = await composerPage(browser, 2);
  await page.setViewportSize({ width: g.stageW, height: g.stageH });
  const src = `data:image/png;base64,${buffer.toString("base64")}`;
  await page.setContent(
    stageHtml(g, theme, `<img src="${src}" style="display:block;width:100%;height:100%">`),
  );
  await page.locator("img").evaluate((img) => img.decode());
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  console.log(`  ${name}.png`);
}

/** `crop` keeps part of the window (CSS pixels), e.g. the mini player's pill without its margin. */
const shot = async (page, name, { crop, ...options } = {}) => {
  await page.waitForTimeout(250);
  const buffer = await page.screenshot(crop ? { clip: crop } : {});
  const size = crop ? { width: crop.width, height: crop.height } : page.viewportSize();
  await framed(page.context().browser(), buffer, name, size, options);
};

// --- Animations --------------------------------------------------------------------------------

const ff = (args) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...args]);
const mb = (f) => (fs.statSync(path.join(OUT, f)).size / 1e6).toFixed(2);

/**
 * Records `script(page, mark)` in a fresh app window and writes `<name>.webp` (animated, for the
 * README) and `<name>.mp4/.webm` (for the download page), framed like the stills. `mark()` sets
 * where the clip starts (everything before is setup).
 *
 * Frames are 2x PNG screenshots taken back to back, not Playwright's video recorder, which records
 * at 1x in a lossy VP8 stream and blurred every animation.
 */
async function clip(
  browser,
  name,
  script,
  { width = 1600, theme = "dark", query, viewport = VIEWPORT, crop, ...geometry } = {},
) {
  const dir = fs.mkdtempSync(path.join(OUT, ".video-"));
  const { context, page } = await openApp(browser, { theme, query, viewport, video: true });
  // Screenshots in a loop: the screencast and CDP's captureScreenshot both deliver 1x frames
  // whatever the device scale. Each frame is stamped at the middle of its capture.
  const frames = [];
  let recording = true;
  const recorder = (async () => {
    while (recording) {
      const t0 = Date.now() / 1000;
      const data = await page
        .screenshot({
          type: "jpeg",
          quality: 95,
          animations: "allow",
          caret: "initial",
          scale: "device",
        })
        .catch(() => null);
      if (data) frames.push({ t: (t0 + Date.now() / 1000) / 2, data: data.toString("base64") });
    }
  })();
  let start = 0;
  const mark = () => (start = Date.now() / 1000);
  await script(page, mark);
  const end = Date.now() / 1000;
  recording = false;
  await recorder;
  await context.close();

  // Frames arrive only when the page repaints: each one lasts until the next.
  const kept = frames.filter((f, i) => (frames[i + 1]?.t ?? end) > start && f.t < end);
  if (kept.length === 0) throw new Error(`${name}: no frames`);
  const lines = [];
  kept.forEach((f, i) => {
    const file = path.join(dir, `f${String(i).padStart(5, "0")}.jpg`);
    fs.writeFileSync(file, Buffer.from(f.data, "base64"));
    const from = Math.max(f.t, start);
    const to = Math.min(kept[i + 1]?.t ?? end, end);
    lines.push(
      `file '${file.replaceAll("\\", "/")}'`,
      `duration ${Math.max(to - from, 0.001).toFixed(4)}`,
    );
  });
  // The concat demuxer ignores the last duration unless the last file is listed again.
  lines.push(lines[lines.length - 2]);
  const list = path.join(dir, "frames.txt");
  fs.writeFileSync(list, lines.join("\n"));
  const scale = SCALE;
  const fw = viewport.width * SCALE;

  // The stage around the window and the window's rounded mask, in device pixels.
  const z = (r) =>
    r && {
      x: Math.round(r.x * scale),
      y: Math.round(r.y * scale),
      width: Math.round(r.width * scale),
      height: Math.round(r.height * scale),
    };
  const box = z(crop) ?? { x: 0, y: 0, width: fw, height: viewport.height * SCALE };
  const g = stageOf(box, {
    pad: Math.round((geometry.pad ?? 56) * scale),
    radius: Math.round((geometry.radius ?? 12) * scale),
  });
  const page1 = await composerPage(browser, 1);
  await page1.setViewportSize({ width: g.stageW, height: g.stageH });
  await page1.setContent(stageHtml(g, theme));
  const bg = path.join(dir, "bg.png");
  await page1.screenshot({ path: bg });
  await page1.setViewportSize({ width: g.width, height: g.height });
  await page1.setContent(
    `<body style="margin:0;background:#000"><div style="width:${g.width}px;height:${g.height}px;border-radius:${g.radius}px;background:#fff"></div></body>`,
  );
  const mask = path.join(dir, "mask.png");
  await page1.screenshot({ path: mask });

  const master = path.join(dir, "framed.mp4");
  ff([
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    list,
    "-loop",
    "1",
    "-i",
    bg,
    "-loop",
    "1",
    "-i",
    mask,
    "-filter_complex",
    `[0:v]fps=30,crop=${box.width}:${box.height}:${box.x}:${box.y},format=rgba[v];[2:v]format=gray[m];[v][m]alphamerge[w];[1:v][w]overlay=${g.pad}:${g.pad}:shortest=1,format=yuv444p[out]`,
    "-map",
    "[out]",
    // The stage and mask inputs loop forever: stop at the end of the clip.
    "-t",
    (end - start).toFixed(3),
    "-c:v",
    "libx264",
    "-crf",
    "8",
    "-preset",
    "slow",
    master,
  ]);

  const w = Math.min(g.stageW, width);
  const scaled = `scale=${w - (w % 2)}:-2:flags=lanczos`;
  // README: animated WebP in full color (GIF's 256 colors banded the gradients and dithered text).
  ff([
    "-i",
    master,
    "-vf",
    `fps=24,${scaled}`,
    "-c:v",
    "libwebp_anim",
    "-lossless",
    "0",
    "-quality",
    "88",
    "-compression_level",
    "6",
    "-loop",
    "0",
    path.join(OUT, `${name}.webp`),
  ]);
  ff([
    "-i",
    master,
    "-vf",
    scaled,
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    "-crf",
    "18",
    "-preset",
    "slow",
    path.join(OUT, `${name}.mp4`),
  ]);
  ff([
    "-i",
    master,
    "-vf",
    scaled,
    "-c:v",
    "libvpx-vp9",
    "-b:v",
    "0",
    "-crf",
    "30",
    "-row-mt",
    "1",
    "-deadline",
    "good",
    "-cpu-used",
    "2",
    "-an",
    path.join(OUT, `${name}.webm`),
  ]);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(
    `  ${name}.webp (${mb(`${name}.webp`)} MB), .mp4 (${mb(`${name}.mp4`)} MB), .webm (${mb(`${name}.webm`)} MB), ${kept.length} frames`,
  );
}

/** Moves the wall clock forward (timers and animations keep their own pace). */
async function jump(page, seconds) {
  const now = await page.evaluate(() => Date.now());
  await page.clock.setSystemTime(now + seconds * 1000);
  await page.waitForTimeout(600);
}

const blur = (page) =>
  page.evaluate(() => {
    document.activeElement?.blur();
  });

const run = (page, url) => page.evaluate((u) => window.momentum.runUrl(u), url);
const act = (page, action) => page.evaluate((a) => window.momentum.performAction(a), action);

async function startSession(page, intent = "Write the launch post", minutes = 45) {
  await run(
    page,
    `momentum://start?intent=${encodeURIComponent(intent)}&duration=${minutes}&categoryName=Writing`,
  );
  // Skip the breathing intro if it is enabled.
  await page.waitForTimeout(200);
  await page.evaluate(() =>
    window.momentum.command({ type: "skipBreathing" }).catch(() => undefined),
  );
  await page.waitForTimeout(800);
  await blur(page);
}

// ---------------------------------------------------------------------------------------------

async function stills(browser) {
  for (const theme of ["dark", "light"]) {
    const { context, page } = await openApp(browser, { theme });
    await page.getByRole("textbox", { name: "Intention" }).waitFor();
    await blur(page);
    await shot(page, `main-${theme}`, { theme });

    await startSession(page);
    await jump(page, 1044);
    await shot(page, `session-${theme}`, { theme });
    await context.close();
  }

  {
    const { context, page } = await openApp(browser);
    const field = page.getByRole("textbox", { name: "Intention" });
    await field.click();
    await field.pressSequentially("Re", { delay: 40 });
    await page.getByRole("listbox").waitFor();
    await shot(page, "suggestions");
    await field.fill("");

    await startSession(page, "Refactor the sync engine", 25);
    await jump(page, 1720);
    await shot(page, "overtime");

    await act(page, { type: "finish" });
    await page.waitForTimeout(400);
    await page.getByText("What did you learn during this session?").waitFor({ timeout: 5000 });
    await shot(page, "reflection");
    await page.keyboard.press("Escape");

    await run(page, "momentum://analytics");
    await page.getByRole("region", { name: "Journal" }).waitFor();
    await page.waitForTimeout(600);
    await shot(page, "analytics");

    await run(page, "momentum://settings/automations");
    await page.getByRole("region", { name: "Settings" }).waitFor();
    await shot(page, "automation");
    await context.close();
  }

  {
    const { context, page } = await openApp(browser, { query: "onboarding" });
    await page.getByRole("region", { name: "Welcome" }).waitFor();
    await page.keyboard.type("Alex");
    await page.getByRole("button", { name: /Continue/ }).click();
    await page.waitForTimeout(400);
    await shot(page, "onboarding");
    await context.close();
  }

  {
    // The mini player window is 272 × 64; leave room for its shadow.
    const { context, page } = await openApp(browser, {
      query: "mini&showcase",
      viewport: { width: 272, height: 64 },
    });
    await startSession(page, "Reading", 25);
    await jump(page, 552);
    await shot(page, "mini", { crop: MINI_PILL, pad: 32, radius: 14 });
    await context.close();
  }

  await blockedPage(browser);
}

/** The extension's blocked page with a stubbed `chrome` API (built by `pnpm --filter @momentum/extension build`). */
async function blockedPage(browser) {
  const dist = path.join(ROOT, "extension/dist/chromium");
  if (!fs.existsSync(path.join(dist, "blocked.html"))) {
    console.warn("  (skipped blocked.png: build the extension first)");
    return;
  }
  const messages = JSON.parse(
    fs.readFileSync(path.join(dist, "_locales/en/messages.json"), "utf8"),
  );
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 2,
    colorScheme: "dark",
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await page.addInitScript(
    ({ messages, base }) => {
      const now = Date.now();
      const sub = (msg, subs) =>
        [subs ?? []].flat().reduce((m, s, i) => m.replace(`$${i + 1}`, s), msg);
      window.chrome = {
        i18n: {
          getMessage: (key, subs) => {
            const m = messages[key];
            if (!m) return "";
            let text = m.message;
            for (const [name, p] of Object.entries(m.placeholders ?? {}))
              text = text.replaceAll(`$${name.toUpperCase()}$`, p.content);
            return sub(text, subs);
          },
        },
        runtime: {
          getURL: (p) => `${base}/${p}`,
          sendMessage: async () => ({
            connection: "connected",
            paired: true,
            stored: {
              receivedAt: now,
              policy: {
                kind: "focus",
                intent: "Write the launch post",
                categoryColor: "#14B8A6",
                plannedMs: 45 * 60_000,
                remainingMs: 27 * 60_000 + 36_000,
                paused: false,
                emergencyAvailable: true,
                emergencyMinutes: 5,
              },
            },
          }),
        },
      };
    },
    { messages, base: pathToFileUrl(dist) },
  );
  await page.goto(
    `${pathToFileUrl(dist)}/blocked.html?u=${encodeURIComponent("https://news.example.com/")}`,
  );
  await shot(page, "blocked");
  await context.close();
}

function pathToFileUrl(p) {
  return `file:///${p.replaceAll("\\", "/").replace(/^\//, "")}`;
}

// ---------------------------------------------------------------------------------------------

/** Hero: name the intention, turn the dial, start. */
const hero = (browser) =>
  clip(browser, "hero", async (page, mark) => {
    const field = page.getByRole("textbox", { name: "Intention" });
    await field.waitFor();
    await blur(page);
    mark();
    await page.waitForTimeout(700);
    await field.click();
    await field.pressSequentially("Write the launch post", { delay: 70 });
    await page.waitForTimeout(500);
    await page.keyboard.press("Escape");
    const dial = page.getByRole("slider").first();
    await dial.focus();
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press("ArrowUp"); // 25 → 45 minutes, one detent at a time
      await page.waitForTimeout(70);
    }
    await page.waitForTimeout(600);
    await page.getByRole("button", { name: "Start session" }).click();
    await page.waitForTimeout(2200);
    await page.keyboard.press("Space"); // skip the breathing intro
    await page.waitForTimeout(3000);
  });

/** The dial: up to a 45-minute focus, then down through zero into a 10-minute break. */
const dial = (browser) =>
  clip(
    browser,
    "dial",
    async (page, mark) => {
      await page.getByRole("textbox", { name: "Intention" }).waitFor();
      const slider = page.getByRole("slider").first();
      await slider.focus();
      mark();
      await page.waitForTimeout(600);
      for (let i = 0; i < 20; i++) {
        await page.keyboard.press("ArrowUp");
        await page.waitForTimeout(55);
      }
      await page.waitForTimeout(900);
      for (let i = 0; i < 54; i++) {
        await page.keyboard.press("ArrowDown");
        await page.waitForTimeout(45);
      }
      await page.waitForTimeout(1500);
    },
    { width: 1400 },
  );

/** Overtime: the planned time runs out and the window takes the category color. */
const overtime = (browser) =>
  clip(
    browser,
    "overtime",
    async (page, mark) => {
      await page.getByRole("textbox", { name: "Intention" }).waitFor();
      await startSession(page, "Refactor the sync engine", 25);
      await jump(page, 25 * 60 - 4);
      mark();
      await page.waitForTimeout(7000);
    },
    { width: 1400 },
  );

/** The mini player counting down, paused and resumed. */
const mini = (browser) =>
  clip(
    browser,
    "mini",
    async (page, mark) => {
      await startSession(page, "Reading", 25);
      await jump(page, 552);
      mark();
      await page.waitForTimeout(2500);
      await act(page, { type: "pause" });
      await page.waitForTimeout(1800);
      await act(page, { type: "resume" });
      await page.waitForTimeout(2200);
    },
    {
      query: "mini&showcase",
      viewport: { width: 272, height: 64 },
      crop: MINI_PILL,
      pad: 32,
      radius: 14,
    },
  );

// ---------------------------------------------------------------------------------------------

const vite = await startVite();
const browser = await chromium.launch();
try {
  console.log(`captures → ${path.relative(ROOT, OUT)}`);
  if (withStills) await stills(browser);
  if (withVideo) {
    await hero(browser);
    await dial(browser);
    await overtime(browser);
    await mini(browser);
  }
} finally {
  await browser.close();
  stopVite(vite);
}
