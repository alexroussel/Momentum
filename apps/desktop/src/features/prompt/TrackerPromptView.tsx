/**
 * The window tracker's small "Start a session on …?" card (window label `prompt`, DESIGN §6.7).
 * Shown by the Rust side when a matching window comes to the front while no session runs.
 */
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Play, X } from "lucide-react";
import { inTauri, ipc, type TrackerPrompt } from "@/lib/ipc";
import { useAppStore } from "@/stores/app";

export function TrackerPromptView() {
  const { t } = useTranslation();
  const [prompt, setPrompt] = useState<TrackerPrompt | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadApp = useAppStore((s) => s.load);
  useEffect(() => {
    void loadApp().catch(() => {});
  }, [loadApp]);

  useEffect(() => {
    const load = () => void ipc.trackerPrompt().then(setPrompt, () => setPrompt(null));
    load();
    if (!inTauri) return;
    let unlisten: (() => void) | undefined;
    let alive = true;
    void import("@tauri-apps/api/event").then(({ listen }) =>
      listen("prompt-refresh", load).then((u) => (alive ? (unlisten = u) : u())),
    );
    return () => {
      alive = false;
      unlisten?.();
    };
  }, []);

  const respond = (start: boolean) =>
    ipc.respondTrackerPrompt(start).then(
      () => setPrompt(null),
      (e) => setError(String(e)),
    );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void respond(false);
      if (e.key === "Enter") void respond(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!prompt) return null;
  return (
    <div className="flex h-screen items-stretch p-1.5">
      <section
        role="alertdialog"
        aria-label={t("prompt.title", { keyword: prompt.keyword })}
        data-tauri-drag-region
        className="flex min-w-0 flex-1 items-center gap-3 rounded-[var(--radius-card)] border border-line bg-panel px-4 shadow-[var(--shadow-popover)]"
      >
        <div className="min-w-0 flex-1" data-tauri-drag-region>
          <p className="truncate text-[13px] font-medium text-1">
            {t("prompt.title", { keyword: prompt.keyword })}
          </p>
          <p className="truncate text-[11px] text-3" title={prompt.window}>
            {error ?? (prompt.window || t("prompt.hint"))}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void respond(true)}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[color:var(--cat-fill)] px-3 text-xs font-medium text-[color:var(--on-cat)]"
        >
          <Play size={12} /> {t("prompt.start")}
        </button>
        <button
          type="button"
          onClick={() => void respond(false)}
          aria-label={t("prompt.dismiss")}
          title={t("prompt.dismiss")}
          className="shrink-0 text-3 hover:text-1"
        >
          <X size={14} />
        </button>
      </section>
    </div>
  );
}
