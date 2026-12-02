import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { NotebookPen } from "lucide-react";
import { addDays, HOUR, MINUTE, snapTo } from "@/lib/date";
import { formatMinutes, formatTimeOfDay } from "@/lib/time";
import type { StoredSession } from "@/lib/ipc";
import { useCalendarStore } from "@/stores/calendar";
import { categoryById, useTimerStore } from "@/stores/timer";
import { layoutDay, type Placed, type Span } from "./dayModel";

/** Pixel height of one hour (DESIGN §1.4, comfortable density). */
export const HOUR_PX = 48;
const GUTTER = 56;
const SNAP = 15 * MINUTE;
const DRAG_THRESHOLD = 4;

type LiveSpan = Span & { kind: string; intent: string; categoryId: string | null };
type Item = Span & { session?: StoredSession; live?: LiveSpan };

interface Props {
  now: number;
  live: LiveSpan | null;
}

/** Vertical 24 h timeline of the selected day (DESIGN §4.2). */
export function Timeline({ now, live }: Props) {
  const { t, i18n } = useTranslation();
  const day = useCalendarStore((s) => s.day);
  const sessions = useCalendarStore((s) => s.sessions);
  const sheet = useCalendarStore((s) => s.sheet);
  const openSheet = useCalendarStore((s) => s.openSheet);
  const scrollRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const dayEnd = addDays(day, 1);
  const isToday = now >= day && now < dayEnd;

  const items: Item[] = sessions.map((s) => ({
    id: s.id,
    start: s.startedAt,
    end: s.endedAt,
    session: s,
  }));
  if (live) items.push({ ...live, live });
  const placed = layoutDay(items, day, dayEnd);

  // Bring the interesting part of the day into view when the day changes.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const first = sessions.find((s) => s.endedAt > day && s.startedAt < dayEnd);
    const visibleHours = el.clientHeight / HOUR_PX;
    const focusHour = isToday
      ? (now - day) / HOUR - visibleHours * 0.6
      : first
        ? (Math.max(first.startedAt, day) - day) / HOUR - 0.5
        : 8;
    el.scrollTop = Math.max(0, focusHour * HOUR_PX);
    // Only when the day changes, not on every refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day]);

  const onDoubleClick = (e: React.MouseEvent) => {
    const grid = gridRef.current;
    if (!grid || e.target !== e.currentTarget) return;
    const y = e.clientY - grid.getBoundingClientRect().top;
    const start = Math.floor((day + (y / HOUR_PX) * HOUR - day) / SNAP) * SNAP + day;
    const end = Math.min(start + 25 * MINUTE, now);
    if (end - start < 5 * MINUTE) return;
    openSheet({ mode: "add", startedAt: start, endedAt: end });
  };

  const hourLabel = new Intl.DateTimeFormat(i18n.language, { hour: "numeric" });

  return (
    <div
      ref={scrollRef}
      className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain pr-2"
    >
      <div
        ref={gridRef}
        className="relative"
        style={{ height: 24 * HOUR_PX + 12 }}
        onDoubleClick={onDoubleClick}
        aria-label={t("calendar.timeline")}
        role="group"
      >
        {Array.from({ length: 24 }, (_, h) => (
          <div
            key={h}
            className="pointer-events-none absolute right-0 left-0"
            style={{ top: h * HOUR_PX }}
          >
            <span
              className="absolute -translate-y-1/2 font-mono text-[10px] text-3 tabular-nums"
              style={{ left: 0, width: GUTTER - 10, textAlign: "right" }}
            >
              {h === 0 ? "" : hourLabel.format(new Date(day).setHours(h, 0, 0, 0))}
            </span>
            <div className="absolute right-0 border-t border-line/60" style={{ left: GUTTER }} />
          </div>
        ))}

        {placed.map((p) =>
          p.item.live ? (
            <LiveBlock key={p.item.id} placed={p as Placed<Item>} span={p.item.live} />
          ) : (
            <SessionBlock
              key={p.item.id}
              placed={p as Placed<Item>}
              session={p.item.session!}
              day={day}
              dayEnd={dayEnd}
              now={now}
              selected={sheet?.mode === "edit" && sheet.id === p.item.id}
            />
          ),
        )}

        {isToday && (
          <NowLine
            top={((now - day) / HOUR) * HOUR_PX}
            label={formatTimeOfDay(now, i18n.language)}
          />
        )}
      </div>
    </div>
  );
}

