import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { addDays, startOfDay } from "@/lib/date";
import { formatMinutes } from "@/lib/time";
import { useCalendarStore } from "@/stores/calendar";
import { categoryById, useTimerStore } from "@/stores/timer";
import { formatHoursMinutes, type DayStats } from "./dayModel";
import { Caps } from "@/components/Caps";

/** ‹ MON 16 … SUN 22 › — today highlighted, the selected day raised (DESIGN §4.2). */
export function WeekStrip({ now }: { now: number }) {
  const { t, i18n } = useTranslation();
  const day = useCalendarStore((s) => s.day);
  const weekStart = useCalendarStore((s) => s.weekStart);
  const sessions = useCalendarStore((s) => s.sessions);
  const setDay = useCalendarStore((s) => s.setDay);
  const shiftWeek = useCalendarStore((s) => s.shiftWeek);
  const today = startOfDay(now);
  const weekday = new Intl.DateTimeFormat(i18n.language, { weekday: "short" });
  const full = new Intl.DateTimeFormat(i18n.language, { dateStyle: "full" });

  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const arrow =
    "flex size-8 shrink-0 items-center justify-center rounded-full text-3 transition-colors hover:bg-hover hover:text-1";

  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        className={arrow}
        onClick={() => shiftWeek(-1)}
        aria-label={t("calendar.prevWeek")}
        title={t("calendar.prevWeek")}
      >
        <ChevronLeft size={16} />
      </button>
      <div role="tablist" aria-label={t("calendar.week")} className="grid flex-1 grid-cols-7 gap-1">
        {days.map((d) => {
          const end = addDays(d, 1);
          const hasFocus = sessions.some(
            (s) => s.kind === "focus" && s.startedAt < end && s.endedAt > d,
          );
          const selected = d === day;
          const isToday = d === today;
          return (
            <button
              key={d}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setDay(d)}
              className={`relative flex h-14 flex-col items-center justify-center rounded-lg pb-2 border font-mono text-[11px] tracking-wide uppercase transition-colors ${
                selected
                  ? "border-line bg-card text-1"
                  : "border-transparent text-3 hover:bg-hover hover:text-2"
              }`}
            >
              <span className={isToday ? "text-[color:var(--now-text)]" : undefined}>
                <Caps>{weekday.format(d).replace(".", "")}</Caps>
              </span>{" "}
              <span
                className={`text-[14px] font-medium ${isToday ? "text-[color:var(--now-text)]" : ""}`}
              >
                {new Date(d).getDate()}
              </span>
              {/* The name is what the tab shows ("Sun 22") followed by the full date. */}
              <span className="sr-only normal-case">, {full.format(d)}</span>
              {hasFocus && (
                <span
                  aria-hidden
                  className="absolute bottom-1.5 size-1 rounded-full bg-[var(--text-3)]"
                />
              )}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        className={arrow}
        onClick={() => shiftWeek(1)}
        aria-label={t("calendar.nextWeek")}
        title={t("calendar.nextWeek")}
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
}

/** Date, mono stats line and the category split bar. */
export function DayHeader({ stats, now }: { stats: DayStats; now: number }) {
  const { t, i18n } = useTranslation();
  const day = useCalendarStore((s) => s.day);
  const setDay = useCalendarStore((s) => s.setDay);
  const categories = useTimerStore((s) => s.categories);
  const today = startOfDay(now);
  const title = new Intl.DateTimeFormat(i18n.language, {
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(day);
  const total = stats.focusMs;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[20px] leading-[28px] font-semibold tracking-[-0.01em] first-letter:uppercase">
          {title}
        </h2>
        {day !== today && (
          <button
            type="button"
            onClick={() => setDay(today)}
            className="label-mono rounded-full border border-line px-2.5 py-1 hover:bg-hover hover:!text-1"
          >
            <Caps>{t("calendar.today")}</Caps>
          </button>
        )}
      </div>
      {/* Screen readers get the sentence, not the arrows and dots. */}
      <p className="label-mono !text-[11px]">
        <span className="sr-only normal-case">
          {t("calendar.statsLabel", {
            focused: stats.moods.focused,
            neutral: stats.moods.neutral,
            distracted: stats.moods.distracted,
            total: formatMinutes(total / 60_000),
          })}
        </span>
        <span aria-hidden>
          {stats.moods.focused} ↑ · {stats.moods.neutral} → · {stats.moods.distracted} ↓ ·{" "}
          {formatHoursMinutes(total)} {t("calendar.focus")}
        </span>
      </p>
      <div
        className="flex h-1.5 w-full overflow-hidden rounded-full bg-card"
        role="img"
        aria-label={t("calendar.split")}
      >
        {total > 0 &&
          stats.byCategory.map(({ categoryId, ms }) => {
            const cat = categoryById(categories, categoryId);
            return (
              <div
                key={categoryId}
                title={`${cat?.title ?? t("calendar.noCategory")} · ${formatMinutes(ms / 60_000)}`}
                style={{
                  width: `${(ms / total) * 100}%`,
                  background: cat?.hexColor ?? "var(--text-3)",
                }}
                className="h-full first:rounded-l-full last:rounded-r-full"
              />
            );
          })}
      </div>
    </div>
  );
}
