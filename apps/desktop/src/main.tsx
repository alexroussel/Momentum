import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "@/i18n";
import "@/styles/index.css";
import { App } from "@/App";
import { MiniPlayer } from "@/features/mini/MiniPlayer";
import { FocusOverlay } from "@/features/overlay/FocusOverlay";
import { TrackerPromptView } from "@/features/prompt/TrackerPromptView";
import { inTauri } from "@/lib/ipc";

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

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{root}</React.StrictMode>,
);