function blockBox(p: Placed<Item>, top: number, height: number): React.CSSProperties {
  const width = `calc((100% - ${GUTTER + 4}px) / ${p.cols})`;
  return {
    top: top * HOUR_PX,
    height: Math.max(height * HOUR_PX - 1, 4),
    left: `calc(${GUTTER + 4}px + ${width} * ${p.col})`,
    width: `calc(${width} - 4px)`,
  };
}

function NowLine({ top, label }: { top: number; label: string }) {
  return (
    <div className="pointer-events-none absolute right-0 left-0 z-20" style={{ top }} aria-hidden>
      <span
        className="absolute -translate-y-1/2 rounded-full bg-[var(--now-line)] px-1.5 py-px font-mono text-[10px] font-medium whitespace-nowrap text-white tabular-nums"
        style={{ right: `calc(100% - ${GUTTER - 2}px)` }}
      >
        {label}
      </span>
      <div className="absolute right-0 h-px bg-[var(--now-line)]" style={{ left: GUTTER - 2 }} />
      <div
        className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--now-line)]"
        style={{ left: GUTTER }}
      />
    </div>
  );
}

function LiveBlock({ placed, span }: { placed: Placed<Item>; span: LiveSpan }) {
  const { t } = useTranslation();
  const categories = useTimerStore((s) => s.categories);
  const color =
    span.kind === "focus"
      ? (categoryById(categories, span.categoryId)?.hexColor ?? "var(--cat)")
      : "var(--brk)";
  const title =
    span.kind === "focus"
      ? span.intent || t("timer.noIntent")
      : t(span.kind === "long_break" ? "break.longTitle" : "break.title");
  return (
    <div
      className="hatch-live absolute z-10 overflow-hidden rounded-md border px-2 py-1 text-[12px] font-medium text-1"
      style={{
        ...blockBox(placed, placed.top, placed.height),
        ["--block" as string]: color,
        borderColor: color,
      }}
      aria-label={`${title} · ${t("calendar.inProgress")}`}
      role="img"
    >
      <span className="line-clamp-2">{title}</span>
    </div>
  );
}

type DragMode = "move" | "start" | "end";

interface SessionBlockProps {
  placed: Placed<Item>;
  session: StoredSession;
  day: number;
  dayEnd: number;
  now: number;
  selected: boolean;
}

