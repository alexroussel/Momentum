/** In-memory integrations for the browser preview and tests (same shapes as the Rust side). */
import type {
  AmbientSettings,
  AutomationEvent,
  AutomationRun,
  Backend,
  CalendarSource,
  ExternalEvent,
  IntegrationsStatus,
  Task,
  TrackerPrompt,
} from "./ipc";

type IntegrationsApi = Pick<
  Backend,
  | "integrations"
  | "onIntegrationsChanged"
  | "setOAuthClients"
  | "addIcsCalendar"
  | "connectCalendarAccount"
  | "accountCalendars"
  | "addAccountCalendar"
  | "updateCalendarSource"
  | "deleteCalendarSource"
  | "testCalendar"
  | "externalEvents"
  | "exportCalendar"
  | "removeAccount"
  | "connectSlack"
  | "testSlack"
  | "setSlackSettings"
  | "connectTaskAccount"
  | "testTaskSource"
  | "setTaskSettings"
  | "pickMarkdownFile"
  | "taskSuggestions"
  | "setAutomationSettings"
  | "addWebhook"
  | "setAutomationEnabled"
  | "deleteAutomation"
  | "automationRuns"
  | "testAutomation"
  | "writeAutomationTemplate"
  | "openScriptsFolder"
  | "setTrackerSettings"
  | "addTrackerRule"
  | "deleteTrackerRule"
  | "trackerPrompt"
  | "respondTrackerPrompt"
  | "testTrackerPrompt"
  | "setAmbientSettings"
  | "previewAmbient"
  | "importAmbientSound"
  | "deleteAmbientSound"
>;

const HOUR = 3_600_000;

export const DEFAULT_AMBIENT: AmbientSettings = {
  enabled: false,
  master: 0.6,
  focus: { sound: "rain", volume: 0.5 },
  overtime: { sound: "rain", volume: 0.35 },
  break: { sound: "forest", volume: 0.5 },
  breakOvertime: { sound: "", volume: 0.5 },
  crossfadeSec: 3,
};

