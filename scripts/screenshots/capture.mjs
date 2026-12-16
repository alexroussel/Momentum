#!/usr/bin/env node
/**
 * README captures (DESIGN §11): drives the mocked frontend (`?showcase`: three months of demo
 * sessions, no Tauri) with Playwright and writes 2x PNGs, GIFs and MP4/WebM versions to
 * docs/assets/. Every capture is framed the same way: the window with rounded corners and a drop
 * shadow on a soft gradient. Needs ffmpeg on the PATH for the animations.
 *
 *   pnpm screenshots            # everything
 *   pnpm screenshots --no-video # stills only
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
/** The mini player's pill inside its 272 × 64 window (MiniPlayer.tsx: w-[260px] h-14, p-1). */
const MINI_PILL = { x: 6, y: 4, width: 260, height: 56 };
const withVideo = !process.argv.includes("--no-video");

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
  { query, theme = "dark", viewport = VIEWPORT, video, zoom = 1 } = {},
) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    colorScheme: theme,
    locale: "en-US",
    reducedMotion: video ? "no-preference" : "reduce",
    ...(video ? { recordVideo: { dir: video, size: viewport } } : {}),
  });
  const page = await context.newPage();
  if (zoom !== 1)
    await page.addInitScript((z) => {
      document.addEventListener("DOMContentLoaded", () => {
        document.documentElement.style.zoom = String(z);
      });
    }, zoom);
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
 * Records `script(page, mark)` in a fresh app window and writes `<name>.gif/.mp4/.webm`, framed
 * like the stills. `mark()` sets where the clip starts (everything before is setup).
 * `zoom` renders a small window (the mini player) at 2x so the recording stays sharp.
 */
async function clip(
  browser,
  name,
  script,
  { gifWidth = 900, zoom = 1, theme = "dark", query, viewport = VIEWPORT, crop, ...geometry } = {},
) {
  const dir = fs.mkdtempSync(path.join(OUT, ".video-"));
  const size = { width: viewport.width * zoom, height: viewport.height * zoom };
  const t0 = Date.now();
  const { context, page } = await openApp(browser, {
    video: dir,
    theme,
    query,
    viewport: size,
    zoom,
  });
  let start = 0;
  const mark = () => (start = (Date.now() - t0) / 1000);
  await script(page, mark);
  const duration = (Date.now() - t0) / 1000 - start;
  const video = page.video();
  await context.close();
  const raw = await video.path();

  // The stage around the video (1x, the recording's scale) and the window's rounded mask.
  const z = (r) =>
    r && { x: r.x * zoom, y: r.y * zoom, width: r.width * zoom, height: r.height * zoom };
  const box = z(crop) ?? { x: 0, y: 0, ...size };
  const g = stageOf(box, {
    pad: (geometry.pad ?? 56) * zoom,
    radius: (geometry.radius ?? 12) * zoom,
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
    "-ss",
    start.toFixed(2),
    "-t",
    duration.toFixed(2),
    "-i",
    raw,
    "-loop",
    "1",
    "-i",
    bg,
    "-loop",
    "1",
    "-i",
    mask,
    "-filter_complex",
    `[0:v]fps=25,crop=${box.width}:${box.height}:${box.x}:${box.y},format=rgba[v];[2:v]format=gray[m];[v][m]alphamerge[w];[1:v][w]overlay=${g.pad}:${g.pad}:shortest=1,format=yuv420p[out]`,
    "-map",
    "[out]",
    "-t",
    duration.toFixed(2),
    "-c:v",
    "libx264",
    "-crf",
    "12",
    "-preset",
    "slow",
    master,
  ]);

  const palette = path.join(dir, "palette.png");
  const filters = `fps=15,scale=${gifWidth}:-1:flags=lanczos`;
  ff(["-i", master, "-vf", `${filters},palettegen=stats_mode=diff`, palette]);
  ff([
    "-i",
    master,
    "-i",
    palette,
    "-lavfi",
    `${filters}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
    path.join(OUT, `${name}.gif`),
  ]);
  const even = `scale=${Math.min(g.stageW, 1232)}:-2:flags=lanczos`;
  ff([
    "-i",
    master,
    "-vf",
    even,
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    "-crf",
    "24",
    path.join(OUT, `${name}.mp4`),
  ]);
  ff([
    "-i",
    master,
    "-vf",
    even,
    "-c:v",
    "libvpx-vp9",
    "-b:v",
    "0",
    "-crf",
    "38",
    "-row-mt",
    "1",
    "-deadline",
    "good",
    "-cpu-used",
    "4",
    "-an",
    path.join(OUT, `${name}.webm`),
  ]);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(
    `  ${name}.gif (${mb(`${name}.gif`)} MB), .mp4 (${mb(`${name}.mp4`)} MB), .webm (${mb(`${name}.webm`)} MB)`,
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
    { gifWidth: 800 },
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
    { gifWidth: 800 },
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
      zoom: 2,
      crop: MINI_PILL,
      pad: 32,
      radius: 14,
      gifWidth: 500,
    },
  );

// ---------------------------------------------------------------------------------------------

const vite = await startVite();
const browser = await chromium.launch();
try {
  console.log(`captures → ${path.relative(ROOT, OUT)}`);
  await stills(browser);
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
