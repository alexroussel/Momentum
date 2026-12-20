import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { motion } from "framer-motion";
import { Trash2, X } from "lucide-react";
import { MINUTE, startOfDay } from "@/lib/date";
import { formatMinutes } from "@/lib/time";
import type { Mood, SessionKind } from "@/lib/ipc";
import { editOf, useCalendarStore, type Sheet } from "@/stores/calendar";
import { useTimerStore } from "@/stores/timer";
import { CategoryPicker } from "@/features/timer/CategoryPicker";
import { Caps } from "@/components/Caps";

const MOODS: { mood: Mood; emoji: string }[] = [
  { mood: "distracted", emoji: "😔" },
  { mood: "neutral", emoji: "😐" },
  { mood: "focused", emoji: "🤩" },
];

const pad = (n: number) => String(n).padStart(2, "0");
const toTimeInput = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
/** "HH:MM" on the calendar day of `dayStart`. */
const fromTimeInput = (dayStart: number, value: string) => {
  const [h, m] = value.split(":").map(Number);
  return new Date(dayStart).setHours(h ?? 0, m ?? 0, 0, 0);
};

interface Draft {
  kind: SessionKind;
  intent: string;
  categoryId: string | null;
  mood: Mood | null;
  notesMd: string;
  start: string;
  end: string;
  /** Local midnight of the day the times refer to. */
  dayStart: number;
}