/** Mirrors `normalize_ics_url`: webcal → https, http(s) only. */
export function normalizeIcsUrl(input: string): string | null {
  const u = input.trim();
  const fixed = /^webcals?:\/\//i.test(u) ? u.replace(/^webcals?:\/\//i, "https://") : u;
  if (!/^https?:\/\//i.test(fixed)) return null;
  return fixed.length > 10 && !/\s/.test(fixed) ? fixed : null;
}

/** Mirrors `filter_tasks`: every word of the query appears in the title or context. */
export function filterTasks(tasks: Task[], query: string, limit: number): Task[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return tasks
    .filter((t) => {
      const hay = `${t.title} ${t.context}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .slice(0, limit);
}

export function createMockIntegrations(): IntegrationsApi {
  const listeners = new Set<() => void>();
  let calendars: CalendarSource[] = [];
  let runs: AutomationRun[] = [];
  let prompt: TrackerPrompt | null = null;
  let status: IntegrationsStatus = {
    accounts: [],
    calendars: [],
    errors: {},
    oauth: { googleClientId: "", googleClientSecret: "", microsoftClientId: "" },
    slack: { enabled: true, emoji: ":dart:", shareIntent: false, snooze: true },
    tasks: { markdownPath: null, thingsEnabled: false, completeOnFinish: false },
    thingsAvailable: false,
    automations: { scriptsEnabled: false, scriptsDir: null, timeoutSec: 30 },
    scriptsDir: "~/Momentum/scripts",
    scripts: [],
    webhooks: [],
    tracker: { enabled: false, cooldownMin: 30 },
    trackerRules: [],
    ambient: DEFAULT_AMBIENT,
    ambientFiles: [],
  };
  const tasks: Task[] = [
    {
      reference: "markdown:local:12-a1",
      source: "markdown",
      title: "Draft the quarterly report",
      context: "todo.md",
      url: null,
    },
    {
      reference: "github:mock:octo/repo#42",
      source: "github",
      title: "Fix flaky login test",
      context: "octo/repo",
      url: "https://github.com/octo/repo/issues/42",
    },
  ];
  const changed = () => {
    status = { ...status, calendars };
    listeners.forEach((cb) => cb());
    return status;
  };
  const id = () => crypto.randomUUID();

  return {
    integrations: async () => ({ ...status, calendars }),
    onIntegrationsChanged: async (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    setOAuthClients: async (oauth) => {
      status = { ...status, oauth };
      return changed();
    },
    addIcsCalendar: async (url, name) => {
      const normalized = normalizeIcsUrl(url);
      if (!normalized) throw new Error("enter an https:// or webcal:// address");
      calendars = [
        ...calendars,
        {
          id: id(),
          kind: "ics",
          name: name.trim() || "Calendar",
          color: null,
          urlOrAccount: normalized,
          enabled: true,
          writeEnabled: false,
          categoryId: null,
        },
      ];
      return changed();
    },
    connectCalendarAccount: async (kind) => {
      const missing =
        kind === "google" ? !status.oauth.googleClientId : !status.oauth.microsoftClientId;
      if (missing) throw new Error("add your OAuth client ID first");
      throw new Error("sign-in needs the desktop app");
    },
    accountCalendars: async () => [],
    addAccountCalendar: async () => changed(),
    updateCalendarSource: async (source) => {
      calendars = calendars.map((c) =>
        c.id === source.id
          ? { ...source, writeEnabled: source.writeEnabled && source.kind !== "ics" }
          : c,
      );
      return changed();
    },
    deleteCalendarSource: async (cid) => {
      calendars = calendars.filter((c) => c.id !== cid);
      return changed();
    },
    testCalendar: async (cid) => {
      if (!calendars.some((c) => c.id === cid)) throw new Error("unknown calendar");
      return 3;
    },
    // One meeting per calendar, from the current quarter hour for an hour.
    externalEvents: async (from, to) => {
      const start = Math.floor(Date.now() / (HOUR / 4)) * (HOUR / 4);
      const out: ExternalEvent[] = calendars
        .filter((c) => c.enabled)
        .map((c) => ({
          id: `${c.id}-${start}`,
          sourceId: c.id,
          title: "Team stand-up",
          location: "",
          start,
          end: start + HOUR,
          allDay: false,
          color: c.color,
        }));
      return out.filter((e) => (e.end ?? 0) > from && (e.start ?? 0) < to);
    },
    exportCalendar: async () => null,
    removeAccount: async (aid) => {
      calendars = calendars.filter((c) => !c.urlOrAccount.startsWith(`${aid}/`));
      status = { ...status, accounts: status.accounts.filter((a) => a.id !== aid) };
      return changed();
    },
    connectSlack: async (token) => {
      if (!token.trim().startsWith("xoxp-")) {
        throw new Error("paste a user token (it starts with xoxp-)");
      }
      status = {
        ...status,
        accounts: [...status.accounts, { id: id(), kind: "slack", label: "Acme" }],
      };
      return changed();
    },
    testSlack: async () => "me @ Acme",
    setSlackSettings: async (slack) => {
      status = { ...status, slack };
      return changed();
    },
    connectTaskAccount: async (kind, token) => {
      if (!token.trim()) throw new Error("paste a token first");
      status = {
        ...status,
        accounts: [...status.accounts, { id: id(), kind, label: kind }],
      };
      return changed();
    },
    testTaskSource: async (source) => {
      if (source === "markdown" && !status.tasks.markdownPath) {
        throw new Error("choose a file first");
      }
      return tasks.length;
    },
    setTaskSettings: async (s) => {
      status = { ...status, tasks: s };
      return changed();
    },
    pickMarkdownFile: async () => "~/notes/todo.md",
    taskSuggestions: async (q) => filterTasks(tasks, q, 6),
    setAutomationSettings: async (automations) => {
      status = { ...status, automations };
      return changed();
    },
    addWebhook: async (event, url) => {
      if (!/^https?:\/\/\S{4,}$/i.test(url.trim())) {
        throw new Error("enter an http:// or https:// address");
      }
      status = {
        ...status,
        webhooks: [
          ...status.webhooks,
          { id: id(), event, kind: "webhook", target: url.trim(), enabled: true },
        ],
      };
      return changed();
    },
    setAutomationEnabled: async (aid, enabled) => {
      status = {
        ...status,
        webhooks: status.webhooks.map((w) => (w.id === aid ? { ...w, enabled } : w)),
      };
      return changed();
    },
    deleteAutomation: async (aid) => {
      status = { ...status, webhooks: status.webhooks.filter((w) => w.id !== aid) };
      return changed();
    },
    automationRuns: async () => runs,
    testAutomation: async (event: AutomationEvent) => {
      const targets = [
        ...status.scripts.filter((s) => s.event === event).map((s) => s.path),
        ...status.webhooks.filter((w) => w.event === event && w.enabled).map((w) => w.target),
      ];
      runs = [
        ...targets.map((target) => ({
          id: id(),
          event,
          target,
          startedAt: Date.now(),
          durationMs: 12,
          exitCode: 0,
          ok: true,
          output: "",
        })),
        ...runs,
      ];
      changed();
      return targets.length;
    },
    writeAutomationTemplate: async (event, _template, arg) => {
      if (/["'`$;&|]/.test(arg))
        throw new Error("remove quotes and special characters from the name");
      if (status.scripts.some((s) => s.event === event)) {
        throw new Error("a script already exists for this event");
      }
      status = {
        ...status,
        scripts: [...status.scripts, { event, path: `${status.scriptsDir}/${event}.sh` }],
      };
      return changed();
    },
    openScriptsFolder: async () => {},
    setTrackerSettings: async (tracker) => {
      status = {
        ...status,
        tracker: { ...tracker, cooldownMin: Math.min(480, Math.max(5, tracker.cooldownMin)) },
      };
      return changed();
    },
    addTrackerRule: async (keyword, categoryId) => {
      if (keyword.trim().length < 2) throw new Error("use a keyword of at least 2 characters");
      status = {
        ...status,
        trackerRules: [
          ...status.trackerRules,
          { id: id(), keyword: keyword.trim(), categoryId, enabled: true },
        ],
      };
      return changed();
    },
    deleteTrackerRule: async (rid) => {
      status = { ...status, trackerRules: status.trackerRules.filter((r) => r.id !== rid) };
      return changed();
    },
    trackerPrompt: async () =>
      prompt ?? { keyword: "report", categoryId: null, window: "report.docx" },
    respondTrackerPrompt: async () => {
      prompt = null;
    },
    testTrackerPrompt: async (keyword, categoryId) => {
      prompt = { keyword, categoryId, window: "" };
    },
    setAmbientSettings: async (ambient) => {
      status = { ...status, ambient };
      return changed();
    },
    previewAmbient: async () => {},
    importAmbientSound: async () => null,
    deleteAmbientSound: async (name) => {
      status = {
        ...status,
        ambientFiles: status.ambientFiles.filter((f) => `file:${f}` !== name && f !== name),
      };
      return changed();
    },
  };
}
