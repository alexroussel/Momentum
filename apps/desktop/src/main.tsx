import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "@/i18n";
import "@/styles/index.css";
import { App } from "@/App";
import { MiniPlayer } from "@/features/mini/MiniPlayer";
import { inTauri } from "@/lib/ipc";

// The same bundle serves the main window and the mini player window ("mini");
// `?mini` previews the mini player in a plain browser.
const mini = inTauri
  ? getCurrentWindow().label === "mini"
  : new URLSearchParams(location.search).has("mini");
if (mini) document.documentElement.dataset.window = "mini";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{mini ? <MiniPlayer /> : <App />}</React.StrictMode>,
);
