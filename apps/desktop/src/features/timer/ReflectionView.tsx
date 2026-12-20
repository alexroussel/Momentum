import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy } from "lucide-react";
import { formatClock } from "@/lib/time";
import { useNow } from "@/hooks/useNow";
import { useJournalStore } from "@/stores/journal";
import { useSettingsStore } from "@/stores/settings";
import { useTimerStore } from "@/stores/timer";
import { ipc, type Mood, type TimerSnapshot } from "@/lib/ipc";
import { CategoryPicker } from "./CategoryPicker";
import { Caps } from "@/components/Caps";

const MOODS: { mood: Mood; emoji: string; arrow: string; key: string }[] = [
  { mood: "distracted", emoji: "😔", arrow: "↓", key: "1" },
  { mood: "neutral", emoji: "😐", arrow: "→", key: "2" },
  { mood: "focused", emoji: "🤩", arrow: "↑", key: "3" },
];

/** End of a focus session: mood, recap, notes, validate (auto after the configured delay). */
export function ReflectionView({ snapshot }: { snapshot: TimerSnapshot }) {
  const { t } = useTranslation();
  const send = useTimerStore((s) => s.send);
  const config = useTimerStore((s) => s.config);
  const run = snapshot.run!;
  const [mood, setMood] = useState<Mood | null>(null);
  const [notes, setNotes] = useState("");
  const [intent, setIntent] = useState(run.intent);
  const [categoryId, setCategoryId] = useState(run.categoryId);
  const [catOpen, setCatOpen] = useState(false);
  const [startBreak, setStartBreak] = useState(config?.autoStartBreak ?? false);
  const [copied, setCopied] = useState(false);
  const validateRef = useRef<HTMLButtonElement>(null);
  const now = useNow(false);

  const focusMin = Math.round(run.elapsedMs / 60_000);
  const pauseMin = Math.round(run.pausedMsClosed / 60_000);
  const left = snapshot.reflectionDeadline != null ? snapshot.reflectionDeadline - now : null;

  const validate = () =>
    void send({
      type: "validate",
      mood,
      notesMd: notes,
      intent: intent.trim() || null,
      categoryId,
      startBreak,
    });

  useEffect(() => {
    validateRef.current?.focus();
  }, []);

  // Notes passed with a `momentum://start?notes=` or CLI start prefill the reflection (once).
  useEffect(() => {
    let alive = true;
    void ipc
      .takePendingNotes(run.id)
      .then((n) => {
        if (alive && n) setNotes((cur) => cur || n);
      })
      .catch(() => {});
    // Using the site blocker's emergency unblock counts as a distracted session (ADR-046).
    void ipc
      .emergencyUsed(run.id)
      .then((used) => {
        if (alive && used) setMood((cur) => cur ?? "distracted");
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [run.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useJournalStore.getState().open || useSettingsStore.getState().open) return;
      const typing = (e.target as HTMLElement).closest("textarea, input");
      if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const m = MOODS.find((x) => x.key === e.key);
        if (m) {
          e.preventDefault();
          setMood((cur) => (cur === m.mood ? null : m.mood));
        } else if (e.key === "b" || e.key === "B") {
          e.preventDefault();
          setStartBreak((v) => !v);
        }
      }
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        validate();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="flex w-full max-w-[560px] flex-col items-center gap-6">
      <div className="text-center">
        <p className="text-[14px] text-2">{t("reflection.subtitle")}</p>
        <h1 className="mt-1 text-[26px] leading-[32px] font-semibold tracking-[-0.01em]">
          {t("reflection.title")}
        </h1>
      </div>

      <div
        role="radiogroup"
        aria-label={t("reflection.title")}
        className="grid w-full grid-cols-3 gap-3"
      >
        {MOODS.map((m) => {
          const selected = mood === m.mood;
          return (
            <button
              key={m.mood}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-keyshortcuts={m.key}
              onClick={() => setMood(selected ? null : m.mood)}
              className={`relative flex flex-col items-center gap-2 rounded-[var(--radius-card)] border px-3 py-5 transition-all ${
                selected
                  ? "border-[color:var(--cat)] bg-[color:var(--cat-soft)] shadow-[0_0_24px_var(--cat-glow)]"
                  : "border-line bg-card hover:bg-hover"
              }`}
            >
              <span className="text-[40px] leading-none" aria-hidden>
                {m.emoji}
              </span>
              <span className="text-[13px] font-medium">
                {t(`reflection.moods.${m.mood}`)}{" "}
                <span aria-hidden className="text-3">
                  {m.arrow}
                </span>
              </span>
              <kbd aria-hidden className="label-mono absolute top-2 right-2.5">
                {m.key}
              </kbd>
            </button>
          );
        })}
      </div>

      <div className="grid w-full grid-cols-[auto_auto_1fr] items-start gap-x-6 gap-y-1.5">
        <span className="label-mono">
          <Caps>{t("reflection.focusBreak")}</Caps>
        </span>
        <span className="label-mono">
          <Caps>{t("reflection.category")}</Caps>
        </span>
        <span className="label-mono">
          <Caps>{t("reflection.intention")}</Caps>
        </span>
        <span className="font-mono text-[15px] tabular-nums">
          {focusMin}m / {pauseMin}m
        </span>
        <CategoryPicker
          value={categoryId}
          onChange={setCategoryId}
          open={catOpen}
          onOpenChange={setCatOpen}
        />
        <input
          value={intent}
          onChange={(e) => setIntent(e.target.value)}
          aria-label={t("reflection.intention")}
          className="h-8 min-w-0 rounded-md border border-transparent bg-transparent px-1.5 text-[14px] text-1 outline-none select-text hover:border-line focus:border-line focus:bg-card"
        />
      </div>

      <div className="relative w-full">
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={t("reflection.notesPlaceholder")}
          aria-label={t("reflection.notesPlaceholder")}
          rows={4}
          className="block w-full resize-none rounded-[var(--radius-input)] border border-line bg-card px-4 py-3 text-[14px] leading-[21px] text-1 outline-none select-text placeholder:text-3 focus:border-[color-mix(in_oklch,var(--cat)_55%,var(--border))]"
        />
        <button
          type="button"
          disabled={!notes}
          onClick={() => {
            void navigator.clipboard?.writeText(notes);
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          }}
          className="absolute right-2 bottom-2 flex size-7 items-center justify-center rounded-md text-3 hover:bg-hover hover:text-1 disabled:opacity-0"
          aria-label={copied ? t("reflection.copied") : t("reflection.copy")}
          title={copied ? t("reflection.copied") : t("reflection.copy")}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </button>
      </div>

      <label className="flex cursor-pointer items-center gap-2 self-start text-[13px] text-2">
        <input
          type="checkbox"
          checked={startBreak}
          onChange={(e) => setStartBreak(e.target.checked)}
          aria-keyshortcuts="B"
          className="size-4 accent-[var(--cat)]"
        />
        {t("reflection.startBreakAfter")}
        <kbd aria-hidden className="label-mono">
          B
        </kbd>
      </label>

      <div className="flex flex-col items-center gap-2">
        <button ref={validateRef} type="button" className="btn-primary" onClick={validate}>
          <Caps>{t("reflection.validate")}</Caps>
        </button>
        {left != null && (
          <span className="label-mono">
            <Caps>
              {t("reflection.autoValidate", { time: formatClock(Math.max(0, left) + 999) })}
            </Caps>
          </span>
        )}
      </div>
    </div>
  );
}
