import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Coffee, Pause, Play, SkipForward } from "lucide-react";
import { formatClock, formatCountdown, formatTimeOfDay } from "@/lib/time";
import { useNow } from "@/hooks/useNow";
import { categoryById, liveTimes, useTimerStore } from "@/stores/timer";
import type { TimerSnapshot } from "@/lib/ipc";
import { Dial } from "./Dial";
import { GoalDots } from "./GoalDots";
import { StopMenu } from "./StopMenu";
import { useDialTicks } from "./useDialTicks";
import { Caps } from "@/components/Caps";

/** Running focus or break, including pause and overtime. */
export function SessionView({ snapshot }: { snapshot: TimerSnapshot }) {
  const { t, i18n } = useTranslation();
  const send = useTimerStore((s) => s.send);
  const categories = useTimerStore((s) => s.categories);
  const summary = useTimerStore((s) => s.summary);
  const tick = useDialTicks();
  const run = snapshot.run!;
  const paused = snapshot.phase === "paused";
  const phase = paused ? (snapshot.pausedFrom ?? "focus") : snapshot.phase;
  const isBreak = run.kind !== "focus";
  const overtime = phase === "focusOvertime" || phase === "breakOvertime";
  const now = useNow(!paused);
  const { remainingMs, overtimeMs, elapsedMs } = liveTimes(snapshot, now);
  const [scrub, setScrub] = useState<number | null>(null);
  const category = categoryById(categories, run.categoryId);

  const remainingMin = remainingMs / 60_000;
  const dialValue = scrub ?? (isBreak ? -remainingMin : remainingMin);
  const endAt = now + (scrub !== null ? scrub * 60_000 : remainingMs);
  const startAt = run.startedAt;

  const title = isBreak
    ? t(run.kind === "long_break" ? "break.longTitle" : "break.title")
    : run.intent || t("timer.noIntent");

  return (
    <div className="flex w-full max-w-[420px] flex-col items-center gap-4">
      <GoalDots done={summary.focusSessions} goal={summary.dailyGoal} />

      <h1 className="line-clamp-3 text-center text-[28px] leading-[34px] font-semibold tracking-[-0.01em] break-words">
        {title}
      </h1>

      <div className="flex h-8 items-center">
        {isBreak ? (
          <p className="text-[14px] text-2">
            {phase === "breakOvertime" ? t("break.overtime") : t("break.message")}
          </p>
        ) : (
          category && (
            <span className="inline-flex h-8 items-center gap-2 rounded-full border border-line bg-card px-3 text-[13px] text-2">
              <span className="size-2.5 rounded-full" style={{ background: category.hexColor }} />
              {category.title}
            </span>
          )
        )}
      </div>

      <Dial
        value={dialValue}
        interactive={!isBreak && !overtime}
        allowBreak={false}
        hideSector={overtime}
        onChange={(m) => {
          setScrub(m);
          tick();
        }}
        onCommit={(m) => {
          setScrub(null);
          const plannedSec = Math.round((elapsedMs + m * 60_000) / 1000);
          void send({ type: "setPlanned", plannedSec });
        }}
        ariaLabel={t("timer.dialLabel")}
        ariaValueText={t(isBreak ? "timer.dialValueBreak" : "timer.dialValueFocus", {
          minutes: Math.ceil(remainingMin),
          end: formatTimeOfDay(endAt, i18n.language),
        })}
      />

      <div className="-mt-1 flex flex-col items-center gap-2">
        <div
          className="font-mono text-[56px] leading-[60px] font-medium tabular-nums tracking-tight"
          aria-live="off"
        >
          {overtime
            ? `+${formatClock(overtimeMs)}`
            : formatCountdown(scrub !== null ? scrub * 60_000 : remainingMs)}
        </div>
        <span className="rounded-full border border-line bg-card px-3 py-1 font-mono text-[12px] text-2 tabular-nums">
          {paused ? (
            <span className="label-mono !text-[12px] !text-2">
              <Caps>{t("timer.paused")}</Caps>
            </span>
          ) : overtime ? (
            <span className="label-mono !text-[12px] !text-2">
              <Caps>{t("timer.overtime")}</Caps>
            </span>
          ) : (
            <>
              {formatTimeOfDay(startAt, i18n.language)} → {formatTimeOfDay(endAt, i18n.language)}
            </>
          )}
        </span>
      </div>

      <div className="mt-1 flex items-center gap-3">
        {overtime && !isBreak ? (
          <button
            type="button"
            className="btn-primary"
            onClick={() => void send({ type: "startBreak" })}
            aria-label={t("timer.takeBreak")}
          >
            <Coffee size={16} /> {t("timer.takeBreak")}
          </button>
        ) : (
          <button
            type="button"
            className="btn-primary min-w-40"
            style={isBreak ? { background: "var(--brk)", boxShadow: "none" } : undefined}
            onClick={() => void send({ type: paused ? "resume" : "pause" })}
          >
            {paused ? (
              <Play size={16} fill="currentColor" />
            ) : (
              <Pause size={16} fill="currentColor" />
            )}
            <Caps>{paused ? t("timer.resume") : t("timer.pause")}</Caps>
          </button>
        )}
        {isBreak ? (
          <button
            type="button"
            onClick={() => void send({ type: "endBreak" })}
            className="flex size-11 items-center justify-center rounded-full border border-line bg-card text-2 transition-colors hover:bg-hover hover:text-1"
            aria-label={t("break.end")}
            title={t("break.end")}
          >
            <SkipForward size={16} />
          </button>
        ) : (
          <StopMenu overtime={overtime} />
        )}
      </div>
    </div>
  );
}
