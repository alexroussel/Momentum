import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useJournalStore } from "@/stores/journal";
import { useTimerStore } from "@/stores/timer";
import { applyFilters } from "./analytics";
import { NO_CATEGORY_COLOR } from "./format";

/** Filtered sessions plus category lookups shared by the journal columns. */
export function useJournalData() {
  const { t } = useTranslation();
  const sessions = useJournalStore((s) => s.sessions);
  const filters = useJournalStore((s) => s.filters);
  const matches = useJournalStore((s) => s.matches);
  const categories = useTimerStore((s) => s.categories);

  const filtered = useMemo(
    () => applyFilters(sessions, filters, matches),
    [sessions, filters, matches],
  );

  const lookups = useMemo(() => {
    const byId = new Map(categories.map((c) => [c.id, c]));
    return {
      colorOf: (id: string) => byId.get(id)?.hexColor ?? NO_CATEGORY_COLOR,
      nameOf: (id: string) => byId.get(id)?.title ?? t("calendar.noCategory"),
      /** Category ids in the user's order, then unknown / uncategorized last. */
      order: [...categories.map((c) => c.id), ""],
    };
  }, [categories, t]);

  return { filtered, categories, ...lookups };
}
