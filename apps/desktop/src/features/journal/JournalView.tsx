import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import * as Menu from "@radix-ui/react-dropdown-menu";
import {
  ArrowLeft,
  Archive,
  CalendarDays,
  Database,
  Download,
  FlaskConical,
  History,
  ListTree,
  NotebookPen,
  Search,
  Upload,
  X,
} from "lucide-react";
import { addDays, firstDayOfWeek, startOfDay } from "@/lib/date";
import { ipc, type BackupInfo, type Mood } from "@/lib/ipc";
import { confirmDialog } from "@/lib/confirm";
import { useJournalStore } from "@/stores/journal";
import {
  barcode,
  buildReport,
  daysIn,
  hasFilters,
  recentPeriods,
  shiftPeriod,
  type Granularity,
  type Range,
  type SessionType,
} from "./analytics";
import { Barcode, Sparkline } from "./charts";
import { Detail } from "./Detail";
import { generateDemoSessions } from "./demoData";
import { dayLabel, formatDuration, periodLabel, weekdayNames } from "./format";
import { useJournalData } from "./useJournalData";
import { Caps } from "@/components/Caps";

const PERIOD_COUNT: Record<Granularity, number> = { month: 12, week: 16, day: 31 };
const MOODS: Mood[] = ["focused", "neutral", "distracted"];
const TYPES: SessionType[] = ["fullFocus", "partialFocus", "endEarly", "break"];

/** The journal: periods → days → detail, with filters and data tools (DESIGN §4.5). */
export function JournalView() {
  const { t } = useTranslation();
  const setOpen = useJournalStore((s) => s.setOpen);
  const granularity = useJournalStore((s) => s.granularity);
  const period = useJournalStore((s) => s.period);
  const day = useJournalStore((s) => s.day);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, [role=menu], [role=dialog]")) return;
      const { day, selectDay } = useJournalStore.getState();
      if (day !== null) selectDay(null);
      else setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen]);

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(id);
  }, [notice]);

  return (
    <section aria-label={t("journal.title")} className="flex min-h-0 flex-1 flex-col px-4 pb-4">
      <header className="flex flex-wrap items-center gap-3 pb-3">
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="flex h-8 items-center gap-1.5 rounded-full border border-line bg-card pr-3 pl-2 text-xs text-2 hover:bg-hover hover:text-1"
          title={`${t("journal.back")} (Esc)`}
        >
          <ArrowLeft size={14} /> {t("journal.back")}
        </button>
        <h1 className="text-base font-semibold text-1">{t("journal.title")}</h1>
        <GranularityTabs />
        <div className="flex-1" />
        {notice && (
          <p role="status" className="max-w-80 truncate text-xs text-2">
            {notice}
          </p>
        )}
        <SearchBox />
        <DataMenu onNotice={setNotice} />
      </header>
      <FilterRow />
      <div className="flex min-h-0 flex-1 gap-3 pt-3">
        <PeriodList />
        {granularity !== "day" && <DayColumn />}
        {/* Keyed so a new period or day starts scrolled to the top. */}
        <div
          key={`${granularity}:${period.from}:${day ?? ""}`}
          // Scrollable: reachable with the keyboard even when it holds no control.
          tabIndex={0}
          role="region"
          aria-label={t("journal.detailLabel")}
          className="min-w-0 flex-1 overflow-y-auto rounded-[var(--radius-card)] border border-line bg-panel"
        >
          <Detail />
        </div>
      </div>
    </section>
  );
}

function GranularityTabs() {
  const { t } = useTranslation();
  const granularity = useJournalStore((s) => s.granularity);
  const setGranularity = useJournalStore((s) => s.setGranularity);
  return (
    <div
      role="tablist"
      aria-label={t("journal.granularity")}
      className="flex rounded-full border border-line bg-card p-0.5"
    >
      {(["day", "week", "month"] as const).map((g) => (
        <button
          key={g}
          type="button"
          role="tab"
          aria-selected={granularity === g}
          onClick={() => setGranularity(g)}
          className={`h-7 rounded-full px-3 font-mono text-[11px] tracking-wider uppercase transition-colors ${
            granularity === g ? "bg-hover text-1" : "text-3 hover:text-1"
          }`}
        >
          <Caps>{t(`journal.granularities.${g}`)}</Caps>
        </button>
      ))}
    </div>
  );
}

