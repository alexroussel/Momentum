import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { NotebookPen } from "lucide-react";
import { addDays, HOUR, MINUTE, snapTo } from "@/lib/date";
import { onColor } from "@/lib/onColor";
import { formatMinutes, formatTimeOfDay } from "@/lib/time";
import { ipc, type ExternalEvent, type StoredSession } from "@/lib/ipc";
import { useCalendarStore } from "@/stores/calendar";
import { categoryById, useTimerStore } from "@/stores/timer";
import { hourHeight, layoutDay, ZOOM_MARGIN, type Placed, type Span } from "./dayModel";

/** Width of the hour labels; fits the "now" tag in 12 h format ("12:07 PM"). */
const GUTTER = 68;
const SNAP = 15 * MINUTE;
const DRAG_THRESHOLD = 4;

type LiveSpan = Span & { kind: string; intent: string; categoryId: string | null };
type Item = Span & { session?: StoredSession; live?: LiveSpan; external?: ExternalEvent };

interface Props {
  now: number;
  live: LiveSpan | null;
}

/** Vertical 24 h timeline of the selected day (DESIGN §4.2). */
export function Timeline({ now, live }: Props) {
  const { t, i18n } = useTranslation();
  const day = useCalendarStore((s) => s.day);
  const sessions = useCalendarStore((s) => s.sessions);
  const external = useCalendarStore((s) => s.external);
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
  const dayEvents = external.filter(
    (e) => e.start !== null && e.end !== null && e.end > day && e.start < dayEnd,
  );
  const allDay = dayEvents.filter((e) => e.allDay);
  for (const e of dayEvents) {
    if (!e.allDay) items.push({ id: `ext:${e.id}`, start: e.start!, end: e.end!, external: e });
  }
  const placed = layoutDay(items, day, dayEnd);

  // The zoom follows the day's sessions: the shortest stays readable and, when it can, the
  // first to the last fit the view (ADR-061).
  const [viewport, setViewport] = useState(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewport(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const spans = placed
    .filter((p) => !p.item.external)
    .map((p) => ({
      id: p.item.id,
      start: day + p.top * HOUR,
      end: day + (p.top + p.height) * HOUR,
    }));
  const hourPx = hourHeight(spans, viewport);
  const first = spans.length ? Math.min(...spans.map((s) => s.start)) : null;
  const last = spans.length ? Math.max(...spans.map((s) => s.end)) : null;

  // The view frames the day's sessions (see below) until the user scrolls it themself; after
  // that, a new zoom keeps the middle of the view where it was.
  const touched = useRef(false);
  const framed = useRef<{ day: number; hourPx: number } | null>(null);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    // Wait for the view's height: the zoom depends on it.
    if (!el || viewport === 0) return;
    const height = el.clientHeight;
    const prev = framed.current;
    framed.current = { day, hourPx };
    if (prev?.day !== day) touched.current = false;
    if (touched.current) {
      if (prev && prev.hourPx !== hourPx) {
        const middle = (el.scrollTop + height / 2) / prev.hourPx;
        el.scrollTop = middle * hourPx - height / 2;
      }
      return;
    }
    const y = (t: number) => ((t - day) / HOUR) * hourPx;
    if (first !== null && last !== null) {
      const top = y(first - ZOOM_MARGIN);
      const span = y(last + ZOOM_MARGIN) - top;
      // Center the sessions when they fit; otherwise today shows the current time, another day
      // starts at its first session.
      let scroll =
        span <= height ? top - (height - span) / 2 : isToday ? y(now) - height * 0.6 : top;
      if (span > height && isToday) {
        // Don't cut a session's title off at the top: move up to its start when the current
        // time stays in view.
        const cut = spans.find((s) => y(s.start) < scroll && y(s.end) > scroll);
        const up = cut ? y(cut.start) - 8 : scroll;
        if (y(now) < up + height - 24) scroll = up;
      }
      el.scrollTop = Math.max(0, scroll);
    } else {
      el.scrollTop = Math.max(0, isToday ? y(now) - height * 0.6 : y(day + 8 * HOUR));
    }
    // Framing follows the day, the zoom and the sessions arriving, not every refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, hourPx, viewport > 0, spans.length]);
  const onUserScroll = () => {
    touched.current = true;
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const grid = gridRef.current;
    if (!grid || e.target !== e.currentTarget) return;
    const y = e.clientY - grid.getBoundingClientRect().top;
    const start = Math.floor(((y / hourPx) * HOUR) / SNAP) * SNAP + day;
    const end = Math.min(start + 25 * MINUTE, now);
    if (end - start < 5 * MINUTE) return;
    openSheet({ mode: "add", startedAt: start, endedAt: end });
  };

  const hourLabel = new Intl.DateTimeFormat(i18n.language, { hour: "numeric" });

  return (
    <>
      {allDay.length > 0 && (
        <ul
          aria-label={t("calendar.allDay")}
          className="flex flex-wrap gap-1 pb-2"
          style={{ paddingLeft: GUTTER + 4 }}
        >
          {allDay.map((e) => (
            <li
              key={e.id}
              title={e.title}
              className="max-w-48 truncate rounded px-1.5 py-0.5 text-[11px] text-2"
              style={{
                background: `color-mix(in oklch, ${e.color ?? "var(--text-3)"} 14%, var(--bg-panel))`,
              }}
            >
              {e.title}
            </li>
          ))}
        </ul>
      )}
      <div
        ref={scrollRef}
        className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain pr-2"
        onWheel={onUserScroll}
        onTouchMove={onUserScroll}
        onPointerDown={onUserScroll}
        onKeyDown={onUserScroll}
      >
        <div
          ref={gridRef}
          className="relative"
          style={{ height: 24 * hourPx + 12 }}
          onDoubleClick={onDoubleClick}
          aria-label={t("calendar.timeline")}
          role="group"
        >
          {Array.from({ length: 24 }, (_, h) => (
            <div
              key={h}
              className="pointer-events-none absolute right-0 left-0"
              style={{ top: h * hourPx }}
            >
              <span
                className="absolute -translate-y-1/2 font-mono text-[10px] text-3 tabular-nums"
                style={{ left: 0, width: GUTTER - 10, textAlign: "right" }}
              >
                {h === 0 ? "" : hourLabel.format(new Date(day).setHours(h, 0, 0, 0))}
              </span>
              <div className="absolute right-0 border-t border-line/60" style={{ left: GUTTER }} />
              {hourPx >= 96 && (
                <div
                  className="absolute right-0 border-t border-dashed border-line/60"
                  style={{ left: GUTTER, top: hourPx / 2 }}
                />
              )}
            </div>
          ))}

          {placed.map((p) =>
            p.item.live ? (
              <LiveBlock
                key={p.item.id}
                placed={p as Placed<Item>}
                span={p.item.live}
                hourPx={hourPx}
              />
            ) : p.item.external ? (
              <ExternalBlock
                key={p.item.id}
                placed={p as Placed<Item>}
                event={p.item.external}
                day={day}
                dayEnd={dayEnd}
                now={now}
                hourPx={hourPx}
              />
            ) : (
              <SessionBlock
                key={p.item.id}
                placed={p as Placed<Item>}
                session={p.item.session!}
                day={day}
                dayEnd={dayEnd}
                now={now}
                selected={sheet?.mode === "edit" && sheet.id === p.item.id}
                hourPx={hourPx}
              />
            ),
          )}

          {isToday && (
            <NowLine
              top={((now - day) / HOUR) * hourPx}
              label={formatTimeOfDay(now, i18n.language)}
            />
          )}
        </div>
      </div>
    </>
  );
}

/**
 * An event of a subscribed calendar: muted, read-only. Clicking it offers to start a focus
 * session for the rest of the slot (DESIGN §6.3).
 */
function ExternalBlock({
  placed,
  event,
  day,
  dayEnd,
  now,
  hourPx,
}: {
  placed: Placed<Item>;
  event: ExternalEvent;
  day: number;
  dayEnd: number;
  now: number;
  hourPx: number;
}) {
  const { t, i18n } = useTranslation();
  const idle = useTimerStore((s) => s.snapshot?.phase === "idle");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = event.start!;
  const end = event.end!;
  const top = (Math.max(start, day) - day) / HOUR;
  const height = (Math.min(end, dayEnd) - Math.max(start, day)) / HOUR;
  const color = event.color ?? "var(--text-3)";
  const range = `${formatTimeOfDay(start, i18n.language)} – ${formatTimeOfDay(end, i18n.language)}`;
  const minutes = Math.min(240, Math.round((end - Math.max(now, start)) / MINUTE));
  const canStart = idle && minutes >= 1;
  return (
    <div className="absolute z-[5]" style={blockBox(placed, top, height, hourPx)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        onDoubleClick={(e) => e.stopPropagation()}
        aria-expanded={open}
        aria-label={`${event.title}, ${range}`}
        title={[event.title, range, event.location].filter(Boolean).join(" · ")}
        className="h-full w-full overflow-hidden rounded-md border border-dashed px-2 py-0.5 text-left text-[11px] text-2 outline-none focus-visible:ring-[2px] focus-visible:ring-[color:var(--focus-ring)]"
        style={{
          borderColor: `color-mix(in oklch, ${color} 55%, transparent)`,
          background: `color-mix(in oklch, ${color} 12%, var(--bg-panel))`,
        }}
      >
        <span className="line-clamp-2">{event.title || t("calendar.busy")}</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={event.title}
          className="absolute top-full left-0 z-40 mt-1 w-60 rounded-[var(--radius-popover)] border border-line bg-panel p-3 shadow-[var(--shadow-popover)]"
        >
          <p className="truncate text-[13px] font-medium text-1">{event.title}</p>
          <p className="pb-2 font-mono text-[11px] text-3 tabular-nums">{range}</p>
          <button
            type="button"
            disabled={!canStart}
            onClick={() =>
              ipc.performAction({ type: "start", intent: event.title, durationMin: minutes }).then(
                () => setOpen(false),
                (e) => setError(String(e)),
              )
            }
            className="h-8 w-full rounded-lg bg-[color:var(--cat-fill)] px-3 text-xs font-medium text-[color:var(--on-cat)] disabled:opacity-40"
          >
            {t("calendar.startOnSlot", { minutes })}
          </button>
          {!canStart && (
            <p className="pt-1.5 text-[11px] text-3">
              {t(idle ? "calendar.slotOver" : "calendar.sessionRunning")}
            </p>
          )}
          {error && (
            <p role="alert" className="pt-1.5 text-[11px] text-[color:var(--bad)]">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function blockBox(
  p: Placed<Item>,
  top: number,
  height: number,
  hourPx: number,
): React.CSSProperties {
  const width = `calc((100% - ${GUTTER + 4}px) / ${p.cols})`;
  return {
    top: top * hourPx,
    height: Math.max(height * hourPx - 1, 4),
    left: `calc(${GUTTER + 4}px + ${width} * ${p.col})`,
    width: `calc(${width} - 4px)`,
  };
}

function NowLine({ top, label }: { top: number; label: string }) {
  return (
    <div className="pointer-events-none absolute right-0 left-0 z-20" style={{ top }} aria-hidden>
      <span
        className="absolute -translate-y-1/2 rounded-full bg-[var(--now-fill)] px-1.5 py-px font-mono text-[10px] font-medium whitespace-nowrap text-white tabular-nums"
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

function LiveBlock({
  placed,
  span,
  hourPx,
}: {
  placed: Placed<Item>;
  span: LiveSpan;
  hourPx: number;
}) {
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
        ...blockBox(placed, placed.top, placed.height, hourPx),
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
  hourPx: number;
}

function SessionBlock({ placed, session, day, dayEnd, now, selected, hourPx }: SessionBlockProps) {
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
  // Text on the category color reaches AA whatever the color (lib/onColor.ts).
  const on = !isBreak && cat ? onColor(cat.hexColor) : null;
  const start = preview?.start ?? session.startedAt;
  const end = preview?.end ?? session.endedAt;
  const top = (Math.max(start, day) - day) / HOUR;
  const height = (Math.min(end, dayEnd) - Math.max(start, day)) / HOUR;
  const px = height * hourPx;
  const short = px < 34;
  const tiny = px < 15;
  const title = isBreak
    ? t(session.kind === "long_break" ? "break.longTitle" : "break.title")
    : session.intent || t("timer.noIntent");
  const range = `${formatTimeOfDay(start, i18n.language)} – ${formatTimeOfDay(end, i18n.language)}`;
  const duration = formatMinutes((isBreak ? end - start : session.focusSec * 1000) / MINUTE);
  // Said after the times, not between the title and the duration where the icon sits.
  const notes = session.notesMd.trim() ? `, ${t("calendar.hasNotes")}` : "";
  const abandoned = session.result === "abandoned";

  const limit = Math.min(dayEnd, now);
  type DragState = NonNullable<typeof drag.current>;
  const compute = (d: DragState, dy: number, fine: boolean) => {
    const mode = d.mode;
    const delta = (dy / hourPx) * HOUR;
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
      title={`${title} · ${range} · ${duration}`}
      aria-pressed={selected}
      data-drag="move"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onKeyDown={onKeyDown}
      onDoubleClick={(e) => e.stopPropagation()}
      className={`group absolute z-10 cursor-grab touch-none overflow-clip rounded-md text-left outline-none select-none active:cursor-grabbing focus-visible:ring-[2px] focus-visible:ring-[color:var(--focus-ring)] ${
        selected ? "ring-[2px] ring-[color:var(--text-1)]" : ""
      } ${preview ? "z-30 shadow-[var(--shadow-popover)]" : ""} ${abandoned ? "opacity-50" : ""}`}
      style={{
        ...blockBox(placed, top, height, hourPx),
        background: isBreak
          ? `color-mix(in oklch, ${color} 22%, var(--bg-panel))`
          : (on?.fill ?? `color-mix(in oklch, ${color} 85%, transparent)`),
        border: abandoned ? `1px dashed ${color}` : undefined,
        color: isBreak ? "var(--text-2)" : (on?.text ?? "#fff"),
      }}
    >
      {session.pauses.map((p) => (
        <div
          key={p.startedAt}
          aria-hidden
          className="pointer-events-none absolute right-0 left-0 bg-white/20"
          style={{
            top: ((p.startedAt - start) / HOUR) * hourPx,
            height: Math.max(((p.endedAt - p.startedAt) / HOUR) * hourPx, 1),
          }}
        />
      ))}
      <div
        data-drag="start"
        onPointerDown={onPointerDown}
        className={`${handle} top-0`}
        aria-hidden
      />
      {/* The name is what the block shows (title, duration) then its times, for voice control. */}
      {tiny ? (
        <span className="sr-only">{`${title} ${duration}, ${range}${notes}`}</span>
      ) : (
        // Title and duration share the first line's baseline, whatever the block's height. On a
        // tall block they stick to the top of the view while the block's start is scrolled off
        // (the block clips rather than hides its overflow, so it isn't the sticky's scroller).
        <div className={`relative flex h-full px-2 ${short ? "items-center" : "items-start py-1"}`}>
          <div
            className={`flex min-w-0 flex-1 items-baseline gap-1.5 ${short ? "" : "sticky top-1"}`}
          >
            <span
              className={`min-w-0 flex-1 text-[12px] leading-[16px] font-medium ${px < 52 ? "truncate" : "line-clamp-2"}`}
            >
              {title}
            </span>{" "}
            <span
              className={`shrink-0 font-mono text-[10px] leading-[16px] whitespace-nowrap tabular-nums ${isBreak ? "text-2" : ""}`}
            >
              {session.notesMd.trim() && (
                <NotebookPen size={10} className="mr-1 inline-block align-[-1px]" aria-hidden />
              )}
              {preview ? range : duration}
            </span>
            <span className="sr-only">
              , {range}
              {notes}
            </span>
          </div>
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
