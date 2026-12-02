import { create } from "zustand";
import {
  ipc,
  type CategoryDto,
  type LastSession,
  type TimerCommand,
  type TimerConfig,
  type TimerSnapshot,
  type TodaySummary,
} from "@/lib/ipc";

export interface Draft {
  intent: string;
  categoryId: string | null;
  /** Signed minutes from the dial: positive = focus, negative = break. */
  minutes: number;
  /** The to-do task the intention came from (`<source>:<account>:<id>`), if any. */
  taskRef?: string | null;
}

interface TimerStore {
  ready: boolean;
  snapshot: TimerSnapshot | null;
  config: TimerConfig | null;
  summary: TodaySummary;
  lastSession: LastSession | null;
  categories: CategoryDto[];
  draft: Draft;
  error: string | null;

  init: () => Promise<() => void>;
  send: (cmd: TimerCommand) => Promise<boolean>;
  startFromDraft: () => Promise<boolean>;
  setDraft: (patch: Partial<Draft>) => void;
  refreshSessions: () => Promise<void>;
  refreshCategories: () => Promise<void>;
  createCategory: (title: string) => Promise<CategoryDto | null>;
}

export const useTimerStore = create<TimerStore>((set, get) => ({
  ready: false,
  snapshot: null,
  config: null,
  summary: { focusSessions: 0, dailyGoal: 8 },
  lastSession: null,
  categories: [],
  draft: { intent: "", categoryId: null, minutes: 25 },
  error: null,

  async init() {
    const [snapshot, config, categories] = await Promise.all([
      ipc.timer(),
      ipc.timerConfig(),
      ipc.categories(),
    ]);
    const firstActive = categories.find((c) => !c.archived) ?? null;
    set({
      snapshot,
      config,
      categories,
      ready: true,
      draft: {
        intent: "",
        categoryId: snapshot.run?.categoryId ?? firstActive?.id ?? null,
        minutes: Math.round(config.focusDefaultSec / 60),
      },
    });
    await get().refreshSessions();
    const unlisteners = await Promise.all([
      ipc.onTimerChanged((s) => set({ snapshot: s })),
      // Imports and restores can create or replace categories too.
      ipc.onSessionsChanged(() => {
        void get().refreshSessions();
        void get().refreshCategories();
      }),
    ]);
    return () => unlisteners.forEach((u) => u());
  },

  async send(cmd) {
    try {
      const snapshot = await ipc.command(cmd);
      set({ snapshot, error: null });
      return true;
    } catch (e) {
      set({ error: String(e) });
      return false;
    }
  },

  async startFromDraft() {
    const { draft } = get();
    if (draft.minutes === 0) return false;
    const isFocus = draft.minutes > 0;
    return get().send({
      type: "start",
      kind: isFocus ? "focus" : "break",
      intent: isFocus ? draft.intent : "",
      categoryId: isFocus ? draft.categoryId : null,
      plannedSec: Math.abs(draft.minutes) * 60,
      sourceTaskRef: isFocus ? (draft.taskRef ?? null) : null,
    });
  },

  setDraft(patch) {
    set({ draft: { ...get().draft, ...patch } });
  },

  async refreshSessions() {
    const [summary, lastSession] = await Promise.all([ipc.todaySummary(), ipc.lastSession()]);
    set({ summary, lastSession });
  },

  async refreshCategories() {
    const categories = await ipc.categories();
    const { draft } = get();
    const stillValid = categories.some((c) => c.id === draft.categoryId && !c.archived);
    set({
      categories,
      draft: stillValid
        ? draft
        : { ...draft, categoryId: categories.find((c) => !c.archived)?.id ?? null },
    });
  },

  async createCategory(title) {
    try {
      const cat = await ipc.createCategory(title, null);
      await get().refreshCategories();
      return cat;
    } catch (e) {
      set({ error: String(e) });
      return null;
    }
  },
}));

/** Elapsed/remaining at `now`, derived from absolute timestamps (never from counters). */
export function liveTimes(snapshot: TimerSnapshot | null, now: number) {
  const run = snapshot?.run;
  if (!run) return { elapsedMs: 0, remainingMs: 0, overtimeMs: 0, plannedMs: 0 };
  const elapsedMs =
    run.endedAt != null
      ? run.elapsedMs
      : Math.max(
          0,
          now -
            run.startedAt -
            run.pausedMsClosed -
            (run.pausedAt != null ? now - run.pausedAt : 0),
        );
  return {
    elapsedMs,
    plannedMs: run.plannedMs,
    remainingMs: Math.max(0, run.plannedMs - elapsedMs),
    overtimeMs: Math.max(0, elapsedMs - run.plannedMs),
  };
}

export function categoryById(categories: CategoryDto[], id: string | null | undefined) {
  return categories.find((c) => c.id === id) ?? null;
}
