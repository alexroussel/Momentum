import { create } from "zustand";
import { addDays, startOfDay, startOfWeek } from "@/lib/date";
import {
  ipc,
  type ExternalEvent,
  type ManualSession,
  type SessionEdit,
  type StoredSession,
} from "@/lib/ipc";

export type Sheet =
  { mode: "edit"; id: string } | { mode: "add"; startedAt: number; endedAt: number };

interface CalendarStore {
  /** Start (local midnight) of the selected day. */
  day: number;
  /** Start of the week shown in the strip (depends on the locale's first weekday). */
  weekStart: number;
  locale: string;
  /** Sessions of the whole visible week, oldest first. */
  sessions: StoredSession[];
  /** Events of the subscribed calendars for the visible week (DESIGN §6.3). */
  external: ExternalEvent[];
  sheet: Sheet | null;
  /** Last deleted session, restorable until `expiresAt`. */
  deleted: { session: StoredSession; expiresAt: number } | null;
  error: string | null;

  init: (locale: string) => Promise<() => void>;
  setLocale: (locale: string) => void;
  setDay: (day: number) => void;
  shiftWeek: (weeks: number) => void;
  refresh: () => Promise<void>;
  refreshExternal: () => Promise<void>;
  /** Moves/resizes a block; applied optimistically, reverted if the backend refuses. */
  reschedule: (id: string, startedAt: number, endedAt: number) => Promise<boolean>;
  save: (id: string, edit: SessionEdit) => Promise<boolean>;
  add: (session: ManualSession) => Promise<boolean>;
  remove: (id: string) => Promise<void>;
  undoRemove: () => Promise<void>;
  openSheet: (sheet: Sheet | null) => void;
  clearError: () => void;
}

const UNDO_MS = 5000;

export function editOf(s: StoredSession): SessionEdit {
  return {
    intent: s.intent,
    categoryId: s.categoryId ?? null,
    mood: s.mood ?? null,
    notesMd: s.notesMd,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
  };
}

let loadSeq = 0;

export const useCalendarStore = create<CalendarStore>((set, get) => ({
  day: startOfDay(Date.now()),
  weekStart: startOfWeek(startOfDay(Date.now()), "en"),
  locale: "en",
  sessions: [],
  external: [],
  sheet: null,
  deleted: null,
  error: null,

  async init(locale) {
    get().setLocale(locale);
    await get().refresh();
    const unlisteners = await Promise.all([
      ipc.onSessionsChanged(() => void get().refresh()),
      ipc.onIntegrationsChanged(() => void get().refreshExternal()),
    ]);
    return () => unlisteners.forEach((u) => u());
  },

  async refreshExternal() {
    const { weekStart } = get();
    try {
      // Network-backed and cached on the Rust side; failures stay in Settings › Calendars.
      const external = await ipc.externalEvents(weekStart, addDays(weekStart, 7));
      if (get().weekStart === weekStart) set({ external });
    } catch {
      set({ external: [] });
    }
  },

  setLocale(locale) {
    set({ locale, weekStart: startOfWeek(get().day, locale) });
  },

  setDay(day) {
    const d = startOfDay(day);
    const weekStart = startOfWeek(d, get().locale);
    const reload = weekStart !== get().weekStart;
    set({ day: d, weekStart, sheet: null });
    if (reload) void get().refresh();
  },

  shiftWeek(weeks) {
    get().setDay(addDays(get().day, weeks * 7));
  },

  async refresh() {
    const seq = ++loadSeq;
    const { weekStart } = get();
    void get().refreshExternal();
    try {
      const sessions = await ipc.listSessions(weekStart, addDays(weekStart, 7));
      // Ignore stale responses when the user navigates quickly.
      if (seq === loadSeq) set({ sessions });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  async reschedule(id, startedAt, endedAt) {
    const prev = get().sessions;
    const cur = prev.find((s) => s.id === id);
    if (!cur) return false;
    if (cur.startedAt === startedAt && cur.endedAt === endedAt) return true;
    set({ sessions: prev.map((s) => (s.id === id ? { ...s, startedAt, endedAt } : s)) });
    try {
      const next = await ipc.updateSession(id, { ...editOf(cur), startedAt, endedAt });
      set({ sessions: get().sessions.map((s) => (s.id === id ? next : s)), error: null });
      return true;
    } catch (e) {
      set({ sessions: prev, error: String(e) });
      return false;
    }
  },

  async save(id, edit) {
    try {
      const next = await ipc.updateSession(id, edit);
      set({ sessions: get().sessions.map((s) => (s.id === id ? next : s)), error: null });
      return true;
    } catch (e) {
      set({ error: String(e) });
      return false;
    }
  },

  async add(session) {
    try {
      await ipc.addSession(session);
      set({ error: null });
      await get().refresh();
      return true;
    } catch (e) {
      set({ error: String(e) });
      return false;
    }
  },

  async remove(id) {
    const session = get().sessions.find((s) => s.id === id);
    if (!session) return;
    set({
      sessions: get().sessions.filter((s) => s.id !== id),
      sheet: null,
      deleted: { session, expiresAt: Date.now() + UNDO_MS },
    });
    try {
      await ipc.setSessionDeleted(id, true);
    } catch (e) {
      set({ error: String(e), deleted: null });
      await get().refresh();
    }
  },

  async undoRemove() {
    const d = get().deleted;
    if (!d) return;
    set({ deleted: null });
    await ipc.setSessionDeleted(d.session.id, false);
    await get().refresh();
  },

  openSheet(sheet) {
    set({ sheet, error: null });
  },

  clearError() {
    set({ error: null });
  },
}));
