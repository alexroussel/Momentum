#!/usr/bin/env node
/**
 * README captures (DESIGN §11): drives the mocked frontend (`?showcase`: three months of demo
 * sessions, no Tauri) with Playwright and writes 2x PNGs, a hero GIF and MP4/WebM versions to
 * docs/assets/. Needs ffmpeg on the PATH for the animations.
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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = path.join(ROOT, "docs/assets");
const PORT = 1431;
const BASE = `http://localhost:${PORT}`;
const VIEWPORT = { width: 1120, height: 720 };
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
  { query = "showcase", theme = "dark", viewport = VIEWPORT, video } = {},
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
  await page.clock.install({ time: frozenNow() });
  await page.goto(`${BASE}/?${query}`);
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

const shot = async (page, name, options = {}) => {
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), ...options });
  console.log(`  ${name}.png`);
};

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
    await shot(page, `main-${theme}`);

    await startSession(page);
    await jump(page, 1044);
    await shot(page, `session-${theme}`);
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
    await shot(page, "mini");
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

/** Hero animation: name the intention, turn the dial, start. */
async function hero(browser) {
  const dir = fs.mkdtempSync(path.join(OUT, ".video-"));
  const { context, page } = await openApp(browser, { video: dir });
  const field = page.getByRole("textbox", { name: "Intention" });
  await field.waitFor();
  await blur(page);
  await page.waitForTimeout(900);
  await field.click();
  await field.pressSequentially("Write the launch post", { delay: 70 });
  await page.waitForTimeout(500);
  await page.keyboard.press("Escape");
  const dial = page.getByRole("slider").first();
  await dial.focus();
  // 25 → 45 minutes, one detent at a time.
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press("ArrowUp");
    await page.waitForTimeout(70);
  }
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: "Start session" }).click();
  await page.waitForTimeout(2200);
  await page.keyboard.press("Space"); // skip the breathing intro
  await page.waitForTimeout(3000);
  const video = page.video();
  await context.close();
  const raw = await video.path();

  const ff = (args) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...args]);
  const gif = path.join(OUT, "hero.gif");
  const palette = path.join(dir, "palette.png");
  const filters = "fps=15,scale=900:-1:flags=lanczos";
  ff(["-i", raw, "-vf", `${filters},palettegen=stats_mode=diff`, palette]);
  ff([
    "-i",
    raw,
    "-i",
    palette,
    "-lavfi",
    `${filters}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4`,
    gif,
  ]);
  ff([
    "-i",
    raw,
    "-vf",
    "scale=1120:-2",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    "-crf",
    "24",
    path.join(OUT, "hero.mp4"),
  ]);
  fs.copyFileSync(raw, path.join(OUT, "hero.webm"));
  fs.rmSync(dir, { recursive: true, force: true });
  const mb = (f) => (fs.statSync(path.join(OUT, f)).size / 1e6).toFixed(2);
  console.log(
    `  hero.gif (${mb("hero.gif")} MB), hero.mp4 (${mb("hero.mp4")} MB), hero.webm (${mb("hero.webm")} MB)`,
  );
}

// ---------------------------------------------------------------------------------------------

const vite = await startVite();
const browser = await chromium.launch();
try {
  console.log(`captures → ${path.relative(ROOT, OUT)}`);
  await stills(browser);
  if (withVideo) await hero(browser);
} finally {
  await browser.close();
  stopVite(vite);
}