/** Side sheet to edit a recorded session or add one by hand (DESIGN §4.2). */
export function SessionSheet({ sheet }: { sheet: Sheet }) {
  const { t } = useTranslation();
  const sessions = useCalendarStore((s) => s.sessions);
  const save = useCalendarStore((s) => s.save);
  const add = useCalendarStore((s) => s.add);
  const remove = useCalendarStore((s) => s.remove);
  const openSheet = useCalendarStore((s) => s.openSheet);
  const error = useCalendarStore((s) => s.error);
  const defaultCategory = useTimerStore((s) => s.draft.categoryId);
  const session = sheet.mode === "edit" ? sessions.find((s) => s.id === sheet.id) : undefined;
  const [catOpen, setCatOpen] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const firstRef = useRef<HTMLInputElement>(null);

  const initial = (): Draft => {
    if (session) {
      return {
        kind: session.kind,
        intent: session.intent,
        categoryId: session.categoryId ?? null,
        mood: session.mood ?? null,
        notesMd: session.notesMd,
        start: toTimeInput(session.startedAt),
        end: toTimeInput(session.endedAt),
        dayStart: startOfDay(session.startedAt),
      };
    }
    const range = sheet.mode === "add" ? sheet : { startedAt: Date.now(), endedAt: Date.now() };
    return {
      kind: "focus",
      intent: "",
      categoryId: defaultCategory,
      mood: null,
      notesMd: "",
      start: toTimeInput(range.startedAt),
      end: toTimeInput(range.endedAt),
      dayStart: startOfDay(range.startedAt),
    };
  };
  const [draft, setDraft] = useState<Draft>(initial);
  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));

  useEffect(() => {
    firstRef.current?.focus();
  }, []);

  // Untouched fields keep their exact (second-precise) times.
  const [orig] = useState(initial);
  const startedAt =
    session && draft.start === orig.start
      ? session.startedAt
      : fromTimeInput(draft.dayStart, draft.start);
  let endedAt =
    session && draft.end === orig.end ? session.endedAt : fromTimeInput(draft.dayStart, draft.end);
  // An end before the start means the session ran past midnight.
  if (endedAt <= startedAt) endedAt = new Date(endedAt).setDate(new Date(endedAt).getDate() + 1);
  const isBreak = draft.kind !== "focus";

  const submit = async () => {
    setLocalError(null);
    if (endedAt - startedAt < MINUTE) return setLocalError(t("calendar.errors.tooShort"));
    const edit = {
      intent: isBreak ? "" : draft.intent,
      categoryId: isBreak ? null : draft.categoryId,
      mood: isBreak ? null : draft.mood,
      notesMd: draft.notesMd,
      startedAt,
      endedAt,
    };
    const ok = session
      ? await save(session.id, { ...editOf(session), ...edit })
      : await add({ ...edit, kind: draft.kind });
    if (ok) openSheet(null);
  };

  if (sheet.mode === "edit" && !session) return null;

  const field = "flex flex-col gap-1.5";
  const input =
    "h-9 rounded-[var(--radius-input)] border border-line bg-card px-3 text-[14px] text-1 outline-none select-text focus:border-[color-mix(in_oklch,var(--cat)_55%,var(--border))]";

  return (
    <motion.div
      role="dialog"
      aria-modal="false"
      aria-label={session ? t("calendar.editSession") : t("calendar.addSession")}
      initial={{ x: 24, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: 24, opacity: 0 }}
      transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !catOpen) {
          e.stopPropagation();
          openSheet(null);
        }
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          void submit();
        }
      }}
      className="absolute inset-y-3 right-3 z-40 flex w-[min(320px,calc(100%-24px))] flex-col gap-4 overflow-y-auto rounded-[var(--radius-card)] border border-line bg-panel p-4 shadow-[var(--shadow-popover)]"
    >
      <div className="flex items-center justify-between">
        <h3 className="text-[15px] font-semibold">
          {session ? t("calendar.editSession") : t("calendar.addSession")}
        </h3>
        <button
          type="button"
          onClick={() => openSheet(null)}
          className="flex size-7 items-center justify-center rounded-md text-3 hover:bg-hover hover:text-1"
          aria-label={t("calendar.close")}
          title={t("calendar.close")}
        >
          <X size={15} />
        </button>
      </div>

      {!session && (
        <div
          role="radiogroup"
          aria-label={t("calendar.kind")}
          className="grid grid-cols-2 rounded-full border border-line bg-card p-0.5"
        >
          {(["focus", "break"] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={draft.kind === k}
              onClick={() => patch({ kind: k })}
              className={`h-7 rounded-full text-[13px] transition-colors ${draft.kind === k ? "bg-hover text-1" : "text-3 hover:text-1"}`}
            >
              {t(`calendar.kinds.${k}`)}
            </button>
          ))}
        </div>
      )}

      {!isBreak && (
        <>
          <label className={field}>
            <span className="label-mono">
              <Caps>{t("reflection.intention")}</Caps>
            </span>
            <input
              ref={firstRef}
              value={draft.intent}
              onChange={(e) => patch({ intent: e.target.value })}
              placeholder={t("timer.intentPlaceholder")}
              className={input}
            />
          </label>
          <div className={field}>
            <span className="label-mono">
              <Caps>{t("reflection.category")}</Caps>
            </span>
            <div>
              <CategoryPicker
                value={draft.categoryId}
                onChange={(id) => patch({ categoryId: id })}
                open={catOpen}
                onOpenChange={setCatOpen}
              />
            </div>
          </div>
        </>
      )}

      <div className="grid grid-cols-2 gap-3">
        <label className={field}>
          <span className="label-mono">
            <Caps>{t("calendar.start")}</Caps>
          </span>
          <input
            type="time"
            value={draft.start}
            onChange={(e) => patch({ start: e.target.value })}
            className={`${input} font-mono tabular-nums`}
            required
          />
        </label>
        <label className={field}>
          <span className="label-mono">
            <Caps>{t("calendar.end")}</Caps>
          </span>
          <input
            type="time"
            value={draft.end}
            onChange={(e) => patch({ end: e.target.value })}
            className={`${input} font-mono tabular-nums`}
            required
          />
        </label>
      </div>
      <p className="label-mono -mt-2">
        {t("calendar.duration", { duration: formatMinutes((endedAt - startedAt) / MINUTE) })}
        {session &&
          session.pauseSec > 0 &&
          ` · ${t("calendar.paused", { duration: formatMinutes(session.pauseSec / 60) })}`}
      </p>

      {!isBreak && (
        <div className={field}>
          <span className="label-mono">
            <Caps>{t("calendar.mood")}</Caps>
          </span>
          <div role="radiogroup" aria-label={t("calendar.mood")} className="grid grid-cols-3 gap-2">
            {MOODS.map((m) => {
              const on = draft.mood === m.mood;
              return (
                <button
                  key={m.mood}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={t(`reflection.moods.${m.mood}`)}
                  title={t(`reflection.moods.${m.mood}`)}
                  onClick={() => patch({ mood: on ? null : m.mood })}
                  className={`flex h-10 items-center justify-center rounded-lg border text-[20px] transition-colors ${
                    on
                      ? "border-[color:var(--cat)] bg-[color:var(--cat-soft)]"
                      : "border-line bg-card hover:bg-hover"
                  }`}
                >
                  {m.emoji}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <label className={field}>
        <span className="label-mono">
          <Caps>{t("calendar.notes")}</Caps>
        </span>
        <textarea
          value={draft.notesMd}
          onChange={(e) => patch({ notesMd: e.target.value })}
          rows={4}
          placeholder={t("reflection.notesPlaceholder")}
          className={`${input} h-auto resize-none py-2 leading-[20px]`}
        />
      </label>

      {(localError || error) && (
        <p role="alert" className="text-[12px] text-[color:var(--now-text)]">
          {localError ?? error}
        </p>
      )}

      <div className="mt-auto flex items-center gap-2 pt-1">
        {session && (
          <button
            type="button"
            onClick={() => void remove(session.id)}
            className="flex size-9 items-center justify-center rounded-full border border-line text-3 hover:bg-hover hover:text-[color:var(--now-text)]"
            aria-label={t("calendar.delete")}
            title={t("calendar.delete")}
          >
            <Trash2 size={15} />
          </button>
        )}
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => openSheet(null)}
          className="h-9 rounded-full px-4 text-[13px] text-2 hover:bg-hover hover:text-1"
        >
          {t("calendar.cancel")}
        </button>
        <button
          type="button"
          onClick={() => void submit()}
          className="h-9 rounded-full bg-[var(--cat-fill)] px-4 text-[13px] font-medium text-[color:var(--on-cat)]"
        >
          {session ? t("calendar.save") : t("calendar.add")}
        </button>
      </div>
    </motion.div>
  );
}
