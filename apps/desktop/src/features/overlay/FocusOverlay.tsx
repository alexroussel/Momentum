import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "@/stores/app";
import { categoryById, useTimerStore } from "@/stores/timer";
import { Caps } from "@/components/Caps";

/**
 * "Focused on: <intention>" flashed at the top of the screen when the app blocker pushes a
 * blocked app away (window "overlay", DESIGN §6.2). The Rust side closes it after 2.5 s and
 * emits `overlay-refresh` when it is shown again while still open.
 */
export function FocusOverlay() {
  const { t } = useTranslation();
  const loadApp = useAppStore((s) => s.load);
  const initTimer = useTimerStore((s) => s.init);
  const snapshot = useTimerStore((s) => s.snapshot);
  const categories = useTimerStore((s) => s.categories);
  const [pulse, setPulse] = useState(0);

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    let alive = true;
    void Promise.all([loadApp(), initTimer().then((c) => (alive ? (cleanup = c) : c()))]).catch(
      (e: unknown) => console.error("overlay: failed to load", e),
    );
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/event")
      .then(({ listen }) => listen("overlay-refresh", () => setPulse((p) => p + 1)))
      .then((u) => (alive ? (unlisten = u) : u()))
      .catch(() => {});
    return () => {
      alive = false;
      cleanup?.();
      unlisten?.();
    };
  }, [loadApp, initTimer]);

  const run = snapshot?.run ?? null;
  const category = categoryById(categories, run?.categoryId);
  const color = category?.hexColor ?? "var(--text-3)";

  return (
    <div className="flex h-full items-center justify-center p-1" aria-live="polite">
      <div
        key={pulse}
        className="flex h-14 w-full items-center gap-3 rounded-[14px] border border-line bg-panel px-4 shadow-[var(--shadow-popover)] motion-safe:animate-[overlay-in_180ms_var(--ease-out)]"
      >
        <span className="size-2.5 shrink-0 rounded-full" style={{ background: color }} />
        <p className="min-w-0 flex-1 truncate text-[13px] text-1">
          <span className="label-mono pr-2 text-2">
            <Caps>{t("blocker.overlayLabel")}</Caps>
          </span>
          {run?.intent || t("timer.noIntent")}
        </p>
      </div>
    </div>
  );
}
