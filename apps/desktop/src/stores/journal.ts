import { create } from "zustand";
import { addDays, startOfDay } from "@/lib/date";
import { ipc, type StoredSession } from "@/lib/ipc";
import {
  EMPTY_FILTERS,
  periodOf,
  type Filters,
  type Granularity,
  type Range,
} from "@/features/journal/analytics";

/** How far back the journal loads history (periods column + previous-period deltas). */
const HISTORY_DAYS = 400;

export type DaysMode = "timeline" | "calendar";

interface JournalStore {
  open: boolean;
  granularity: Granularity;
  /** The selected week / month / day. */
  period: Range;
  /** A day opened from the days column (week / month granularity), or null for the report. */
  day: number | null;
  daysMode: DaysMode;
  filters: Filters;
  /** Ids matched by the full-text query, null without a query. */
  matches: Set<string> | null;
  sessions: StoredSession[];
  loadedFrom: number;
  locale: string;
  loading: boolean;
  /** Bumped by the "now" clock so "today" stays right across midnight. */
  now: number;

  setOpen: (open: boolean) => void;
  setLocale: (locale: string) => void;
  setGranularity: (g: Granularity) => void;
  selectPeriod: (range: Range) => void;
  selectDay: (day: number | null) => void;
  setDaysMode: (mode: DaysMode) => void;
  setFilters: (patch: Partial<Filters>) => void;
  resetFilters: () => void;
  refresh: () => Promise<void>;
}

let searchSeq = 0;
let loadSeq = 0;
let unlisten: (() => void) | null = null;

export const useJournalStore = create<JournalStore>((set, get) => ({
  open: false,
  granularity: "month",
  period: periodOf("month", Date.now(), "en"),
  day: null,
  daysMode: "timeline",
  filters: EMPTY_FILTERS,
  matches: null,
  sessions: [],
  loadedFrom: 0,
  locale: "en",
  loading: false,
  now: Date.now(),

  setOpen(open) {
    if (open === get().open) return;
    set({ open, now: Date.now() });
    if (open) {
      const { granularity, locale } = get();
      set({ period: periodOf(granularity, Date.now(), locale), day: null });
      void get().refresh();
      void ipc
        .onSessionsChanged(() => void get().refresh())
        .then((u) => {
          unlisten?.();
          unlisten = get().open ? u : (u(), null);
        });
    } else {
      unlisten?.();
      unlisten = null;
    }
  },

  setLocale(locale) {
    const { granularity, period } = get();
    set({ locale, period: periodOf(granularity, period.from, locale) });
  },

  setGranularity(granularity) {
    const { locale, day, period } = get();
    // Keep the user's place: the day they were looking at, else the current period's start.
    const anchor =
      day ?? (period.from <= Date.now() && Date.now() < period.to ? Date.now() : period.from);
    set({ granularity, period: periodOf(granularity, anchor, locale), day: null });
  },

  selectPeriod(period) {
    set({ period, day: null });
  },

  selectDay(day) {
    set({ day });
  },

  setDaysMode(daysMode) {
    set({ daysMode });
  },

  setFilters(patch) {
    const filters = { ...get().filters, ...patch };
    set({ filters });
    if ("query" in patch) {
      const query = filters.query.trim();
      const seq = ++searchSeq;
      if (!query) {
        set({ matches: null });
        return;
      }
      void ipc
        .searchSessions(query)
        .then((ids) => {
          if (seq === searchSeq) set({ matches: new Set(ids) });
        })
        .catch(() => {
          if (seq === searchSeq) set({ matches: new Set() });
        });
    }
  },

  resetFilters() {
    searchSeq++;
    set({ filters: EMPTY_FILTERS, matches: null });
  },

  async refresh() {
    const seq = ++loadSeq;
    const now = Date.now();
    const from = addDays(startOfDay(now), -HISTORY_DAYS);
    set({ loading: true });
    try {
      const sessions = await ipc.listSessions(from, addDays(startOfDay(now), 1));
      if (seq === loadSeq) set({ sessions, loadedFrom: from, now });
      const query = get().filters.query;
      if (query.trim()) get().setFilters({ query });
    } finally {
      if (seq === loadSeq) set({ loading: false });
    }
  },
}));
