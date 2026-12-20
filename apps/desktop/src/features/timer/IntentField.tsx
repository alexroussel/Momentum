import { forwardRef, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckSquare, History } from "lucide-react";
import { ipc, type IntentSuggestion, type Task } from "@/lib/ipc";
import { categoryById, useTimerStore } from "@/stores/timer";
import { Caps } from "@/components/Caps";

interface Props {
  value: string;
  categoryId: string | null;
  onChange: (intent: string) => void;
  /** A suggestion was accepted (may switch category). */
  onAccept: (s: IntentSuggestion) => void;
  /** A task from a connected to-do source was picked (DESIGN §6.6). */
  onAcceptTask: (task: Task) => void;
  onSubmit: () => void;
}

type Item = { kind: "history"; s: IntentSuggestion } | { kind: "task"; task: Task };

/**
 * Auto-growing intention field with history suggestions.
 * Tab accepts the highlighted suggestion, Enter starts, ↑/↓ navigate, Esc closes.
 */
export const IntentField = forwardRef<HTMLTextAreaElement, Props>(function IntentField(
  { value, categoryId, onChange, onAccept, onAcceptTask, onSubmit },
  forwardedRef,
) {
  const { t } = useTranslation();
  const categories = useTimerStore((s) => s.categories);
  const [suggestions, setSuggestions] = useState<Item[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const localRef = useRef<HTMLTextAreaElement | null>(null);

  const setRef = (el: HTMLTextAreaElement | null) => {
    localRef.current = el;
    if (typeof forwardedRef === "function") forwardedRef(el);
    else if (forwardedRef) forwardedRef.current = el;
  };

  useEffect(() => {
    let cancelled = false;
    const id = setTimeout(() => {
      void Promise.all([
        ipc.intentSuggestions(value, null).catch(() => [] as IntentSuggestion[]),
        ipc.taskSuggestions(value).catch(() => [] as Task[]),
      ]).then(([list, tasks]) => {
        if (cancelled) return;
        // Prefer the current category, hide an exact match of what's typed.
        const history = list
          .filter((s) => s.intent !== value.trim())
          .sort((a, b) => Number(b.categoryId === categoryId) - Number(a.categoryId === categoryId))
          .slice(0, tasks.length ? 3 : 5)
          .map((s): Item => ({ kind: "history", s }));
        const open = tasks
          .filter((task) => task.title !== value.trim())
          .slice(0, 7 - history.length)
          .map((task): Item => ({ kind: "task", task }));
        setSuggestions([...history, ...open]);
        setActive(0);
      });
    }, 80);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [value, categoryId]);

  // Grow with the content; re-measure when the width changes (wrapping depends on it).
  useLayoutEffect(() => {
    const el = localRef.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "0px";
      const border = el.offsetHeight - el.clientHeight;
      el.style.height = `${el.scrollHeight + border}px`;
    };
    fit();
    let lastWidth = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== lastWidth) {
        lastWidth = el.clientWidth;
        fit();
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [value]);

  const showList = open && suggestions.length > 0;
  const accept = (item: Item) =>
    item.kind === "history" ? onAccept(item.s) : onAcceptTask(item.task);

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      setOpen(false);
      onSubmit();
    } else if (e.key === "Tab" && !e.shiftKey && showList) {
      e.preventDefault();
      accept(suggestions[active]!);
      setOpen(false);
    } else if (e.key === "ArrowDown" && showList) {
      e.preventDefault();
      setActive((a) => (a + 1) % suggestions.length);
    } else if (e.key === "ArrowUp" && showList) {
      e.preventDefault();
      setActive((a) => (a - 1 + suggestions.length) % suggestions.length);
    } else if (e.key === "Escape" && showList) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div className="relative w-full">
      <textarea
        ref={setRef}
        rows={1}
        value={value}
        placeholder={t("timer.intentPlaceholder")}
        aria-label={t("timer.intentLabel")}
        aria-autocomplete="list"
        aria-controls={showList ? "intent-suggestions" : undefined}
        onChange={(e) => {
          onChange(e.target.value.replace(/\n/g, " "));
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={onKeyDown}
        className="block w-full resize-none overflow-hidden rounded-[var(--radius-input)] border border-line bg-card px-4 py-3 text-center text-[15px] leading-[22px] text-1 transition-colors outline-none select-text placeholder:text-3 focus:border-[color:var(--focus-ring)]"
      />
      {showList && (
        <div
          id="intent-suggestions"
          role="listbox"
          aria-label={t("timer.intentLabel")}
          className="absolute top-full right-0 left-0 z-40 mt-1.5 overflow-hidden rounded-[var(--radius-popover)] border border-line bg-panel p-1 shadow-[var(--shadow-popover)]"
        >
          {suggestions.map((item, i) => {
            const cat =
              item.kind === "history" ? categoryById(categories, item.s.categoryId) : null;
            return (
              <div
                key={item.kind === "history" ? `h:${item.s.intent}` : `t:${item.task.reference}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  accept(item);
                  setOpen(false);
                }}
                onMouseEnter={() => setActive(i)}
                className={`flex h-8 cursor-pointer items-center gap-2 rounded-md px-2.5 text-[13px] ${
                  i === active ? "bg-hover text-1" : "text-2"
                }`}
              >
                {item.kind === "history" ? (
                  <History size={13} className="shrink-0 text-3" />
                ) : (
                  <CheckSquare size={13} className="shrink-0 text-3" />
                )}
                <span className="flex-1 truncate">
                  {item.kind === "history" ? item.s.intent : item.task.title}
                </span>
                {cat && (
                  <span
                    className={`flex shrink-0 items-center gap-1.5 text-[12px] ${i === active ? "text-2" : "text-3"}`}
                  >
                    <span className="size-2 rounded-full" style={{ background: cat.hexColor }} />
                    <span className="max-w-24 truncate">{cat.title}</span>
                  </span>
                )}
                {item.kind === "task" && (
                  <span
                    className={`max-w-36 shrink-0 truncate text-[12px] ${i === active ? "text-2" : "text-3"}`}
                    title={item.task.context}
                  >
                    {t(`timer.taskSource.${item.task.source}`)}
                    {item.task.context ? ` · ${item.task.context}` : ""}
                  </span>
                )}
              </div>
            );
          })}
          <p className="label-mono px-2.5 pt-1.5 pb-1 !text-[10px]">
            <Caps>{t("timer.suggestionsHint")}</Caps>
          </p>
        </div>
      )}
    </div>
  );
});
