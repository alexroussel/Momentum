import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TimerSnapshot } from "@/lib/ipc";

/**
 * Tells screen readers what the timer just did (started, paused, overtime, complete…). The
 * countdown itself stays silent: it ticks every second.
 */
export function TimerAnnouncer({ snapshot }: { snapshot: TimerSnapshot }) {
  const { t } = useTranslation();
  const [message, setMessage] = useState("");
  const previous = useRef(snapshot.phase);

  useEffect(() => {
    const from = previous.current;
    const to = snapshot.phase;
    previous.current = to;
    if (from === to) return;
    const run = snapshot.run;
    const minutes = run ? Math.round(run.plannedMs / 60_000) : 0;
    const next =
      to === "paused"
        ? t("timer.announce.paused")
        : from === "paused" && (to === "focus" || to === "break")
          ? t("timer.announce.resumed")
          : to === "focus"
            ? t("timer.announce.focus", {
                count: minutes,
                intent: run?.intent || t("timer.noIntent"),
              })
            : to === "focusOvertime"
              ? t("timer.announce.overtime")
              : to === "reflection"
                ? t("timer.announce.complete")
                : to === "break"
                  ? t("timer.announce.break", { count: minutes })
                  : to === "breakOvertime"
                    ? t("timer.announce.breakOver")
                    : "";
    setMessage(next);
  }, [snapshot.phase, snapshot.run, t]);

  return (
    <p role="status" className="sr-only">
      {message}
    </p>
  );
}
