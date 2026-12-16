#!/usr/bin/env node
/**
 * Accessibility audit of the frontend (mocked backend, `?showcase` demo data): runs axe-core
 * (WCAG 2.2 A/AA + best practices) on every view in both themes, and checks that every control
 * reached with Tab shows a visible focus indicator (axe can't see focus).
 *
 *   pnpm a11y              # writes docs/a11y/axe.json and prints a summary
 *   pnpm a11y --dark-only  # one theme
 */
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = path.join(ROOT, "docs/a11y");
const PORT = 1432;
const BASE = `http://localhost:${PORT}`;
const VIEWPORT = { width: 1120, height: 720 };
const THEMES = process.argv.includes("--dark-only") ? ["dark"] : ["dark", "light"];
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const SECTIONS = [
  "general",
  "profile",
  "timer",
  "sounds",
  "ambient",
  "categories",
  "calendars",
  "site-blocker",
  "app-blocker",
  "slack",
  "todo",
  "automations",
  "shortcuts",
  "menubar",
  "window",
  "appearance",
  "language",
  "window-tracker",
  "data",
  "developer",
  "about",
];

async function startVite() {
  const vite = spawn(
    "pnpm",
    ["--filter", "@momentum/desktop", "exec", "vite", "--port", String(PORT), "--strictPort"],
    { cwd: ROOT, shell: process.platform === "win32", stdio: "ignore" },
  );
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(BASE)).ok) return vite;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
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

async function openApp(browser, { theme, query = "showcase", viewport = VIEWPORT }) {
  const context = await browser.newContext({
    viewport,
    colorScheme: theme,
    locale: "en-US",
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await page.clock.install({ time: new Date(2026, 10, 26, 15, 10, 0) });
  await page.goto(`${BASE}/?${query}`);
  await page.clock.resume();
  await page.waitForFunction(() => "momentum" in window || !location.search.includes("showcase"));
  if (theme === "light") {
    const light = page.getByRole("radio", { name: "Light" });
    if (await light.count()) await light.first().click();
    else
      await page.evaluate(async () => {
        const m = window.momentum;
        if (m) await m.setPreferences({ ...(await m.preferences()), theme: "light" });
        document.documentElement.dataset.theme = "light";
      });
  }
  await page.waitForTimeout(400);
  return { context, page };
}

const run = (page, url) => page.evaluate((u) => window.momentum.runUrl(u), url);
const act = (page, a) => page.evaluate((x) => window.momentum.performAction(x), a);

async function startSession(page) {
  await run(page, "momentum://start?intent=Write%20the%20launch%20post&duration=45");
  await page.waitForTimeout(200);
  await page.evaluate(() =>
    window.momentum.command({ type: "skipBreathing" }).catch(() => undefined),
  );
  await page.waitForTimeout(600);
}

/**
 * Tabs through the view (up to `limit` stops) and reports the controls whose focused look is
 * identical to their unfocused look (no outline, ring, border or background change).
 */
async function focusCheck(page, limit = 80) {
  await page.evaluate(() => {
    // Start sequential navigation at the top of the document.
    const start = document.createElement("span");
    start.tabIndex = -1;
    document.body.prepend(start);
    start.focus();
    start.remove();
    const look = (el) => {
      const s = getComputedStyle(el);
      return [
        s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0 ? s.outlineColor : "",
        s.boxShadow,
        s.borderColor,
        s.backgroundColor,
        s.color,
        s.textDecorationLine,
      ].join("|");
    };
    window.__look = look;
    window.__rest = new Map();
    for (const el of document.querySelectorAll("*")) window.__rest.set(el, look(el));
  });
  const missing = [];
  const seen = new Set();
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const name =
        el.getAttribute("aria-label") ||
        el.getAttribute("title") ||
        el.textContent?.trim().slice(0, 40) ||
        el.getAttribute("placeholder") ||
        el.tagName.toLowerCase();
      const id = `${el.tagName}:${name}:${Math.round(el.getBoundingClientRect().top)}`;
      // The control or its focus-within ancestors (up to 2 levels) must change.
      let changed = false;
      for (let n = el, d = 0; n && d < 3; n = n.parentElement, d++)
        if (window.__look(n) !== window.__rest.get(n)) changed = true;
      return { id, name, role: el.getAttribute("role") || el.tagName.toLowerCase(), changed };
    });
    if (!info || seen.has(info.id)) break;
    seen.add(info.id);
    if (!info.changed) missing.push(`${info.role} “${info.name}”`);
  }
  return { stops: seen.size, missing };
}

