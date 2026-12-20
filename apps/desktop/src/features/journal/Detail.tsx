import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Flame, Table2 } from "lucide-react";
import { addDays, startOfDay } from "@/lib/date";
import type { Mood, StoredSession } from "@/lib/ipc";
import { useJournalStore } from "@/stores/journal";
import { useTimerStore } from "@/stores/timer";
import {
  barcode,
  buildReport,
  delta,
  hourLabel,
  sessionType,
  shiftPeriod,
  streaks,
  type Report,
} from "./analytics";
import { Barcode, Donut, Heatmap, StackedBars, Swatch } from "./charts";
import {
  dayLabel,
  formatClock,
  formatDuration,
  formatPercent,
  formatShort,
  periodLabel,
  weekdayNames,
} from "./format";
import { useJournalData } from "./useJournalData";
import { Caps } from "@/components/Caps";

export function Detail() {
  const granularity = useJournalStore((s) => s.granularity);
  const period = useJournalStore((s) => s.period);
  const day = useJournalStore((s) => s.day);
  if (granularity === "day") return <DayDetail day={period.from} />;
  if (day !== null) return <DayDetail day={day} back />;
  return <PeriodReport />;
}

// ---------------------------------------------------------------------------------------------
// Period report
// ---------------------------------------------------------------------------------------------

