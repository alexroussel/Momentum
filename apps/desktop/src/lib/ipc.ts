/**
 * Backend access. In Tauri, calls the generated typed commands; in a plain browser (Vitest,
 * dev preview, README screenshots) uses an in-memory mock with the same interface.
 * Command errors reject the promise.
 */
import { isTauri } from "@tauri-apps/api/core";
import {
  commands,
  events,
  type AppInfo,
  type BackupInfo,
  type CategoryDto,
  type ExportFormat,
  type ImportReport,
  type Command_Deserialize,
  type IntentSuggestionDto_Serialize,
  type LastSessionDto_Serialize,
  type ManualSession_Deserialize,
  type Mood,
  type Phase,
  type Preferences_Serialize,
  type SessionEdit_Deserialize,
  type SessionKind,
  type SessionResult,
  type Sound,
  type SoundSettings_Serialize,
  type StoredSession_Serialize,
  type TimerConfig_Serialize,
  type TimerEvent,
  type TimerSnapshot_Serialize,
  type TodaySummary,
} from "@/bindings";
import { createMockBackend } from "./mockBackend";

export type Preferences = Preferences_Serialize;
export type TimerSnapshot = TimerSnapshot_Serialize;
export type TimerConfig = TimerConfig_Serialize;
export type TimerCommand = Command_Deserialize;
export type IntentSuggestion = IntentSuggestionDto_Serialize;
export type LastSession = LastSessionDto_Serialize;
export type SoundSettings = SoundSettings_Serialize;
export type StoredSession = StoredSession_Serialize;
export type SessionEdit = SessionEdit_Deserialize;
export type ManualSession = ManualSession_Deserialize;
export type {
  AppInfo,
  BackupInfo,
  CategoryDto,
  ExportFormat,
  ImportReport,
  Mood,
  Phase,
  SessionKind,
  SessionResult,
  Sound,
  TimerEvent,
  TodaySummary,
};

type Unlisten = () => void;

export interface Backend {
  appInfo(): Promise<AppInfo>;
  preferences(): Promise<Preferences>;
  setPreferences(prefs: Preferences): Promise<Preferences>;
  setUiLanguage(lang: string): Promise<void>;
  frontendReady(): Promise<void>;

  timer(): Promise<TimerSnapshot>;
  command(cmd: TimerCommand): Promise<TimerSnapshot>;
  timerConfig(): Promise<TimerConfig>;
  setTimerConfig(cfg: TimerConfig): Promise<TimerConfig>;
  todaySummary(): Promise<TodaySummary>;
  intentSuggestions(query: string, categoryId: string | null): Promise<IntentSuggestion[]>;
  lastSession(): Promise<LastSession | null>;

  /** Recorded sessions overlapping `[from, to)` (ms), oldest first. */
  listSessions(from: number, to: number): Promise<StoredSession[]>;
  updateSession(id: string, edit: SessionEdit): Promise<StoredSession>;
  addSession(session: ManualSession): Promise<StoredSession>;
  setSessionDeleted(id: string, deleted: boolean): Promise<void>;
  /** Ids of sessions whose intention or notes match a full-text query. */
  searchSessions(query: string): Promise<string[]>;

  /** Asks where to save, then exports every session. Null when the user cancels. */
  exportSessions(format: ExportFormat): Promise<number | null>;
  /** Asks for a CSV/JSON file, then imports it. Null when the user cancels. */
  importSessionsFile(): Promise<ImportReport | null>;
  importSessionsText(content: string): Promise<ImportReport>;
  listBackups(): Promise<BackupInfo[]>;
  backupNow(): Promise<BackupInfo>;
  restoreBackup(name: string): Promise<void>;

  categories(): Promise<CategoryDto[]>;
  createCategory(title: string, hexColor: string | null): Promise<CategoryDto>;
  updateCategory(id: string, title: string, hexColor: string): Promise<void>;
  setCategoryArchived(id: string, archived: boolean): Promise<void>;
  deleteCategory(id: string): Promise<void>;
  reorderCategories(ids: string[]): Promise<void>;

  playSound(sound: Sound): Promise<void>;
  soundSettings(): Promise<SoundSettings>;
  setSoundSettings(s: SoundSettings): Promise<SoundSettings>;

  onTimerChanged(cb: (s: TimerSnapshot) => void): Promise<Unlisten>;
  onTimerEvent(cb: (e: TimerEvent) => void): Promise<Unlisten>;
  onSessionsChanged(cb: () => void): Promise<Unlisten>;
}

const tauriBackend: Backend = {
  appInfo: () => commands.getAppInfo(),
  preferences: () => commands.getPreferences(),
  setPreferences: (p) => commands.setPreferences(p),
  setUiLanguage: (l) => commands.setUiLanguage(l).then(() => {}),
  frontendReady: () => commands.frontendReady().then(() => {}),

  timer: () => commands.getTimer(),
  command: (c) => commands.timerCommand(c),
  timerConfig: () => commands.getTimerConfig(),
  setTimerConfig: (c) => commands.setTimerConfig(c),
  todaySummary: () => commands.getTodaySummary(),
  intentSuggestions: (q, c) => commands.intentSuggestions(q, c),
  lastSession: () => commands.lastSession(),

  listSessions: (from, to) => commands.listSessions({ from, to }),
  updateSession: (id, edit) => commands.updateSession(id, edit),
  addSession: (session) => commands.addSession(session),
  setSessionDeleted: (id, deleted) => commands.setSessionDeleted(id, deleted).then(() => {}),
  searchSessions: (q) => commands.searchSessions(q),

  exportSessions: async (format) => {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const stamp = new Date().toISOString().slice(0, 10);
    const path = await save({
      defaultPath: `momentum-sessions-${stamp}.${format}`,
      filters: [{ name: format.toUpperCase(), extensions: [format] }],
    });
    return path ? commands.exportSessions(format, path) : null;
  },
  importSessionsFile: async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const path = await open({
      multiple: false,
      directory: false,
      filters: [{ name: "CSV / JSON", extensions: ["csv", "json"] }],
    });
    return typeof path === "string" ? commands.importSessionsFile(path) : null;
  },
  importSessionsText: (c) => commands.importSessionsText(c),
  listBackups: () => commands.listBackups(),
  backupNow: () => commands.backupNow(),
  restoreBackup: (n) => commands.restoreBackup(n).then(() => {}),

  categories: () => commands.listCategories(),
  createCategory: (t, c) => commands.createCategory(t, c),
  updateCategory: (i, t, c) => commands.updateCategory(i, t, c).then(() => {}),
  setCategoryArchived: (i, a) => commands.setCategoryArchived(i, a).then(() => {}),
  deleteCategory: (i) => commands.deleteCategory(i).then(() => {}),
  reorderCategories: (ids) => commands.reorderCategories(ids).then(() => {}),

  playSound: (s) => commands.playSound(s).then(() => {}),
  soundSettings: () => commands.getSoundSettings(),
  setSoundSettings: (s) => commands.setSoundSettings(s),

  onTimerChanged: (cb) => events.timerChanged.listen((e) => cb(e.payload as TimerSnapshot)),
  onTimerEvent: (cb) => events.timerEventFired.listen((e) => cb(e.payload.event)),
  onSessionsChanged: (cb) => events.sessionsChanged.listen(() => cb()),
};

export const inTauri = isTauri();

export const ipc: Backend = inTauri ? tauriBackend : createMockBackend();
