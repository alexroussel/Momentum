import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { RotateCcw } from "lucide-react";
import { formatClock, formatTimeOfDay, parseDuration } from "@/lib/time";
import { useNow } from "@/hooks/useNow";
import { useTimerStore } from "@/stores/timer";
import { CategoryPicker } from "./CategoryPicker";
import { Dial } from "./Dial";
import { GoalDots } from "./GoalDots";
import { IntentField } from "./IntentField";
import { useDialTicks } from "./useDialTicks";
import { Caps } from "@/components/Caps";

export function IdleView({
  categoryOpen,
  setCategoryOpen,
}: {
  categoryOpen: boolean;
  setCategoryOpen: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const draft = useTimerStore((s) => s.draft);
  const setDraft = useTimerStore((s) => s.setDraft);
  const startFromDraft = useTimerStore((s) => s.startFromDraft);
  const summary = useTimerStore((s) => s.summary);
  const last = useTimerStore((s) => s.lastSession);
  const now = useNow(false);
  const intentRef = useRef<HTMLTextAreaElement>(null);
  const tick = useDialTicks();
  const [typing, setTyping] = useState<string | null>(null);

  useEffect(() => {
    intentRef.current?.focus();
  }, []);

  const isBreak = draft.minutes < 0;
  const minutes = Math.abs(draft.minutes);
  const end = now + minutes * 60_000;

  const commitTyped = (raw: string) => {
    const parsed = parseDuration(raw);
    if (parsed !== null) setDraft({ minutes: Math.max(-60, Math.min(180, parsed)) });
    setTyping(null);
  };

  return (
    <div className="flex w-full max-w-[420px] flex-col items-center gap-4">
      <GoalDots done={summary.focusSessions} goal={summary.dailyGoal} />

      <h1 className="text-center text-[28px] leading-[34px] font-semibold tracking-[-0.01em]">
        {t("timer.prompt")}
      </h1>

      <CategoryPicker
        value={draft.categoryId}
        onChange={(categoryId) => {
          setDraft({ categoryId });
          intentRef.current?.focus();
        }}
        open={categoryOpen}
        onOpenChange={setCategoryOpen}
      />

      <IntentField
        ref={intentRef}
        value={draft.intent}
        categoryId={draft.categoryId}
        onChange={(intent) => setDraft({ intent, taskRef: null })}
        onAccept={(s) =>
          setDraft({
            intent: s.intent,
            categoryId: s.categoryId ?? draft.categoryId,
            taskRef: null,
          })
        }
        onAcceptTask={(task) => setDraft({ intent: task.title, taskRef: task.reference })}
        onSubmit={() => void startFromDraft()}
      />

      <div className="-mt-2 h-5">
        {last && (
          <button
            type="button"
            onClick={() => {
              setDraft({
                intent: last.intent,
                categoryId: last.categoryId ?? draft.categoryId,
                taskRef: null,
              });
              intentRef.current?.focus();
            }}
            className="group inline-flex max-w-[380px] items-center gap-1.5 text-[12px] text-3 hover:text-2"
            title={t("timer.reuseLast")}
          >
            <span>{t("timer.lastSession")}</span>
            <em className="truncate text-2 not-italic">{last.intent}</em>
            <RotateCcw size={12} className="shrink-0 transition-transform group-hover:-rotate-90" />
          </button>
        )}
      </div>

      <Dial
        value={draft.minutes}
        onChange={(m) => {
          setDraft({ minutes: m });
          tick();
        }}
        ariaLabel={t("timer.dialLabel")}
        ariaValueText={t(isBreak ? "timer.dialValueBreak" : "timer.dialValueFocus", {
          minutes,
          end: formatTimeOfDay(end, i18n.language),
        })}
        onTypeStart={(c) => setTyping(c)}
      />

      <div className="-mt-1 flex flex-col items-center gap-2">
        {typing !== null ? (
          <input
            autoFocus
            value={typing}
            onChange={(e) => setTyping(e.target.value)}
            onBlur={() => commitTyped(typing)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitTyped(typing);
              if (e.key === "Escape") setTyping(null);
            }}
            aria-label={t("timer.typeDuration")}
            placeholder="1h30"
            className="h-[60px] w-48 rounded-[var(--radius-input)] border border-line bg-card text-center font-mono text-[40px] text-1 outline-none select-text"
          />
        ) : (
          <button
            type="button"
            onClick={() => setTyping("")}
            title={t("timer.typeDuration")}
            className="font-mono text-[56px] leading-[60px] font-medium tabular-nums tracking-tight"
          >
            {formatClock(minutes * 60_000)}
          </button>
        )}
        <span className="rounded-full border border-line bg-card px-3 py-1 font-mono text-[12px] text-2 tabular-nums">
          {formatTimeOfDay(now, i18n.language)} → {formatTimeOfDay(end, i18n.language)}
        </span>
      </div>

      <button
        type="button"
        className="btn-primary mt-1"
        style={isBreak ? { background: "var(--brk)", boxShadow: "none" } : undefined}
        disabled={draft.minutes === 0}
        onClick={() => void startFromDraft()}
      >
        <Caps>{isBreak ? t("timer.startBreak") : t("timer.start")}</Caps>
      </button>
    </div>
  );
}
