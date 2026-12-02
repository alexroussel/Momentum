import React from "react";
import ReactDOM from "react-dom/client";
import { MotionConfig } from "framer-motion";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "@/i18n";
import "@/styles/index.css";
import { App } from "@/App";
import { MiniPlayer } from "@/features/mini/MiniPlayer";
import { FocusOverlay } from "@/features/overlay/FocusOverlay";
import { TrackerPromptView } from "@/features/prompt/TrackerPromptView";
import { inTauri, ipc } from "@/lib/ipc";

// The same bundle serves the main window, the mini player ("mini") and the app blocker's
// "Focused on" overlay ("overlay") and the window tracker prompt ("prompt"); `?mini`,
// `?overlay` and `?prompt` preview them in a plain browser.
const params = new URLSearchParams(location.search);
const label = inTauri
  ? getCurrentWindow().label
  : params.has("mini")
    ? "mini"
    : params.has("overlay")
      ? "overlay"
      : params.has("prompt")
        ? "prompt"
        : "main";
if (label !== "main") document.documentElement.dataset.window = label;

const root =
  label === "mini" ? (
    <MiniPlayer />
  ) : label === "overlay" ? (
    <FocusOverlay />
  ) : label === "prompt" ? (
    <TrackerPromptView />
  ) : (
    <App />
  );

/**
 * Browser preview only: `?showcase` fills the mock with three months of sessions and exposes the
 * backend as `window.momentum` (scripts/screenshots drives the README captures with it).
 */
async function prepareDemo() {
  if (inTauri || !params.has("showcase")) return;
  const { generateDemoSessions } = await import("@/features/journal/demoData");
  await ipc.importSessionsText(JSON.stringify(generateDemoSessions(Date.now())));
  (window as unknown as { momentum: typeof ipc }).momentum = ipc;
}

void prepareDemo().finally(() =>
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      {/* Every framer-motion animation follows the OS "reduce motion" setting. */}
      <MotionConfig reducedMotion="user">{root}</MotionConfig>
    </React.StrictMode>,
  ),
);
