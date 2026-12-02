import { AnimatePresence, motion } from "framer-motion";
import { useTranslation } from "react-i18next";
import { useTimerStore } from "@/stores/timer";
import { useNow } from "@/hooks/useNow";

/** "Session abandoned · Undo" with a draining bar for the 5-second undo window. */
export function UndoToast() {
  const { t } = useTranslation();
  const expiresAt = useTimerStore((s) => s.snapshot?.undoExpiresAt ?? null);
  const send = useTimerStore((s) => s.send);
  const now = useNow(expiresAt != null);
  const left = expiresAt != null ? Math.max(0, expiresAt - now) : 0;
  const visible = expiresAt != null && left > 0;

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          role="status"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 12 }}
          transition={{ duration: 0.2 }}
          className="absolute bottom-16 left-1/2 z-40 w-72 -translate-x-1/2 overflow-hidden rounded-xl border border-line bg-panel shadow-[var(--shadow-popover)]"
        >
          <div className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
            <span className="flex-1 text-2">{t("timer.abandoned")}</span>
            <button
              type="button"
              onClick={() => void send({ type: "undo" })}
              className="font-medium text-[color:var(--cat)] hover:underline"
            >
              {t("timer.undo")}
            </button>
            <kbd className="label-mono">Ctrl+Z</kbd>
          </div>
          <div
            className="h-0.5 bg-[var(--cat)]"
            style={{ width: `${(left / 5000) * 100}%`, transition: "width 100ms linear" }}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
