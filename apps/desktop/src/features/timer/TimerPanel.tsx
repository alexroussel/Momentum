import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { onColor } from "@/lib/onColor";
import { categoryById, useTimerStore } from "@/stores/timer";
import { BreathingView } from "./BreathingView";
import { IdleView } from "./IdleView";
import { ReflectionView } from "./ReflectionView";
import { SessionView } from "./SessionView";
import { UndoToast } from "./UndoToast";
import { TimerAnnouncer } from "./TimerAnnouncer";
import { useTimerShortcuts } from "./useTimerShortcuts";

type View = "idle" | "breathing" | "session" | "reflection";

/** Left panel: the timer in all its phases (docs/DESIGN.md §4.1). */
export function TimerPanel() {
  const { t } = useTranslation();
  const ready = useTimerStore((s) => s.ready);
  const snapshot = useTimerStore((s) => s.snapshot);
  const categories = useTimerStore((s) => s.categories);
  const draftCategory = useTimerStore((s) => s.draft.categoryId);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const reduced = useReducedMotion();

  useTimerShortcuts({ openCategories: () => setCategoryOpen(true) });

  const phase = snapshot?.phase ?? "idle";
  const effective = phase === "paused" ? (snapshot?.pausedFrom ?? "focus") : phase;
  const view: View =
    phase === "idle"
      ? "idle"
      : phase === "breathing"
        ? "breathing"
        : phase === "reflection"
          ? "reflection"
          : "session";

  // The whole UI is tinted with the active category (DESIGN §1.2).
  const catId = view === "idle" ? draftCategory : (snapshot?.run?.categoryId ?? draftCategory);
  const color = categoryById(categories, catId)?.hexColor ?? "#E5484D";
  const background =
    effective === "focusOvertime"
      ? "var(--overtime-bg)"
      : effective === "breakOvertime"
        ? "var(--brk-overtime-bg)"
        : "transparent";

  useEffect(() => {
    // Expose the tint to portals (popovers, menus) rendered outside this subtree.
    const root = document.documentElement.style;
    const on = onColor(color);
    root.setProperty("--cat", color);
    root.setProperty("--cat-fill", on.fill);
    root.setProperty("--on-cat", on.text);
  }, [color]);

  if (!ready || !snapshot) return <div className="flex-1" />;

  return (
    <section
      aria-label={t("timer.panel")}
      className="relative flex flex-1 items-start justify-center overflow-y-auto px-6 pt-2 pb-6"
      style={{ background, transition: "background-color 2s var(--ease-in-out)" }}
    >
      <TimerAnnouncer snapshot={snapshot} />
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={view}
          className="flex w-full justify-center py-2"
          initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
          transition={{ duration: 0.32, ease: [0.2, 0.8, 0.2, 1] }}
        >
          {view === "idle" && (
            <IdleView categoryOpen={categoryOpen} setCategoryOpen={setCategoryOpen} />
          )}
          {view === "breathing" && <BreathingView snapshot={snapshot} />}
          {view === "session" && <SessionView snapshot={snapshot} />}
          {view === "reflection" && <ReflectionView snapshot={snapshot} />}
        </motion.div>
      </AnimatePresence>
      <UndoToast />
    </section>
  );
}
