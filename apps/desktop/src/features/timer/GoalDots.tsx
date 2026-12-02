import { motion } from "framer-motion";
import { useTranslation } from "react-i18next";

/** Daily goal: "● ● ● ○ ○ ○ ○ ○", newly filled dots pop in. Extra sessions add dots. */
export function GoalDots({ done, goal }: { done: number; goal: number }) {
  const { t } = useTranslation();
  const total = Math.max(goal, done);
  if (total === 0) return <div className="h-2" />;
  return (
    <div
      className="flex h-2 items-center gap-2"
      role="img"
      aria-label={t("timer.goal", { done, goal })}
      title={t("timer.goal", { done, goal })}
    >
      {Array.from({ length: total }, (_, i) => {
        const filled = i < done;
        return (
          <motion.span
            key={`${i}-${filled}`}
            className="size-2 rounded-full"
            initial={filled ? { scale: 0.6 } : false}
            animate={filled ? { scale: [0.6, 1.15, 1] } : { scale: 1 }}
            transition={{ duration: 0.4, ease: [0.2, 0.8, 0.2, 1] }}
            style={{ background: filled ? "var(--cat)" : "var(--bg-hover)" }}
          />
        );
      })}
    </div>
  );
}
