/** The page shown in place of a blocked site: the intention, a live dial and the way back. */
import { formatClock, originalUrl, remainingNow } from "./policy";
import type { PageState } from "./protocol";

const t = (key: string, subs?: string | string[]) => chrome.i18n.getMessage(key, subs) || key;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const RADIUS = 52;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

const original = originalUrl(chrome.runtime.getURL("blocked.html"), location.href);
let state: PageState | null = null;

// Static text and the dial's 60 tick marks.
$("restore").textContent = t("blockedRestore");
if (original) $("site").textContent = new URL(original).hostname.replace(/^www\./, "");
const ticks = $("ticks");
for (let i = 0; i < 60; i++) {
  const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
  const a = (i / 60) * 2 * Math.PI;
  const inner = i % 5 === 0 ? 40 : 43;
  line.setAttribute("x1", String(60 + inner * Math.sin(a)));
  line.setAttribute("y1", String(60 - inner * Math.cos(a)));
  line.setAttribute("x2", String(60 + 45 * Math.sin(a)));
  line.setAttribute("y2", String(60 - 45 * Math.cos(a)));
  ticks.appendChild(line);
}
const progress = $<HTMLElement>("progress") as unknown as SVGCircleElement;
progress.style.strokeDasharray = String(CIRCUMFERENCE);

function render() {
  const stored = state?.stored;
  const policy = stored?.policy;
  const isBreak = policy?.kind === "break" || policy?.kind === "long_break";
  $("label").textContent = t(isBreak ? "blockedOnBreak" : "blockedFocusedOn");
  $("intent").textContent = isBreak
    ? t("blockedBreakTitle")
    : policy?.intent || t("blockedNoIntent");
  document.documentElement.style.setProperty("--accent", policy?.categoryColor ?? "#8b8b94");

  if (stored && policy) {
    const left = remainingNow(stored, Date.now());
    $("time").textContent = formatClock(left);
    const done = policy.plannedMs > 0 ? 1 - Math.max(0, left) / policy.plannedMs : 1;
    progress.style.strokeDashoffset = String(CIRCUMFERENCE * Math.min(1, Math.max(0, done)));
    document.body.classList.toggle("paused", policy.paused);
    const button = $<HTMLButtonElement>("emergency");
    button.hidden = !policy.emergencyAvailable;
    button.textContent = t("blockedEmergency", String(policy.emergencyMinutes));
  } else {
    $("time").textContent = "";
  }
  if (state && state.connection !== "connected") $("note").textContent = t("blockedOffline");
}

async function refresh() {
  state = (await chrome.runtime.sendMessage({ type: "getState" })) as PageState;
  render();
}

$<HTMLButtonElement>("emergency").addEventListener("click", async () => {
  const button = $<HTMLButtonElement>("emergency");
  button.disabled = true;
  const result = (await chrome.runtime.sendMessage({ type: "emergency" })) as {
    ok: boolean;
    error?: string;
  };
  if (!result.ok) {
    $("note").textContent = t("blockedEmergencyFailed");
    button.disabled = false;
  }
  // On success the background restores this tab by itself.
});

// The countdown ticks locally; the state is re-read regularly (and on policy changes the
// background navigates this tab back by itself).
void refresh();
setInterval(render, 250);
setInterval(() => void refresh(), 5_000);