function SessionBlock({ placed, session, day, dayEnd, now, selected }: SessionBlockProps) {
  const { t, i18n } = useTranslation();
  const categories = useTimerStore((s) => s.categories);
  const reschedule = useCalendarStore((s) => s.reschedule);
  const openSheet = useCalendarStore((s) => s.openSheet);
  const remove = useCalendarStore((s) => s.remove);
  const drag = useRef<{
    mode: DragMode;
    y: number;
    start: number;
    end: number;
    moved: boolean;
  } | null>(null);
  // A drag preview only applies to the times it started from; once the stored session
  // changes (saved, refreshed) it is ignored.
  const base = `${session.startedAt}-${session.endedAt}`;
  const [draft, setPreview] = useState<{ start: number; end: number; base: string } | null>(null);
  const preview = draft?.base === base ? draft : null;

  const isBreak = session.kind !== "focus";
  const cat = categoryById(categories, session.categoryId);
  const color = isBreak ? "var(--brk)" : (cat?.hexColor ?? "var(--text-3)");
  const start = preview?.start ?? session.startedAt;
  const end = preview?.end ?? session.endedAt;
  const top = (Math.max(start, day) - day) / HOUR;
  const height = (Math.min(end, dayEnd) - Math.max(start, day)) / HOUR;
  const px = height * HOUR_PX;
  const short = px < 34;
  const tiny = px < 15;
  const title = isBreak
    ? t(session.kind === "long_break" ? "break.longTitle" : "break.title")
    : session.intent || t("timer.noIntent");
  const range = `${formatTimeOfDay(start, i18n.language)} – ${formatTimeOfDay(end, i18n.language)}`;
  const duration = formatMinutes((isBreak ? end - start : session.focusSec * 1000) / MINUTE);
  const abandoned = session.result === "abandoned";

  const limit = Math.min(dayEnd, now);
  type DragState = NonNullable<typeof drag.current>;
  const compute = (d: DragState, dy: number, fine: boolean) => {
    const mode = d.mode;
    const delta = (dy / HOUR_PX) * HOUR;
    const step = fine ? MINUTE : SNAP;
    const minLen = fine ? MINUTE : 5 * MINUTE;
    const len = d.end - d.start;
    if (mode === "move") {
      let s = d.start + Math.round(delta / step) * step;
      s = Math.min(Math.max(s, day), limit - len);
      return { start: s, end: s + len };
    }
    if (mode === "start") {
      const s = Math.min(Math.max(snapTo(d.start + delta, step, day), day), d.end - minLen);
      return { start: s, end: d.end };
    }
    const e = Math.max(Math.min(snapTo(d.end + delta, step, day), limit), d.start + minLen);
    return { start: d.start, end: e };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const mode = (e.currentTarget.dataset.drag ?? "move") as DragMode;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic or already-released pointers can't be captured; dragging still works.
    }
    drag.current = {
      mode,
      y: e.clientY,
      start: session.startedAt,
      end: session.endedAt,
      moved: false,
    };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.abs(dy) < DRAG_THRESHOLD) return;
    d.moved = true;
    setPreview({ ...compute(d, dy, e.altKey), base });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) {
      openSheet({ mode: "edit", id: session.id });
      return;
    }
    const next = compute(d, e.clientY - d.y, e.altKey);
    void reschedule(session.id, next.start, next.end).then((ok) => !ok && setPreview(null));
  };
  const onPointerCancel = () => {
    drag.current = null;
    setPreview(null);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openSheet({ mode: "edit", id: session.id });
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      void remove(session.id);
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const step = (e.shiftKey ? MINUTE : SNAP) * (e.key === "ArrowUp" ? -1 : 1);
      const len = session.endedAt - session.startedAt;
      const s = Math.min(Math.max(session.startedAt + step, day), limit - len);
      void reschedule(session.id, s, s + len);
    }
  };

  const handle = "absolute right-0 left-0 z-10 h-1.5 cursor-ns-resize";
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${title}, ${range}, ${duration}`}
      title={`${title} · ${range} · ${duration}`}
      aria-pressed={selected}
      data-drag="move"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onKeyDown={onKeyDown}
      onDoubleClick={(e) => e.stopPropagation()}
      className={`group absolute z-10 cursor-grab touch-none overflow-hidden rounded-md text-left outline-none select-none active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-[color:var(--focus-ring)] ${
        selected ? "ring-2 ring-[color:var(--text-1)]" : ""
      } ${preview ? "z-30 shadow-[var(--shadow-popover)]" : ""} ${abandoned ? "opacity-50" : ""}`}
      style={{
        ...blockBox(placed, top, height),
        background: isBreak
          ? `color-mix(in oklch, ${color} 22%, var(--bg-panel))`
          : `color-mix(in oklch, ${color} 85%, transparent)`,
        border: abandoned ? `1px dashed ${color}` : undefined,
        color: isBreak ? "var(--text-2)" : "#fff",
      }}
    >
      {session.pauses.map((p) => (
        <div
          key={p.startedAt}
          aria-hidden
          className="pointer-events-none absolute right-0 left-0 bg-white/20"
          style={{
            top: ((p.startedAt - start) / HOUR) * HOUR_PX,
            height: Math.max(((p.endedAt - p.startedAt) / HOUR) * HOUR_PX, 1),
          }}
        />
      ))}
      <div
        data-drag="start"
        onPointerDown={onPointerDown}
        className={`${handle} top-0`}
        aria-hidden
      />
      {!tiny && (
        <div
          className={`relative flex h-full gap-1.5 px-2 ${short ? "items-center" : "flex-col justify-between py-1"}`}
        >
          <span
            className={`min-w-0 shrink-0 text-[12px] font-medium ${short ? "flex-1 truncate leading-none" : px < 52 ? "truncate leading-[16px]" : "line-clamp-2 leading-[16px]"}`}
          >
            {title}
          </span>
          <span
            className={`flex shrink-0 items-center gap-1 self-end font-mono text-[10px] tabular-nums ${isBreak ? "text-3" : "text-white/80"}`}
          >
            {session.notesMd.trim() && (
              <NotebookPen size={10} aria-label={t("calendar.hasNotes")} />
            )}
            {preview ? range : duration}
          </span>
        </div>
      )}
      <div
        data-drag="end"
        onPointerDown={onPointerDown}
        className={`${handle} bottom-0`}
        aria-hidden
      />
    </div>
  );
}
