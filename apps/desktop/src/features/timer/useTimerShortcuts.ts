import { useEffect } from "react";
import { useJournalStore } from "@/stores/journal";
import { useSettingsStore } from "@/stores/settings";
import { useTimerStore } from "@/stores/timer";

function isTextTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el?.closest?.("input, textarea, select, [contenteditable='true']");
}

function inOpenMenu(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el?.closest?.("[role='menu'], [role='listbox'], [role='dialog']");
}

/**
 * In-window keyboard shortcuts so a full cycle works without a mouse:
 *  - idle: Enter start · Ctrl/⌘+K categories · typing focuses the intention
 *  - breathing: Space/Enter skip · Esc abandon
 *  - focus: Space pause/resume · Enter finish · B break · Ctrl/⌘+Backspace abandon
 *  - break: Space pause/resume · Enter end break
 *  - anywhere: Ctrl/⌘+Z undo an abandon
 * The reflection screen handles its own keys (1/2/3, Ctrl+Enter, Enter on Validate).
 */
export function useTimerShortcuts({ openCategories }: { openCategories: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      // The journal covers the timer: Enter / Space / Esc belong to its own controls there.
      if (useJournalStore.getState().open || useSettingsStore.getState().open) return;
      const { snapshot, send, startFromDraft } = useTimerStore.getState();
      if (!snapshot) return;
      const mod = e.ctrlKey || e.metaKey;
      const text = isTextTarget(e.target);
      const menu = inOpenMenu(e.target);
      const phase = snapshot.phase;
      const effective = phase === "paused" ? (snapshot.pausedFrom ?? "focus") : phase;
      const isFocus = ["focus", "focusOvertime"].includes(effective);
      const isBreak = ["break", "breakOvertime"].includes(effective);
      const act = (fn: () => unknown) => {
        e.preventDefault();
        void fn();
      };

      if (mod && e.key.toLowerCase() === "z" && snapshot.undoExpiresAt != null && !text) {
        return act(() => send({ type: "undo" }));
      }

      if (phase === "idle") {
        if (mod && e.key.toLowerCase() === "k") return act(openCategories);
        if (!text && !menu && e.key === "Enter") return act(startFromDraft);
        // Start typing anywhere → goes to the intention field.
        if (!text && !menu && !mod && e.key.length === 1 && /\S/.test(e.key)) {
          const field = document.querySelector<HTMLTextAreaElement>(
            "textarea[aria-autocomplete='list']",
          );
          const dialFocused = (e.target as HTMLElement | null)?.getAttribute?.("role") === "slider";
          if (field && !dialFocused) field.focus();
        }
        return;
      }

      if (text || menu) return;

      if (phase === "breathing") {
        if (e.key === " " || e.key === "Enter") return act(() => send({ type: "skipBreathing" }));
        if (e.key === "Escape") return act(() => send({ type: "abandon" }));
        return;
      }

      if (isFocus) {
        if (e.key === " ")
          return act(() => send({ type: phase === "paused" ? "resume" : "pause" }));
        if (e.key === "Enter") return act(() => send({ type: "finish" }));
        if (e.key.toLowerCase() === "b" && !mod) return act(() => send({ type: "startBreak" }));
        if (mod && e.key === "Backspace") return act(() => send({ type: "abandon" }));
        return;
      }

      if (isBreak) {
        if (e.key === " ")
          return act(() => send({ type: phase === "paused" ? "resume" : "pause" }));
        if (e.key === "Enter") return act(() => send({ type: "endBreak" }));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openCategories]);
}
