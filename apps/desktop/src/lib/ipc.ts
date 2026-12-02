/**
 * Backend access. In Tauri, calls the generated typed commands; in a plain browser (Vitest,
 * dev preview, README screenshots) uses an in-memory mock with the same interface.
 * Command errors reject the promise.
 */
import { isTauri } from "@tauri-apps/api/core";
import {
  commands,
  events,
  type Action_Deserialize,
  type AppInfo,
  type BackupInfo,
  type BlockEntry,
  type BlockKind,
  type BlockList,
  type BlockMode,
  type BlockerSettings_Serialize,
  type BlockerStatus_Serialize,
  type RunningApp,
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
  type SystemSettings_Serialize,
  type SystemStatus_Serialize,
  type View_Serialize,
  type TimerConfig_Serialize,
  type TimerEvent,
  type TimerSnapshot_Serialize,
  type TodaySummary,
  type AccountKind,
  type AmbientSettings_Serialize,
  type AmbientTrack_Serialize,
  type AutomationEvent,
  type AutomationRun_Serialize,
  type AutomationSettings_Serialize,
  type CalendarSource_Serialize,
  type ExternalEvent_Serialize,
  type IntegrationsStatus_Serialize,
  type OAuthClients_Serialize,
  type RemoteCalendar_Serialize,
  type SlackSettings_Serialize,
  type Task_Serialize,
  type TaskSettings_Serialize,
  type TaskSource,
  type Template,
  type TrackerPrompt_Serialize,
  type TrackerSettings_Serialize,
  type UpdateInfo_Serialize,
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
export type Action = Action_Deserialize;
export type SystemSettings = SystemSettings_Serialize;
export type SystemStatus = SystemStatus_Serialize;
export type NavTarget = View_Serialize;
export type BlockerSettings = BlockerSettings_Serialize;
export type BlockerStatus = BlockerStatus_Serialize;
export type { BlockEntry, BlockKind, BlockList, BlockMode, RunningApp };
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

export type IntegrationsStatus = IntegrationsStatus_Serialize;
export type CalendarSource = CalendarSource_Serialize;
export type RemoteCalendar = RemoteCalendar_Serialize;
export type ExternalEvent = ExternalEvent_Serialize;
export type OAuthClients = OAuthClients_Serialize;
export type SlackSettings = SlackSettings_Serialize;
export type TaskSettings = TaskSettings_Serialize;
export type Task = Task_Serialize;
export type AutomationSettings = AutomationSettings_Serialize;
export type AutomationRun = AutomationRun_Serialize;
export type TrackerSettings = TrackerSettings_Serialize;
export type TrackerPrompt = TrackerPrompt_Serialize;
export type AmbientSettings = AmbientSettings_Serialize;
export type AmbientTrack = AmbientTrack_Serialize;
export type UpdateInfo = UpdateInfo_Serialize;
export type { AccountKind, AutomationEvent, TaskSource, Template };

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

  /** Tray, mini player, shortcuts, autostart and Do Not Disturb settings (+ what the OS refused). */
  systemSettings(): Promise<SystemStatus>;
  setSystemSettings(settings: SystemSettings): Promise<SystemStatus>;
  /** High-level action shared with the tray, shortcuts, URL scheme and CLI. */
  performAction(action: Action): Promise<void>;
  /** Runs a `momentum://` URL as if the OS had opened it. */
  runUrl(url: string): Promise<void>;
  /** Notes passed with the start request of this run (once). */
  takePendingNotes(runId: string): Promise<string | null>;
  openDndSettings(): Promise<void>;
  onNavigate(cb: (target: NavTarget) => void): Promise<Unlisten>;
  onSystemSettingsChanged(cb: () => void): Promise<Unlisten>;

  /** Site and app blocker: settings, lists, pairings and what the OS allows (DESIGN §6). */
  blocker(): Promise<BlockerStatus>;
  setBlockerSettings(settings: BlockerSettings): Promise<BlockerStatus>;
  addBlockEntry(
    list: BlockList,
    kind: BlockKind,
    pattern: string,
    mode: BlockMode,
  ): Promise<BlockerStatus>;
  deleteBlockEntry(id: string): Promise<BlockerStatus>;
  removePairing(id: string): Promise<BlockerStatus>;
  newPairingCode(): Promise<BlockerStatus>;
  runningApps(): Promise<RunningApp[]>;
  /** The emergency unblock was used during this run (the reflection preselects "distracted"). */
  emergencyUsed(runId: string): Promise<boolean>;
  onBlockerChanged(cb: () => void): Promise<Unlisten>;

  /** Calendars, Slack, to-dos, automations, window tracker and ambient sounds (phase 7). */
  integrations(): Promise<IntegrationsStatus>;
  onIntegrationsChanged(cb: () => void): Promise<Unlisten>;
  setOAuthClients(clients: OAuthClients): Promise<IntegrationsStatus>;
  addIcsCalendar(url: string, name: string): Promise<IntegrationsStatus>;
  /** Opens the browser and waits for the sign-in (up to 5 minutes). */
  connectCalendarAccount(kind: AccountKind): Promise<IntegrationsStatus>;
  accountCalendars(accountId: string): Promise<RemoteCalendar[]>;
  addAccountCalendar(accountId: string, calendar: RemoteCalendar): Promise<IntegrationsStatus>;
  updateCalendarSource(source: CalendarSource): Promise<IntegrationsStatus>;
  deleteCalendarSource(id: string): Promise<IntegrationsStatus>;
  /** Number of events in the next 7 days. */
  testCalendar(id: string): Promise<number>;
  externalEvents(from: number, to: number): Promise<ExternalEvent[]>;
  /** Asks where to save, then exports sessions as .ics. Null when the user cancels. */
  exportCalendar(): Promise<number | null>;
  removeAccount(id: string): Promise<IntegrationsStatus>;
  connectSlack(token: string): Promise<IntegrationsStatus>;
  testSlack(accountId: string): Promise<string>;
  setSlackSettings(settings: SlackSettings): Promise<IntegrationsStatus>;
  connectTaskAccount(kind: AccountKind, token: string): Promise<IntegrationsStatus>;
  /** `source` is an account id, `markdown` or `things`; returns the number of open tasks. */
  testTaskSource(source: string): Promise<number>;
  setTaskSettings(settings: TaskSettings): Promise<IntegrationsStatus>;
  /** Asks for a Markdown file; null when the user cancels. */
  pickMarkdownFile(): Promise<string | null>;
  taskSuggestions(query: string): Promise<Task[]>;
  setAutomationSettings(settings: AutomationSettings): Promise<IntegrationsStatus>;
  addWebhook(event: AutomationEvent, url: string): Promise<IntegrationsStatus>;
  setAutomationEnabled(id: string, enabled: boolean): Promise<IntegrationsStatus>;
  deleteAutomation(id: string): Promise<IntegrationsStatus>;
  automationRuns(): Promise<AutomationRun[]>;
  /** Runs the event's script and webhooks with sample values; returns how many ran. */
  testAutomation(event: AutomationEvent): Promise<number>;
  writeAutomationTemplate(
    event: AutomationEvent,
    template: Template,
    arg: string,
  ): Promise<IntegrationsStatus>;
  openScriptsFolder(): Promise<void>;
  setTrackerSettings(settings: TrackerSettings): Promise<IntegrationsStatus>;
  addTrackerRule(keyword: string, categoryId: string | null): Promise<IntegrationsStatus>;
  deleteTrackerRule(id: string): Promise<IntegrationsStatus>;
  trackerPrompt(): Promise<TrackerPrompt | null>;
  respondTrackerPrompt(start: boolean): Promise<void>;
  testTrackerPrompt(keyword: string, categoryId: string | null): Promise<void>;
  setAmbientSettings(settings: AmbientSettings): Promise<IntegrationsStatus>;
  previewAmbient(track: AmbientTrack | null): Promise<void>;
  /** Asks for an audio file and imports it; returns its sound id, null when cancelled. */
  importAmbientSound(): Promise<string | null>;
  deleteAmbientSound(name: string): Promise<IntegrationsStatus>;

  /** Signed updates from GitHub Releases (ADR-053). Null = up to date. */
  checkForUpdate(): Promise<UpdateInfo | null>;
  /** Downloads, installs and restarts the app. */
  installUpdate(): Promise<void>;
  autoUpdate(): Promise<boolean>;
  setAutoUpdate(enabled: boolean): Promise<void>;
  onUpdateAvailable(cb: (info: UpdateInfo) => void): Promise<Unlisten>;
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

  systemSettings: () => commands.getSystemSettings(),
  setSystemSettings: (s) => commands.setSystemSettings(s),
  performAction: (a) => commands.performAction(a).then(() => {}),
  runUrl: (u) => commands.runUrl(u).then(() => {}),
  takePendingNotes: (id) => commands.takePendingNotes(id),
  openDndSettings: () => commands.openDndSettings().then(() => {}),
  onNavigate: (cb) => events.navigate.listen((e) => cb(e.payload.target as NavTarget)),
  onSystemSettingsChanged: (cb) => events.systemSettingsChanged.listen(() => cb()),

  blocker: () => commands.getBlocker(),
  setBlockerSettings: (s) => commands.setBlockerSettings(s),
  addBlockEntry: (l, k, p, m) => commands.addBlockEntry(l, k, p, m),
  deleteBlockEntry: (id) => commands.deleteBlockEntry(id),
  removePairing: (id) => commands.removePairing(id),
  newPairingCode: () => commands.newPairingCode(),
  runningApps: () => commands.runningApps(),
  emergencyUsed: (id) => commands.emergencyUsed(id),
  onBlockerChanged: (cb) => events.blockerChanged.listen(() => cb()),

  integrations: () => commands.getIntegrations(),
  onIntegrationsChanged: (cb) => events.integrationsChanged.listen(() => cb()),
  setOAuthClients: (c) => commands.setOauthClients(c),
  addIcsCalendar: (u, n) => commands.addIcsCalendar(u, n),
  connectCalendarAccount: (k) => commands.connectCalendarAccount(k),
  accountCalendars: (id) => commands.accountCalendars(id),
  addAccountCalendar: (id, c) => commands.addAccountCalendar(id, c),
  updateCalendarSource: (s) => commands.updateCalendarSource(s),
  deleteCalendarSource: (id) => commands.deleteCalendarSource(id),
  testCalendar: (id) => commands.testCalendar(id),
  externalEvents: (from, to) => commands.externalEvents(from, to),
  exportCalendar: async () => {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const path = await save({
      defaultPath: "momentum-sessions.ics",
      filters: [{ name: "iCalendar", extensions: ["ics"] }],
    });
    return path ? commands.exportCalendar(path) : null;
  },
  removeAccount: (id) => commands.removeAccount(id),
  connectSlack: (t) => commands.connectSlack(t),
  testSlack: (id) => commands.testSlack(id),
  setSlackSettings: (s) => commands.setSlackSettings(s),
  connectTaskAccount: (k, t) => commands.connectTaskAccount(k, t),
  testTaskSource: (s) => commands.testTaskSource(s),
  setTaskSettings: (s) => commands.setTaskSettings(s),
  pickMarkdownFile: async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const path = await open({
      multiple: false,
      directory: false,
      filters: [{ name: "Markdown", extensions: ["md", "markdown", "txt"] }],
    });
    return typeof path === "string" ? path : null;
  },
  taskSuggestions: (q) => commands.taskSuggestions(q),
  setAutomationSettings: (s) => commands.setAutomationSettings(s),
  addWebhook: (e, u) => commands.addWebhook(e, u),
  setAutomationEnabled: (id, on) => commands.setAutomationEnabled(id, on),
  deleteAutomation: (id) => commands.deleteAutomation(id),
  automationRuns: () => commands.automationRuns(),
  testAutomation: (e) => commands.testAutomation(e),
  writeAutomationTemplate: (e, t, a) => commands.writeAutomationTemplate(e, t, a),
  openScriptsFolder: () => commands.openScriptsFolder().then(() => {}),
  setTrackerSettings: (s) => commands.setTrackerSettings(s),
  addTrackerRule: (k, c) => commands.addTrackerRule(k, c),
  deleteTrackerRule: (id) => commands.deleteTrackerRule(id),
  trackerPrompt: () => commands.trackerPrompt(),
  respondTrackerPrompt: (s) => commands.respondTrackerPrompt(s).then(() => {}),
  testTrackerPrompt: (k, c) => commands.testTrackerPrompt(k, c).then(() => {}),
  setAmbientSettings: (s) => commands.setAmbientSettings(s),
  previewAmbient: (t) => commands.previewAmbient(t).then(() => {}),
  importAmbientSound: async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const path = await open({
      multiple: false,
      directory: false,
      filters: [{ name: "Audio", extensions: ["mp3", "wav", "flac", "ogg", "oga"] }],
    });
    return typeof path === "string" ? commands.importAmbientSound(path) : null;
  },
  deleteAmbientSound: (n) => commands.deleteAmbientSound(n),

  checkForUpdate: () => commands.checkForUpdate(),
  installUpdate: () => commands.installUpdate().then(() => {}),
  autoUpdate: () => commands.getAutoUpdate(),
  setAutoUpdate: (on) => commands.setAutoUpdate(on).then(() => {}),
  onUpdateAvailable: (cb) => events.updateAvailable.listen((e) => cb(e.payload)),
};

export const inTauri = isTauri();

export const ipc: Backend = inTauri ? tauriBackend : createMockBackend();
