import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pause, Play, RotateCcw, Square } from "lucide-react";
import { useNow } from "@/hooks/useNow";
import { formatClock, formatCountdown } from "@/lib/time";
import { ipc, type Action } from "@/lib/ipc";
import { useAppStore } from "@/stores/app";
import { categoryById, liveTimes, useTimerStore } from "@/stores/timer";

const RING = 2 * Math.PI * 9;

/**
 * Mini player (DESIGN §4.6): an always-on-top pill in its own window ("mini") with the
 * category dot, the intention, the time left, a progress ring and pause / stop.
 * Double-click brings the main window back.
 */
export function MiniPlayer() {
  const { t } = useTranslation();
  const loadApp = useAppStore((s) => s.load);
  const initTimer = useTimerStore((s) => s.init);
  const snapshot = useTimerStore((s) => s.snapshot);
  const categories = useTimerStore((s) => s.categories);
  const lastSession = useTimerStore((s) => s.lastSession);
  const [opacity, setOpacity] = useState(100);

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    let alive = true;
    const loadOpacity = () =>
      void ipc
        .systemSettings()
        .then((s) => alive && setOpacity(s.settings.miniOpacity))
        .catch(() => {});
    loadOpacity();
    void Promise.all([loadApp(), initTimer().then((c) => (cleanup = c))]).catch((e: unknown) =>
      console.error("mini player: failed to load", e),
    );
    const unlisten = ipc.onSystemSettingsChanged(loadOpacity);
    return () => {
      alive = false;
      cleanup?.();
      void unlisten.then((u) => u());
    };
  }, [loadApp, initTimer]);

  const run = snapshot?.run ?? null;
  const phase = snapshot?.phase ?? "idle";
  const paused = phase === "paused";
  const effective = paused ? (snapshot?.pausedFrom ?? "focus") : phase;
  const now = useNow(false);
  const { remainingMs, overtimeMs, plannedMs, elapsedMs } = liveTimes(snapshot, now);
  const isBreak = run != null && run.kind !== "focus";
  const overtime = effective === "focusOvertime" || effective === "breakOvertime";
  const category = categoryById(categories, run?.categoryId ?? lastSession?.categoryId);
  const color = isBreak ? "var(--brk)" : (category?.hexColor ?? "var(--text-3)");
  const progress = plannedMs > 0 ? Math.min(1, elapsedMs / plannedMs) : 0;

  const act = (action: Action) => void ipc.performAction(action).catch(() => {});
  const openMain = () => {
    act({ type: "open", target: { view: "main" } });
    act({ type: "toggleMini" });
  };

  let title: string;
  let time: string;
  if (!run || phase === "idle") {
    title = lastSession?.intent || t("mini.idle");
    time = "";
  } else if (phase === "breathing") {
    title = run.intent || t("timer.noIntent");
    time = t("mini.breathing");
  } else if (phase === "reflection") {
    title = run.intent || t("timer.noIntent");
    time = t("mini.reflection");
  } else {
    title = isBreak
      ? t(run.kind === "long_break" ? "break.longTitle" : "break.title")
      : run.intent || t("timer.noIntent");
    time = overtime ? `+${formatClock(overtimeMs)}` : formatCountdown(remainingMs);
  }
  const running = run != null && !["idle", "reflection"].includes(phase);

  return (
    <main
      className="flex h-full items-center justify-center p-1"
      style={{ opacity: opacity / 100 }}
    >
      <h1 className="sr-only">{t("toolbar.miniPlayer")}</h1>
      <div
        data-tauri-drag-region
        onDoubleClick={openMain}
        title={t("mini.doubleClick")}
        className="flex h-14 w-[260px] items-center gap-2.5 rounded-[14px] border border-line bg-panel pr-2 pl-3 shadow-[var(--shadow-popover)]"
      >
        <span
          data-tauri-drag-region
          className="size-2.5 shrink-0 rounded-full"
          style={{ background: color }}
        />
        <p data-tauri-drag-region className="min-w-0 flex-1 truncate text-[13px] text-1">
          {title}
        </p>
        {time && (
          <span
            data-tauri-drag-region
            className={`font-mono text-[13px] tabular-nums ${overtime ? "text-1" : "text-2"}`}
          >
            {time}
          </span>
        )}
        {running && phase !== "breathing" && (
          <svg viewBox="0 0 24 24" className="size-5 shrink-0 -rotate-90" aria-hidden>
            <circle cx="12" cy="12" r="9" fill="none" stroke="var(--border)" strokeWidth="2.5" />
            <circle
              cx="12"
              cy="12"
              r="9"
              fill="none"
              stroke={color}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray={RING}
              strokeDashoffset={RING * (1 - progress)}
            />
          </svg>
        )}
        <div className="flex shrink-0 items-center">
          {running ? (
            <>
              <MiniButton
                label={paused ? t("timer.resume") : t("timer.pause")}
                onClick={() => act({ type: "togglePause" })}
              >
                {paused ? <Play size={14} /> : <Pause size={14} />}
              </MiniButton>
              <MiniButton
                label={isBreak ? t("mini.endBreak") : t("mini.finish")}
                onClick={() => act({ type: "finish" })}
              >
                <Square size={12} />
              </MiniButton>
            </>
          ) : phase === "reflection" ? (
            <MiniButton label={t("mini.open")} onClick={openMain}>
              <Play size={14} />
            </MiniButton>
          ) : (
            <MiniButton
              label={t("tray.startPrevious")}
              onClick={() => act({ type: "startPrevious" })}
            >
              <RotateCcw size={14} />
            </MiniButton>
          )}
        </div>
      </div>
    </main>
  );
}

function MiniButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      onDoubleClick={(e) => e.stopPropagation()}
      className="flex size-7 items-center justify-center rounded-full text-2 transition-colors hover:bg-hover hover:text-1"
    >
      {children}
    </button>
  );
}