const MOOD_ICON: Record<Mood, typeof ArrowUp> = {
  focused: ArrowUp,
  neutral: ArrowRight,
  distracted: ArrowDown,
};

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-[var(--radius-card)] border border-line bg-card p-3.5 ${className}`}>
      {children}
    </div>
  );
}

function SectionTitle({
  children,
  action,
}: {
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between pb-3">
      <h3 className="label-mono text-2">
        {typeof children === "string" ? <Caps>{children}</Caps> : children}
      </h3>
      {action}
    </div>
  );
}

/** Delta badge: direction carried by an arrow and a sign, never by color alone. */
function DeltaBadge({
  value,
  goodWhenUp = true,
}: {
  value: number | null;
  goodWhenUp?: boolean | null;
}) {
  const { t } = useTranslation();
  const locale = useJournalStore((s) => s.locale);
  if (value === null || !Number.isFinite(value)) {
    return <span className="font-mono text-[11px] text-3">{t("journal.kpi.noPrevious")}</span>;
  }
  const flat = Math.abs(value) < 0.005;
  const up = value > 0;
  const good = flat || goodWhenUp === null ? null : up === goodWhenUp;
  const Icon = flat ? ArrowRight : up ? ArrowUp : ArrowDown;
  return (
    <span
      className={`inline-flex items-center gap-0.5 font-mono text-[11px] ${
        good === null ? "text-3" : good ? "text-[color:var(--good)]" : "text-[color:var(--bad)]"
      }`}
      title={t("journal.kpi.vsPrevious")}
    >
      <Icon size={11} strokeWidth={2.25} />
      {formatPercent(value, locale, true)}
    </span>
  );
}

function Kpi({
  label,
  value,
  sub,
  deltaValue,
  goodWhenUp,
}: {
  label: string;
  value: string;
  sub?: string;
  deltaValue?: number | null;
  /** null: the direction is neither good nor bad (e.g. break time). */
  goodWhenUp?: boolean | null;
}) {
  return (
    <Card className="flex min-w-0 flex-col gap-1">
      <span className="truncate text-[11px] text-2">{label}</span>
      <span className="truncate text-xl font-semibold tracking-tight text-1 tabular-nums">
        {value}
      </span>
      <span className="flex min-h-4 items-center gap-2 truncate text-[11px] text-3">
        {deltaValue !== undefined && <DeltaBadge value={deltaValue} goodWhenUp={goodWhenUp} />}
        {sub}
      </span>
    </Card>
  );
}

function ratio(r: Report) {
  return r.breakMs > 0 ? r.focusMs / r.breakMs : null;
}

function PeriodReport() {
  const { t } = useTranslation();
  const granularity = useJournalStore((s) => s.granularity);
  const period = useJournalStore((s) => s.period);
  const locale = useJournalStore((s) => s.locale);
  const now = useJournalStore((s) => s.now);
  const selectDay = useJournalStore((s) => s.selectDay);
  const allSessions = useJournalStore((s) => s.sessions);
  const dailyGoal = useTimerStore((s) => s.config?.dailyGoal ?? s.summary.dailyGoal);
  const { filtered, colorOf, nameOf, order } = useJournalData();
  const [table, setTable] = useState(false);

  const report = useMemo(() => buildReport(filtered, period, now), [filtered, period, now]);
  const previous = useMemo(
    () => buildReport(filtered, shiftPeriod(granularity, period, -1, locale), now),
    [filtered, granularity, period, locale, now],
  );
  const streak = useMemo(() => streaks(allSessions, dailyGoal, now), [allSessions, dailyGoal, now]);
  const weekdays = weekdayNames(locale);
  const weekdaysLong = weekdayNames(locale, "long");
  const label = periodLabel(granularity, period, locale);
  const present = order.filter((id) => report.byCategory.some((c) => c.categoryId === id));
  const r0 = ratio(report);
  const r1 = ratio(previous);
  const dayName = (d: number) => dayLabel(d, locale);
  const tick = (d: number, i: number) =>
    granularity === "week"
      ? weekdays[(new Date(d).getDay() + 6) % 7]!
      : i % 5 === 0
        ? String(new Date(d).getDate())
        : "";

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-lg font-semibold text-1 capitalize">{label}</h2>
        <span className="text-xs text-3">{t("journal.kpi.vsPrevious")}</span>
      </div>

      <div className="grid grid-cols-2 gap-2.5 min-[1500px]:grid-cols-4 min-[1100px]:grid-cols-3">
        <Kpi
          label={t("journal.kpi.totalFocus")}
          value={formatDuration(report.focusMs)}
          deltaValue={delta(report.focusMs, previous.focusMs)}
        />
        <Kpi
          label={t("journal.kpi.avgPerDay")}
          value={formatDuration(report.avgPerDayMs)}
          deltaValue={delta(report.avgPerDayMs, previous.avgPerDayMs)}
        />
        <Kpi
          label={t("journal.kpi.productiveHour")}
          value={
            report.mostProductiveHour === null ? "—" : hourLabel(report.mostProductiveHour, locale)
          }
          sub={
            previous.mostProductiveHour === null
              ? undefined
              : t("journal.kpi.previousValue", {
                  value: hourLabel(previous.mostProductiveHour, locale),
                })
          }
        />
        <Kpi
          label={t("journal.kpi.focusedDay")}
          value={
            report.mostFocusedWeekday === null ? "—" : weekdaysLong[report.mostFocusedWeekday]!
          }
          sub={
            previous.mostFocusedWeekday === null
              ? undefined
              : t("journal.kpi.previousValue", { value: weekdaysLong[previous.mostFocusedWeekday] })
          }
        />
        <Kpi
          label={t("journal.kpi.totalBreak")}
          value={formatDuration(report.breakMs)}
          deltaValue={delta(report.breakMs, previous.breakMs)}
          goodWhenUp={null}
        />
        <Kpi
          label={t("journal.kpi.ratio")}
          value={r0 === null ? "—" : `${r0.toFixed(1)} : 1`}
          deltaValue={r0 === null || r1 === null ? null : delta(r0, r1)}
        />
        <Kpi
          label={t("journal.kpi.distracted")}
          value={
            report.mostDistracted === null
              ? "—"
              : `${weekdays[report.mostDistracted.weekday]} ${hourLabel(report.mostDistracted.hour, locale)}`
          }
          sub={t("journal.kpi.distractedSub", { count: report.moods.distracted })}
        />
        <Kpi
          label={t("journal.kpi.sessions")}
          value={String(report.focusSessions)}
          deltaValue={delta(report.focusSessions, previous.focusSessions)}
        />
      </div>

      <div className="grid gap-2.5 min-[1100px]:grid-cols-2">
        <Card>
          <SectionTitle>{t("journal.moods")}</SectionTitle>
          <div className="grid grid-cols-3 gap-2">
            {(["focused", "neutral", "distracted"] as const).map((m) => {
              const Icon = MOOD_ICON[m];
              return (
                <div
                  key={m}
                  className="flex flex-col items-center gap-1 rounded-[10px] bg-[var(--bg-inset)] py-3"
                >
                  <Icon size={16} className="text-2" />
                  <span className="text-xl font-semibold text-1 tabular-nums">
                    {report.moods[m]}
                  </span>
                  <span className="text-[11px] text-2">{t(`reflection.moods.${m}`)}</span>
                </div>
              );
            })}
          </div>
        </Card>
        <Card>
          <SectionTitle>
            <span className="inline-flex items-center gap-1.5">
              <Flame size={12} /> <Caps>{t("journal.streak.title", { goal: dailyGoal })}</Caps>
            </span>
          </SectionTitle>
          <div className="flex items-end gap-6">
            <div>
              <div className="text-2xl font-semibold text-1 tabular-nums">
                {t("journal.streak.days", { count: streak.current })}
              </div>
              <div className="text-[11px] text-2">{t("journal.streak.current")}</div>
            </div>
            <div>
              <div className="text-lg font-semibold text-2 tabular-nums">
                {t("journal.streak.days", { count: streak.best })}
              </div>
              <div className="text-[11px] text-3">{t("journal.streak.best")}</div>
            </div>
          </div>
          <StreakDots sessions={allSessions} goal={dailyGoal} now={now} />
        </Card>
      </div>

      <Card>
        <SectionTitle
          action={
            <button
              type="button"
              aria-pressed={table}
              onClick={() => setTable((v) => !v)}
              className={`flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] transition-colors ${
                table ? "border-[color:var(--text-2)] text-1" : "border-line text-2 hover:text-1"
              }`}
            >
              <Table2 size={12} /> {t("journal.tableView")}
            </button>
          }
        >
          {t("journal.dailyFocus")}
        </SectionTitle>
        {table ? (
          <DailyTable report={report} order={present} nameOf={nameOf} dayName={dayName} />
        ) : (
          <>
            <StackedBars
              daily={report.daily}
              order={order}
              colorOf={colorOf}
              nameOf={nameOf}
              dayName={dayName}
              tickLabel={tick}
              onSelectDay={(d) => d <= now && selectDay(d)}
              label={t("journal.dailyFocusLabel", { period: label })}
            />
            {present.length >= 2 && (
              <ul className="flex flex-wrap gap-x-4 gap-y-1 pt-2" aria-label={t("journal.legend")}>
                {present.map((id) => (
                  <li key={id} className="flex items-center gap-1.5 text-[11px] text-2">
                    <Swatch color={colorOf(id)} /> {nameOf(id)}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Card>

      <div className="grid gap-2.5 min-[1100px]:grid-cols-2">
        <Card>
          <SectionTitle>{t("journal.byCategory")}</SectionTitle>
          <div className="flex items-center gap-5">
            <Donut
              parts={report.byCategory.map((c) => ({ id: c.categoryId, ms: c.ms }))}
              colorOf={colorOf}
              nameOf={nameOf}
              label={t("journal.byCategory")}
              center={
                <>
                  <span className="text-sm font-semibold text-1">
                    {formatDuration(report.focusMs)}
                  </span>
                  <span className="label-mono text-3">
                    <Caps>{t("calendar.focus")}</Caps>
                  </span>
                </>
              }
            />
            <ul className="flex min-w-0 flex-1 flex-col gap-1.5">
              {report.byCategory.length === 0 && (
                <li className="text-xs text-3">{t("journal.empty")}</li>
              )}
              {report.byCategory.map((c) => (
                <li key={c.categoryId} className="flex items-center gap-2 text-xs">
                  <Swatch color={colorOf(c.categoryId)} />
                  <span className="min-w-0 flex-1 truncate text-1">{nameOf(c.categoryId)}</span>
                  <span className="font-mono text-2">{formatShort(c.ms)}</span>
                  <span className="w-9 text-right font-mono text-3">
                    {formatPercent(report.focusMs ? c.ms / report.focusMs : 0, locale)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </Card>
        <Card>
          <SectionTitle>{t("journal.heatmap")}</SectionTitle>
          <Heatmap
            grid={report.heatmap}
            weekdays={weekdays}
            hourLabel={(h) => hourLabel(h, locale)}
            axisLabel={(h) => String(h).padStart(2, "0")}
            label={t("journal.heatmapLabel", { period: label })}
          />
        </Card>
      </div>
    </div>
  );
}

function StreakDots({
  sessions,
  goal,
  now,
}: {
  sessions: StoredSession[];
  goal: number;
  now: number;
}) {
  const { t } = useTranslation();
  const locale = useJournalStore((s) => s.locale);
  const days = useMemo(() => {
    const today = startOfDay(now);
    const counts = new Map<number, number>();
    for (const s of sessions) {
      if (s.kind !== "focus" || s.result === "abandoned") continue;
      const d = startOfDay(s.startedAt);
      counts.set(d, (counts.get(d) ?? 0) + 1);
    }
    return Array.from({ length: 30 }, (_, i) => {
      const d = addDays(today, i - 29);
      return { day: d, n: counts.get(d) ?? 0 };
    });
  }, [sessions, now]);
  return (
    <div className="flex gap-[3px] pt-4" role="img" aria-label={t("journal.streak.last30")}>
      {days.map(({ day, n }) => (
        <span
          key={day}
          title={`${dayLabel(day, locale)} · ${n}/${goal}`}
          className="h-4 flex-1 rounded-[3px]"
          style={{
            background:
              n >= goal
                ? "var(--cat)"
                : n > 0
                  ? "color-mix(in oklch, var(--cat) 30%, var(--bg-card))"
                  : "var(--bg-inset)",
          }}
        />
      ))}
    </div>
  );
}

function DailyTable({
  report,
  order,
  nameOf,
  dayName,
}: {
  report: Report;
  order: string[];
  nameOf: (id: string) => string;
  dayName: (d: number) => string;
}) {
  const { t } = useTranslation();
  return (
    <div className="max-h-72 overflow-auto">
      <table className="w-full text-left text-xs">
        <thead className="sticky top-0 bg-card text-2">
          <tr>
            <th className="py-1.5 pr-3 font-medium">{t("journal.day")}</th>
            <th className="py-1.5 pr-3 text-right font-medium">{t("journal.total")}</th>
            {order.map((id) => (
              <th key={id} className="py-1.5 pr-3 text-right font-medium">
                {nameOf(id)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="font-mono text-1">
          {report.daily.map((d) => (
            <tr key={d.day} className="border-t border-line">
              <td className="py-1 pr-3 font-sans capitalize">{dayName(d.day)}</td>
              <td className="py-1 pr-3 text-right">{formatShort(d.totalMs)}</td>
              {order.map((id) => (
                <td key={id} className="py-1 pr-3 text-right text-2">
                  {d.byCategory[id] ? formatShort(d.byCategory[id]) : "—"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Day view
// ---------------------------------------------------------------------------------------------

function DayDetail({ day, back = false }: { day: number; back?: boolean }) {
  const { t } = useTranslation();
  const locale = useJournalStore((s) => s.locale);
  const now = useJournalStore((s) => s.now);
  const selectDay = useJournalStore((s) => s.selectDay);
  const { filtered, colorOf, nameOf } = useJournalData();
  const range = useMemo(() => ({ from: day, to: addDays(day, 1) }), [day]);
  const inDay = useMemo(
    () => filtered.filter((s) => s.startedAt < range.to && s.endedAt > range.from),
    [filtered, range],
  );
  const report = useMemo(() => buildReport(inDay, range, now), [inDay, range, now]);
  const slots = useMemo(() => barcode(inDay, day), [inDay, day]);
  const label = dayLabel(day, locale, true);

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-center gap-3">
        {back && (
          <button
            type="button"
            onClick={() => selectDay(null)}
            className="flex size-8 items-center justify-center rounded-full border border-line bg-card text-2 hover:bg-hover hover:text-1"
            aria-label={t("journal.backToReport")}
            title={`${t("journal.backToReport")} (Esc)`}
          >
            <ArrowLeft size={14} />
          </button>
        )}
        <h2 className="text-lg font-semibold text-1 capitalize">{label}</h2>
      </div>

      <div className="grid grid-cols-2 gap-2.5 min-[1100px]:grid-cols-4">
        <Kpi label={t("journal.kpi.totalFocus")} value={formatDuration(report.focusMs)} />
        <Kpi label={t("journal.kpi.totalBreak")} value={formatDuration(report.breakMs)} />
        <Kpi label={t("journal.kpi.sessions")} value={String(report.focusSessions)} />
        <Kpi
          label={t("journal.moods")}
          value={`${report.moods.focused} ↑ · ${report.moods.neutral} → · ${report.moods.distracted} ↓`}
        />
      </div>

      <Card>
        <Barcode
          slots={slots}
          colorOf={colorOf}
          nameOf={nameOf}
          label={t("journal.barcodeLabel", { day: label })}
          height={28}
        />
        <div className="flex justify-between pt-1.5 font-mono text-[10px] text-3">
          {[0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => (
            <span key={h}>{String(h).padStart(2, "0")}</span>
          ))}
        </div>
      </Card>

      <section aria-label={t("journal.sessions")}>
        {inDay.length === 0 && <p className="text-sm text-3">{t("journal.empty")}</p>}
        <ol className="flex flex-col">
          {inDay.map((s) => (
            <SessionRow key={s.id} s={s} colorOf={colorOf} nameOf={nameOf} />
          ))}
        </ol>
      </section>
    </div>
  );
}

function SessionRow({
  s,
  colorOf,
  nameOf,
}: {
  s: StoredSession;
  colorOf: (id: string) => string;
  nameOf: (id: string) => string;
}) {
  const { t } = useTranslation();
  const locale = useJournalStore((s) => s.locale);
  const type = sessionType(s);
  const isBreak = type === "break";
  const minutes = Math.round((s.endedAt - s.startedAt) / 60_000);
  const MoodIcon = s.mood ? MOOD_ICON[s.mood] : null;
  if (isBreak) {
    return (
      <li className="flex items-center gap-2 border-t border-line py-1.5 font-mono text-[11px] text-3">
        {formatClock(s.startedAt, locale)} → {formatClock(s.endedAt, locale)} · {minutes}m ·{" "}
        <span className="font-sans">{t("calendar.kinds.break")}</span>
      </li>
    );
  }
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 border-t border-line py-3">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="font-mono text-xs text-2">
          {formatClock(s.startedAt, locale)} → {formatClock(s.endedAt, locale)} · {minutes}m
        </span>
        <span className="flex min-w-0 items-center gap-2">
          <Swatch color={colorOf(s.categoryId ?? "")} />
          <span className="truncate text-sm text-1">{s.intent || t("timer.noIntent")}</span>
        </span>
        <span className="flex items-center gap-2 text-[11px] text-3">
          <span>{nameOf(s.categoryId ?? "")}</span>
          {type !== "abandoned" && <span>· {t(`journal.types.${type}`)}</span>}
          {MoodIcon && s.mood && (
            <span className="inline-flex items-center gap-0.5">
              · <MoodIcon size={11} /> {t(`reflection.moods.${s.mood}`)}
            </span>
          )}
          {s.pauseSec > 0 && (
            <span>· {t("calendar.paused", { duration: formatShort(s.pauseSec * 1000) })}</span>
          )}
        </span>
      </div>
      <p className="text-xs whitespace-pre-wrap text-2">{s.notesMd}</p>
    </li>
  );
}
