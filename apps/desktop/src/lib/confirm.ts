import { inTauri } from "./ipc";

/** A native yes/no dialog in the desktop app, `window.confirm` in a browser. */
export async function confirmDialog(message: string, title = "Momentum"): Promise<boolean> {
  if (!inTauri) return window.confirm(message);
  const { ask } = await import("@tauri-apps/plugin-dialog");
  return ask(message, { title, kind: "warning" });
}