function SearchBox() {
  const { t } = useTranslation();
  const query = useJournalStore((s) => s.filters.query);
  const setFilters = useJournalStore((s) => s.setFilters);
  const [value, setValue] = useState(query);
  useEffect(() => {
    const id = setTimeout(() => {
      if (value !== useJournalStore.getState().filters.query) setFilters({ query: value });
    }, 200);
    return () => clearTimeout(id);
  }, [value, setFilters]);
  return (
    <label className="flex h-8 w-56 items-center gap-2 rounded-full border border-line bg-card px-3 text-2 focus-within:border-[color:var(--focus-ring)]">
      <Search size={14} className="shrink-0" />
      <input
        type="search"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && value) {
            e.preventDefault();
            setValue("");
          }
        }}
        placeholder={t("journal.search")}
        aria-label={t("journal.search")}
        className="min-w-0 flex-1 bg-transparent text-xs text-1 outline-none placeholder:text-3"
      />
    </label>
  );
}

function Chip({
  active,
  onClick,
  children,
  color,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  color?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors ${
        active ? "border-[color:var(--text-2)] bg-hover text-1" : "border-line text-2 hover:text-1"
      }`}
    >
      {color && <span aria-hidden className="size-2 rounded-full" style={{ background: color }} />}
      {children}
    </button>
  );
}

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

function FilterRow() {
  const { t } = useTranslation();
  const filters = useJournalStore((s) => s.filters);
  const setFilters = useJournalStore((s) => s.setFilters);
  const resetFilters = useJournalStore((s) => s.resetFilters);
  const { categories } = useJournalData();
  return (
    <div
      role="group"
      aria-label={t("journal.filters")}
      className="flex items-center gap-1.5 overflow-x-auto pb-1"
    >
      {categories
        .filter((c) => !c.archived)
        .map((c) => (
          <Chip
            key={c.id}
            color={c.hexColor}
            active={filters.categoryIds.includes(c.id)}
            onClick={() => setFilters({ categoryIds: toggle(filters.categoryIds, c.id) })}
          >
            {c.title}
          </Chip>
        ))}
      <span className="mx-1 h-4 w-px shrink-0 bg-[var(--border)]" />
      {MOODS.map((m) => (
        <Chip
          key={m}
          active={filters.moods.includes(m)}
          onClick={() => setFilters({ moods: toggle(filters.moods, m) })}
        >
          {t(`reflection.moods.${m}`)}
        </Chip>
      ))}
      <span className="mx-1 h-4 w-px shrink-0 bg-[var(--border)]" />
      {TYPES.map((ty) => (
        <Chip
          key={ty}
          active={filters.types.includes(ty)}
          onClick={() => setFilters({ types: toggle(filters.types, ty) })}
        >
          {t(`journal.types.${ty}`)}
        </Chip>
      ))}
      <span className="mx-1 h-4 w-px shrink-0 bg-[var(--border)]" />
      <Chip
        active={filters.withNotes}
        onClick={() => setFilters({ withNotes: !filters.withNotes })}
      >
        <NotebookPen size={12} /> {t("journal.withNotes")}
      </Chip>
      {hasFilters(filters) && (
        <button
          type="button"
          onClick={resetFilters}
          className="ml-1 flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-xs text-3 hover:text-1"
        >
          <X size={12} /> {t("journal.clearFilters")}
        </button>
      )}
    </div>
  );
}

/** "84 ↑ · 0 → · 0 ↓ · 24H42M FOCUS" */
function SummaryLine({ moods, focusMs }: { moods: Record<Mood, number>; focusMs: number }) {
  const { t } = useTranslation();
  return (
    <p className="truncate font-mono text-[10px] text-2 uppercase">
      <span className="sr-only normal-case">
        {t("calendar.statsLabel", {
          focused: moods.focused,
          neutral: moods.neutral,
          distracted: moods.distracted,
          total: formatDuration(focusMs),
        })}
      </span>
      <span aria-hidden>
        {moods.focused} ↑ · {moods.neutral} → · {moods.distracted} ↓ · {formatDuration(focusMs)}{" "}
        {t("calendar.focus")}
      </span>
    </p>
  );
}

/** The recent periods, extended back far enough to include the selected one. */
function periodsUpTo(g: Granularity, now: number, selectedFrom: number, locale: string): Range[] {
  const list = recentPeriods(g, now, PERIOD_COUNT[g], locale);
  while (list.length < 400 && list[list.length - 1]!.from > selectedFrom) {
    list.push(shiftPeriod(g, list[list.length - 1]!, -1, locale));
  }
  return list;
}

function PeriodList() {
  const { t } = useTranslation();
  const granularity = useJournalStore((s) => s.granularity);
  const period = useJournalStore((s) => s.period);
  const selectPeriod = useJournalStore((s) => s.selectPeriod);
  const locale = useJournalStore((s) => s.locale);
  const now = useJournalStore((s) => s.now);
  const { filtered, colorOf, nameOf } = useJournalData();
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    navRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [period.from, granularity]);

  const rows = useMemo(
    () =>
      periodsUpTo(granularity, now, period.from, locale).map((range) => {
        const report = buildReport(filtered, range, now);
        return {
          range,
          report,
          slots: granularity === "day" ? barcode(filtered, range.from) : null,
        };
      }),
    [granularity, now, locale, filtered, period.from],
  );

  return (
    <nav
      ref={navRef}
      aria-label={t("journal.periods")}
      className={`flex shrink-0 flex-col overflow-y-auto rounded-[var(--radius-card)] border border-line bg-panel p-1.5 ${
        granularity === "day" ? "w-80" : "w-64"
      }`}
    >
      {rows.map(({ range, report, slots }) => {
        const selected = range.from === period.from;
        const label = periodLabel(granularity, range, locale);
        return (
          <button
            key={range.from}
            type="button"
            aria-current={selected ? "true" : undefined}
            onClick={() => selectPeriod(range)}
            className={`flex flex-col gap-1.5 rounded-[10px] px-3 py-2.5 text-left transition-colors ${
              selected ? "bg-hover" : "hover:bg-card"
            }`}
          >
            <span
              className={`text-[13px] font-medium capitalize ${selected ? "text-1" : "text-2"}`}
            >
              {label}
            </span>
            {slots ? (
              <Barcode
                slots={slots}
                colorOf={colorOf}
                nameOf={nameOf}
                label={t("journal.barcodeLabel", { day: label })}
                height={14}
              />
            ) : (
              <Sparkline
                values={report.daily.map((d) => d.totalMs)}
                label={t("journal.sparklineLabel", { period: label })}
              />
            )}
            <SummaryLine moods={report.moods} focusMs={report.focusMs} />
          </button>
        );
      })}
    </nav>
  );
}

function DayColumn() {
  const { t } = useTranslation();
  const daysMode = useJournalStore((s) => s.daysMode);
  const setDaysMode = useJournalStore((s) => s.setDaysMode);
  return (
    <div className="hidden w-80 shrink-0 flex-col overflow-hidden rounded-[var(--radius-card)] border border-line bg-panel min-[1180px]:flex">
      <div
        role="tablist"
        aria-label={t("journal.daysView")}
        className="m-1.5 flex rounded-full border border-line bg-card p-0.5"
      >
        {(
          [
            ["timeline", ListTree],
            ["calendar", CalendarDays],
          ] as const
        ).map(([mode, Icon]) => (
          <button
            key={mode}
            type="button"
            role="tab"
            aria-selected={daysMode === mode}
            onClick={() => setDaysMode(mode)}
            className={`flex h-7 flex-1 items-center justify-center gap-1.5 rounded-full text-xs transition-colors ${
              daysMode === mode ? "bg-hover text-1" : "text-3 hover:text-1"
            }`}
          >
            <Icon size={13} /> {t(`journal.daysModes.${mode}`)}
          </button>
        ))}
      </div>
      {daysMode === "timeline" ? <DayTimeline /> : <DayCalendar />}
    </div>
  );
}

function useDays(range: Range, now: number) {
  return useMemo(() => daysIn(range).filter((d) => d <= now), [range, now]);
}

function DayTimeline() {
  const { t } = useTranslation();
  const period = useJournalStore((s) => s.period);
  const day = useJournalStore((s) => s.day);
  const selectDay = useJournalStore((s) => s.selectDay);
  const locale = useJournalStore((s) => s.locale);
  const now = useJournalStore((s) => s.now);
  const { filtered, colorOf, nameOf } = useJournalData();
  const days = useDays(period, now);

  const rows = useMemo(
    () =>
      [...days].reverse().map((d) => {
        const range = { from: d, to: addDays(d, 1) };
        const inDay = filtered.filter((s) => s.startedAt < range.to && s.endedAt > range.from);
        return {
          day: d,
          report: buildReport(inDay, range, now),
          slots: barcode(inDay, d),
          note: inDay.find((s) => s.notesMd.trim())?.notesMd.trim() ?? "",
        };
      }),
    [days, filtered, now],
  );

  if (rows.length === 0) return <p className="p-4 text-xs text-3">{t("journal.noDays")}</p>;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-1.5 pb-1.5">
      {rows.map(({ day: d, report, slots, note }) => {
        const label = dayLabel(d, locale);
        const selected = d === day;
        return (
          <button
            key={d}
            type="button"
            aria-current={selected ? "true" : undefined}
            onClick={() => selectDay(selected ? null : d)}
            className={`flex flex-col gap-1.5 rounded-[10px] px-3 py-2.5 text-left transition-colors ${
              selected ? "bg-hover" : "hover:bg-card"
            }`}
          >
            <span className="flex items-baseline justify-between gap-2">
              <span
                className={`text-[13px] font-medium capitalize ${selected ? "text-1" : "text-2"}`}
              >
                {label}
              </span>
              <span className="font-mono text-[11px] text-2">{formatDuration(report.focusMs)}</span>
            </span>
            <Barcode
              slots={slots}
              colorOf={colorOf}
              nameOf={nameOf}
              label={t("journal.barcodeLabel", { day: label })}
            />
            <span className="flex justify-between font-mono text-[9px] text-3">
              <span>00</span>
              <span>06</span>
              <span>12</span>
              <span>18</span>
              <span>24</span>
            </span>
            <SummaryLine moods={report.moods} focusMs={report.focusMs} />
            {note && <span className="line-clamp-2 text-xs text-3">{note}</span>}
          </button>
        );
      })}
    </div>
  );
}

function DayCalendar() {
  const { t } = useTranslation();
  const period = useJournalStore((s) => s.period);
  const day = useJournalStore((s) => s.day);
  const selectDay = useJournalStore((s) => s.selectDay);
  const locale = useJournalStore((s) => s.locale);
  const now = useJournalStore((s) => s.now);
  const { filtered } = useJournalData();
  const report = useMemo(() => buildReport(filtered, period, now), [filtered, period, now]);
  const max = Math.max(1, ...report.daily.map((d) => d.totalMs));
  // The grid starts on the locale's first weekday; `weekdayNames` is Monday-first.
  const first = firstDayOfWeek(locale);
  const lead = (new Date(period.from).getDay() - first + 7) % 7;
  const names = weekdayNames(locale, "narrow");
  const headers = Array.from({ length: 7 }, (_, i) => names[(((first + i) % 7) + 6) % 7]!);
  return (
    <div className="px-3 pb-3">
      <div className="grid grid-cols-7 gap-1">
        {headers.map((w, i) => (
          <span key={i} className="pb-1 text-center font-mono text-[10px] text-3">
            {w}
          </span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <span key={`lead-${i}`} />
        ))}
        {report.daily.map((d) => {
          const future = d.day > now;
          const selected = d.day === day;
          return (
            <button
              key={d.day}
              type="button"
              disabled={future}
              aria-current={selected ? "true" : undefined}
              aria-label={`${dayLabel(d.day, locale, true)}: ${formatDuration(d.totalMs)}`}
              title={`${dayLabel(d.day, locale)} · ${formatDuration(d.totalMs)}`}
              onClick={() => selectDay(selected ? null : d.day)}
              className={`flex aspect-square flex-col items-center justify-center rounded-md border text-[11px] transition-colors disabled:opacity-30 ${
                selected ? "border-[color:var(--text-2)]" : "border-transparent hover:border-line"
              } ${startOfDay(now) === d.day ? "font-semibold text-1" : "text-2"}`}
              style={{
                background:
                  d.totalMs > 0
                    ? `color-mix(in oklch, var(--cat) ${Math.round(12 + 70 * (d.totalMs / max))}%, var(--bg-card))`
                    : "var(--bg-inset)",
              }}
            >
              {new Date(d.day).getDate()}
            </button>
          );
        })}
      </div>
      <p className="pt-3 text-[11px] text-3">{t("journal.calendarHint")}</p>
    </div>
  );
}

function DataMenu({ onNotice }: { onNotice: (msg: string) => void }) {
  const { t } = useTranslation();
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const locale = useJournalStore((s) => s.locale);
  const item =
    "flex h-8 cursor-default items-center gap-2.5 rounded-md px-2.5 text-[13px] text-2 outline-none data-[highlighted]:bg-hover data-[highlighted]:text-1 data-[disabled]:opacity-40";
  const content =
    "z-50 min-w-60 rounded-[var(--radius-popover)] border border-line bg-panel p-1 shadow-[var(--shadow-popover)]";
  const fail = (e: unknown) => onNotice(t("journal.data.failed", { error: String(e) }));

  const reportImport = (r: Awaited<ReturnType<typeof ipc.importSessionsText>>) =>
    onNotice(
      t("journal.data.imported", {
        imported: r.summary.imported,
        duplicates: r.summary.duplicates,
        issues: r.issueCount,
      }),
    );

  return (
    <Menu.Root
      onOpenChange={(open) =>
        open &&
        void ipc
          .listBackups()
          .then(setBackups)
          .catch(() => setBackups([]))
      }
    >
      <Menu.Trigger
        className="flex h-8 items-center gap-1.5 rounded-full border border-line bg-card px-3 text-xs text-2 hover:bg-hover hover:text-1"
        aria-label={t("journal.data.menu")}
      >
        <Database size={14} /> {t("journal.data.menu")}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={8} className={content}>
          {(["csv", "json"] as const).map((format) => (
            <Menu.Item
              key={format}
              className={item}
              onSelect={() =>
                void ipc
                  .exportSessions(format)
                  .then((n) => n !== null && onNotice(t("journal.data.exported", { count: n })))
                  .catch(fail)
              }
            >
              <Download size={14} /> {t("journal.data.export", { format: format.toUpperCase() })}
            </Menu.Item>
          ))}
          <Menu.Item
            className={item}
            onSelect={() =>
              void ipc
                .importSessionsFile()
                .then((r) => r && reportImport(r))
                .catch(fail)
            }
          >
            <Upload size={14} /> {t("journal.data.import")}
          </Menu.Item>
          <Menu.Separator className="my-1 h-px bg-[var(--border)]" />
          <Menu.Item
            className={item}
            onSelect={() =>
              void ipc
                .backupNow()
                .then(() => onNotice(t("journal.data.backedUp")))
                .catch(fail)
            }
          >
            <Archive size={14} /> {t("journal.data.backupNow")}
          </Menu.Item>
          <Menu.Sub>
            <Menu.SubTrigger className={item} disabled={backups.length === 0}>
              <History size={14} /> <span className="flex-1">{t("journal.data.restore")}</span>
              <span className="text-3">›</span>
            </Menu.SubTrigger>
            <Menu.Portal>
              <Menu.SubContent sideOffset={6} className={`${content} max-h-80 overflow-y-auto`}>
                {backups.map((b) => (
                  <Menu.Item
                    key={b.name}
                    className={item}
                    onSelect={() =>
                      void (async () => {
                        const when = new Intl.DateTimeFormat(locale, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        }).format(b.createdAt);
                        if (!(await confirmDialog(t("journal.data.restoreConfirm", { when }))))
                          return;
                        await ipc.restoreBackup(b.name);
                        onNotice(t("journal.data.restored", { when }));
                      })().catch(fail)
                    }
                  >
                    <span className="flex-1">
                      {new Intl.DateTimeFormat(locale, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      }).format(b.createdAt)}
                    </span>
                    <span className="label-mono">
                      <Caps>{t(b.automatic ? "journal.data.auto" : "journal.data.manual")}</Caps>
                    </span>
                  </Menu.Item>
                ))}
              </Menu.SubContent>
            </Menu.Portal>
          </Menu.Sub>
          <Menu.Separator className="my-1 h-px bg-[var(--border)]" />
          <Menu.Item
            className={item}
            onSelect={() =>
              void (async () => {
                if (!(await confirmDialog(t("journal.data.demoConfirm")))) return;
                const json = JSON.stringify(generateDemoSessions(Date.now()));
                reportImport(await ipc.importSessionsText(json));
              })().catch(fail)
            }
          >
            <FlaskConical size={14} /> {t("journal.data.demo")}
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
