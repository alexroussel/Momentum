import { useTranslation } from "react-i18next";
import { useNow } from "@/hooks/useNow";
import { useTimerStore } from "@/stores/timer";
import type { TimerSnapshot } from "@/lib/ipc";
import { Caps } from "@/components/Caps";

const CYCLE_MS = 8000;

/** Breathing before focus: a circle that grows (inhale 4 s) and shrinks (exhale 4 s). */
export function BreathingView({ snapshot }: { snapshot: TimerSnapshot }) {
  const { t } = useTranslation();
  const send = useTimerStore((s) => s.send);
  const now = useNow(true);
  const run = snapshot.run!;
  const begin = run.breathingStartedAt ?? now;
  const into = Math.max(0, now - begin) % CYCLE_MS;
  const inhale = into < CYCLE_MS / 2;
  const progress = inhale ? into / (CYCLE_MS / 2) : 1 - (into - CYCLE_MS / 2) / (CYCLE_MS / 2);
  // Ease in-out so the motion feels like breathing.
  const eased = 0.5 - Math.cos(progress * Math.PI) / 2;
  const scale = 0.55 + 0.45 * eased;

  return (
    <div className="flex w-full max-w-[420px] flex-col items-center gap-8">
      <p className="label-mono">
        <Caps>{inhale ? t("breathing.inhale") : t("breathing.exhale")}</Caps>
      </p>
      <div className="relative flex size-[300px] items-center justify-center">
        <div
          className="absolute inset-0 rounded-full"
          style={{
            transform: `scale(${scale})`,
            background:
              "radial-gradient(circle, color-mix(in oklch, var(--cat) 38%, transparent) 0%, color-mix(in oklch, var(--cat) 10%, transparent) 70%, transparent 100%)",
            boxShadow: "0 0 60px var(--cat-glow)",
          }}
        />
        <div
          className="absolute inset-[18%] rounded-full border border-[color-mix(in_oklch,var(--cat)_40%,transparent)]"
          style={{ transform: `scale(${0.8 + 0.2 * eased})` }}
        />
        <p className="relative max-w-[200px] text-center text-[20px] leading-[26px] font-semibold break-words">
          {run.intent || t("timer.noIntent")}
        </p>
      </div>
      <button
        type="button"
        onClick={() => void send({ type: "skipBreathing" })}
        aria-keyshortcuts="Space"
        className="rounded-full border border-line bg-card px-4 py-1.5 text-[13px] text-2 hover:bg-hover hover:text-1"
      >
        {t("breathing.skip")}{" "}
        <kbd aria-hidden className="label-mono ml-1">
          Space
        </kbd>
      </button>
    </div>
  );
}