const views = [
  {
    name: "Timer · idle",
    open: async (page) => page.getByRole("textbox", { name: "Intention" }).waitFor(),
    focus: true,
  },
  {
    name: "Timer · intention suggestions",
    open: async (page) => {
      const f = page.getByRole("textbox", { name: "Intention" });
      await f.click();
      await f.pressSequentially("Re", { delay: 30 });
      await page.getByRole("listbox").waitFor();
    },
  },
  {
    name: "Timer · running",
    open: async (page) => {
      await page.getByRole("textbox", { name: "Intention" }).waitFor();
      await startSession(page);
    },
    focus: true,
  },
  {
    name: "Timer · overtime",
    open: async (page) => {
      await page.getByRole("textbox", { name: "Intention" }).waitFor();
      await run(page, "momentum://start?intent=Overtime&duration=1");
      await page.waitForTimeout(200);
      await page.evaluate(() => window.momentum.command({ type: "skipBreathing" }).catch(() => 0));
      const now = await page.evaluate(() => Date.now());
      await page.clock.setSystemTime(now + 70_000);
      await page.waitForTimeout(800);
    },
  },
  {
    name: "Reflection",
    open: async (page) => {
      await page.getByRole("textbox", { name: "Intention" }).waitFor();
      await startSession(page);
      await act(page, { type: "finish" });
      await page.getByText("What did you learn during this session?").waitFor({ timeout: 5000 });
    },
    focus: true,
  },
  {
    name: "Calendar · session sheet",
    open: async (page) => {
      await page.getByRole("textbox", { name: "Intention" }).waitFor();
      const block = page.getByRole("group", { name: "Timeline" }).getByRole("button").first();
      await block.click();
      await page.getByRole("dialog").first().waitFor();
    },
    focus: true,
  },
  ...["month", "week", "day"].map((g) => ({
    name: `Journal · ${g}`,
    open: async (page) => {
      await run(page, "momentum://analytics");
      await page.getByRole("region", { name: "Journal" }).waitFor();
      if (g !== "month") await page.getByRole("tab", { name: g, exact: false }).first().click();
      await page.waitForTimeout(500);
    },
    focus: g === "month",
  })),
  ...SECTIONS.map((s) => ({
    name: `Settings · ${s}`,
    open: async (page) => {
      await run(page, `momentum://settings/${s}`);
      await page.getByRole("region", { name: "Settings" }).waitFor();
      await page.waitForTimeout(300);
    },
    focus: true,
  })),
  {
    name: "Onboarding",
    query: "onboarding",
    open: async (page) => page.getByRole("region", { name: "Welcome" }).waitFor(),
    focus: true,
  },
  {
    name: "Mini player",
    query: "mini&showcase",
    viewport: { width: 272, height: 64 },
    open: async (page) => {
      await startSession(page);
    },
    focus: true,
  },
];

fs.mkdirSync(OUT, { recursive: true });
const vite = await startVite();
const browser = await chromium.launch();
const results = [];
try {
  for (const theme of THEMES) {
    for (const view of views) {
      const { context, page } = await openApp(browser, {
        theme,
        query: view.query,
        viewport: view.viewport,
      });
      try {
        await view.open(page);
        await page.waitForTimeout(250);
        const axe = await new AxeBuilder({ page }).withTags(TAGS).analyze();
        const focus = view.focus && theme === "dark" ? await focusCheck(page) : null;
        results.push({
          view: view.name,
          theme,
          violations: axe.violations.map((v) => ({
            id: v.id,
            impact: v.impact,
            help: v.help,
            tags: v.tags.filter((t) => t.startsWith("wcag")),
            nodes: v.nodes.map((n) => ({
              target: n.target.join(" "),
              html: n.html.slice(0, 160),
              summary: n.failureSummary?.split("\n").slice(1, 3).join(" ").trim(),
            })),
          })),
          incomplete: axe.incomplete.map((v) => ({ id: v.id, count: v.nodes.length })),
          focus,
        });
        const n = axe.violations.reduce((s, v) => s + v.nodes.length, 0);
        console.log(
          `${theme.padEnd(5)} ${view.name.padEnd(32)} ${String(axe.violations.length).padStart(2)} rules, ${String(n).padStart(3)} nodes${
            focus ? `, focus: ${focus.missing.length}/${focus.stops} without indicator` : ""
          }`,
        );
      } catch (e) {
        console.log(`${theme.padEnd(5)} ${view.name.padEnd(32)} ERROR ${String(e).split("\n")[0]}`);
        results.push({ view: view.name, theme, error: String(e) });
      }
      await context.close();
    }
  }
} finally {
  await browser.close();
  stopVite(vite);
}
fs.writeFileSync(path.join(OUT, "axe.json"), JSON.stringify(results, null, 2));
console.log(`\n→ ${path.relative(ROOT, path.join(OUT, "axe.json"))}`);
