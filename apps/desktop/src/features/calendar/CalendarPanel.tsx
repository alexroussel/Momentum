import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "framer-motion";
import { Plus } from "lucide-react";
import { addDays, MINUTE, startOfDay } from "@/lib/date";
import { useNow } from "@/hooks/useNow";
import { useCalendarStore } from "@/stores/calendar";
import { useTimerStore } from "@/stores/timer";
import { DayHeader, WeekStrip } from "./DayHeader";
import { dayStats, liveSpan } from "./dayModel";
import { SessionSheet } from "./SessionSheet";
import { Timeline } from "./Timeline";

/** Right panel: week strip, day stats and the day timeline (DESIGN §4.2). */
export function CalendarPanel() {
  const { t, i18n } = useTranslation();
  const now = useNow(false);
  const day = useCalendarStore((s) => s.day);
  const sessions = useCalendarStore((s) => s.sessions);
  const sheet = useCalendarStore((s) => s.sheet);
  const init = useCalendarStore((s) => s.init);
  const setLocale = useCalendarStore((s) => s.setLocale);
  const setDay = useCalendarStore((s) => s.setDay);
  const openSheet = useCalendarStore((s) => s.openSheet);
  const snapshot = useTimerStore((s) => s.snapshot);
  const live = liveSpan(snapshot, now);
  const dayEnd = addDays(day, 1);
  const stats = dayStats(sessions, day, dayEnd, live);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void init(i18n.language).then((u) => (cancelled ? u() : (unlisten = u)));
    return () => {
      cancelled = true;
      unlisten?.();
    };
    // Subscribe once; locale changes are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [init]);

  useEffect(() => setLocale(i18n.language), [i18n.language, setLocale]);

  // Follow "today" across midnight when it was selected.
  const today = startOfDay(now);
  const lastToday = useRef(today);
  useEffect(() => {
    if (today !== lastToday.current) {
      if (day === lastToday.current) setDay(today);
      lastToday.current = today;
    }
  }, [today, day, setDay]);

  const addManual = () => {
    // Default: the last 25 minutes of the selected day (or of now, for today).
    const end = Math.min(now, dayEnd) - (Math.min(now, dayEnd) % (5 * MINUTE));
    const anchor = day === today ? end : new Date(day).setHours(10, 0, 0, 0);
    openSheet({ mode: "add", startedAt: anchor - 25 * MINUTE, endedAt: anchor });
  };

  return (
    <section
      aria-label={t("calendar.title")}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col gap-4 border-l border-line bg-panel/40 pt-1 pl-4"
    >
      <div className="flex flex-col gap-4 pr-4">
        <WeekStrip now={now} />
        <DayHeader stats={stats} now={now} />
      </div>
      <Timeline now={now} live={live} />

      <button
        type="button"
        onClick={addManual}
        className="absolute right-[30px] bottom-5 z-30 flex size-11 items-center justify-center rounded-full bg-[var(--cat-fill)] text-[color:var(--on-cat)] shadow-[0_0_24px_var(--cat-glow)] transition-transform hover:-translate-y-px"
        aria-label={t("calendar.addSession")}
        title={t("calendar.addSession")}
      >
        <Plus size={20} />
      </button>

      <AnimatePresence>
        {sheet && (
          <SessionSheet
            key={sheet.mode === "edit" ? sheet.id : `add-${sheet.startedAt}`}
            sheet={sheet}
          />
        )}
      </AnimatePresence>
      <DeletedToast />
    </section>
  );
}

function DeletedToast() {
  const { t } = useTranslation();
  const deleted = useCalendarStore((s) => s.deleted);
  const undoRemove = useCalendarStore((s) => s.undoRemove);
  const now = useNow(deleted != null);
  const left = deleted ? deleted.expiresAt - now : 0;
  const visible = deleted != null && left > 0;

  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        void undoRemove();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, undoRemove]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          role="status"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 12 }}
          transition={{ duration: 0.2 }}
          className="absolute bottom-5 left-1/2 z-40 w-64 -translate-x-1/2 overflow-hidden rounded-xl border border-line bg-panel shadow-[var(--shadow-popover)]"
        >
          <div className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
            <span className="flex-1 text-2">{t("calendar.deleted")}</span>
            <button
              type="button"
              onClick={() => void undoRemove()}
              className="font-medium text-[color:var(--cat)] hover:underline"
            >
              {t("timer.undo")}
            </button>
          </div>
          <div className="h-0.5 bg-[var(--cat)]" style={{ width: `${(left / 5000) * 100}%` }} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
