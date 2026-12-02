/**
 * In-memory backend for running the UI in a plain browser (dev preview, tests, screenshots).
 * It mirrors the Rust timer closely enough for the UI, but the Rust engine is the reference:
 * reminders, persistence and edge cases are only implemented there.
 * Add `?demo` to the URL to start with a plausible day of sessions.
 */
import { createMockBlocker } from "./mockBlocker";
import { createMockIntegrations } from "./mockIntegrations";
import { parseExportJson, toExport } from "./mockInterchange";
import type {
  Action,
  Backend,
  BackupInfo,
  CategoryDto,
  ImportReport,
  IntentSuggestion,
  LastSession,
  ManualSession,
  NavTarget,
  Mood,
  Preferences,
  SessionEdit,
  SessionResult,
  SoundSettings,
  StoredSession,
  SystemSettings,
  SystemStatus,
  TimerCommand,
  TimerConfig,
  TimerEvent,
  TimerSnapshot,
} from "./ipc";

type RunState = NonNullable<TimerSnapshot["run"]> & { pauses: { start: number; end?: number }[] };

const SEC = 1000;
const MIN = 60 * SEC;
const PALETTE = ["#E5484D", "#7C3AED", "#14B8A6", "#F59E0B", "#3B82F6", "#22C55E"];

function classify(focusMs: number, plannedMs: number): SessionResult {
  if (focusMs >= plannedMs) return "fullFocus";
  if (focusMs * 2 >= plannedMs) return "partialFocus";
  return "endEarly";
}

export function createMockBackend(): Backend {
  const config: TimerConfig = {
    focusDefaultSec: 25 * 60,
    breakDefaultSec: 5 * 60,
    longBreakSec: 15 * 60,
    longBreakEvery: 4,
    breathingCycles: 1,
    reflectionAutoValidateSec: 60,
    autoStartBreak: false,
    presenceIntervalSec: 600,
    warnBeforeEndSec: 120,
    tooLongAfterSec: 600,
    dailyGoal: 8,
  };
  let prefs: Preferences = {
    theme: "dark",
    language: null,
    calendarCollapsed: false,
    name: "",
    // `?onboarding` previews the first-run screens in a browser (README screenshots).
    onboarded: !new URLSearchParams(globalThis.location?.search ?? "").has("onboarding"),
  };
  let autoUpdate = true;
  let sounds: SoundSettings = { enabled: true, volume: 0.6, dialTicks: true };
  let categories: CategoryDto[] = [
    { id: "focus", title: "Focus", hexColor: "#E5484D", archived: false, position: 0 },
  ];
  const history: { intent: string; categoryId: string | null; at: number; plannedSec: number }[] =
    [];
  let sessions: StoredSession[] = [];
  const backups: { info: BackupInfo; sessions: StoredSession[]; categories: CategoryDto[] }[] = [];
  const trash = new Map<string, StoredSession>();
  let phase: TimerSnapshot["phase"] = "idle";
  let pausedFrom: TimerSnapshot["phase"] | null = null;
  let run: RunState | null = null;
  let endedAt: number | null = null;
  let reflectionStartedAt = 0;
  let focusStreak = 0;
  let undo: { expiresAt: number; restore: () => void } | null = null;

  const timerListeners = new Set<(s: TimerSnapshot) => void>();
  const eventListeners = new Set<(e: TimerEvent) => void>();
  const sessionListeners = new Set<() => void>();
  const navListeners = new Set<(t: NavTarget) => void>();
  const systemListeners = new Set<() => void>();
  let system: SystemSettings = {
    launchAtLogin: false,
    startHidden: true,
    closeToTray: true,
    menuBarText: true,
    hideDockIcon: false,
    hideDuringFocus: false,
    miniOnFocus: false,
    miniOpacity: 100,
    shortcuts: {
      togglePause: "CommandOrControl+Alt+P",
      finish: "CommandOrControl+Alt+F",
      startBreak: "CommandOrControl+Alt+B",
      startPrevious: "CommandOrControl+Alt+R",
      toggleWindow: "CommandOrControl+Alt+O",
      toggleMini: "CommandOrControl+Alt+M",
    },
    dnd: { enabled: false, macOnShortcut: "", macOffShortcut: "" },
  };
  const systemStatus = (): SystemStatus => ({
    settings: system,
    shortcutErrors: [],
    autostartError: null,
    dndSupported: false,
  });

  const pausedMs = (r: RunState, now: number) =>
    r.pauses.reduce((sum, p) => sum + ((p.end ?? now) - p.start), 0);
  const elapsed = (r: RunState, now: number) => Math.max(0, now - r.startedAt - pausedMs(r, now));
  const notifySessions = () => sessionListeners.forEach((cb) => cb());

  function snapshot(): TimerSnapshot {
    const now = Date.now();
    const at = endedAt ?? now;
    return {
      phase,
      pausedFrom,
      now,
      run: run && {
        ...run,
        pausedMsClosed: run.pauses.reduce((s, p) => s + (p.end ? p.end - p.start : 0), 0),
        pausedAt: run.pauses.find((p) => p.end === undefined)?.start ?? null,
        elapsedMs: elapsed(run, at),
        endedAt,
      },
      reflectionDeadline:
        phase === "reflection" && config.reflectionAutoValidateSec > 0
          ? reflectionStartedAt + config.reflectionAutoValidateSec * SEC
          : null,
      undoExpiresAt: undo?.expiresAt ?? null,
      focusStreak,
      nextBreakKind:
        config.longBreakEvery > 0 && focusStreak >= config.longBreakEvery ? "long_break" : "break",
    };
  }

  const emit = (...evs: TimerEvent[]) => {
    const s = snapshot();
    timerListeners.forEach((cb) => cb(s));
    evs.forEach((e) => eventListeners.forEach((cb) => cb(e)));
  };

  function start(kind: RunState["kind"], intent: string, categoryId: string | null, sec: number) {
    const now = Date.now();
    const breathing = kind === "focus" ? config.breathingCycles * 8 * SEC : 0;
    run = {
      id: crypto.randomUUID(),
      kind,
      intent: intent.trim(),
      categoryId,
      plannedMs: sec * SEC,
      startedAt: now + breathing,
      breathingStartedAt: breathing ? now : null,
      pausedMsClosed: 0,
      pausedAt: null,
      elapsedMs: 0,
      endedAt: null,
      pauses: [],
    };
    phase = kind === "focus" ? (breathing ? "breathing" : "focus") : "break";
  }

  /** Stores the current run as a finished session (focus or break). */
  function record(mood: Mood | null = null, notesMd = "") {
    if (!run) return;
    const end = endedAt ?? Date.now();
    const focusMs = elapsed(run, end);
    sessions.push({
      id: run.id,
      kind: run.kind,
      result: run.kind === "focus" ? classify(focusMs, run.plannedMs) : "fullFocus",
      intent: run.intent,
      categoryId: run.categoryId,
      plannedSec: Math.round(run.plannedMs / SEC),
      startedAt: Math.min(run.startedAt, end),
      endedAt: end,
      focusSec: Math.floor(focusMs / SEC),
      pauseSec: Math.floor(pausedMs(run, end) / SEC),
      overtimeSec: Math.floor(Math.max(0, focusMs - run.plannedMs) / SEC),
      mood,
      notesMd,
      pauses: run.pauses.map((p) => ({ startedAt: p.start, endedAt: p.end ?? end })),
    });
    if (run.kind === "focus") {
      history.unshift({
        intent: run.intent,
        categoryId: run.categoryId,
        at: Date.now(),
        plannedSec: run.plannedMs / SEC,
      });
      focusStreak++;
    }
    notifySessions();
  }

  function todayCount() {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return sessions.filter(
      (x) => x.kind === "focus" && x.result !== "abandoned" && x.startedAt >= d.getTime(),
    ).length;
  }

  function recompute(x: StoredSession): StoredSession {
    const pauseMs = x.pauses.reduce((sum, p) => sum + (p.endedAt - p.startedAt), 0);
    const focusMs = Math.max(0, x.endedAt - x.startedAt - pauseMs);
    const keep = x.kind !== "focus" || x.result === "abandoned";
    return {
      ...x,
      result: keep ? x.result : classify(focusMs, x.plannedSec * SEC),
      focusSec: Math.floor(focusMs / SEC),
      pauseSec: Math.floor(pauseMs / SEC),
      overtimeSec: Math.max(0, Math.floor(focusMs / SEC) - x.plannedSec),
    };
  }

  function validateSpan(start: number, end: number) {
    if (end <= start) throw new Error("a session must end after it starts");
    if (end - start > 24 * 60 * MIN) throw new Error("a session cannot last more than 24 hours");
    if (end > Date.now() + MIN) throw new Error("a session cannot end in the future");
  }

  /** A plausible morning for previews and screenshots. */
  function seedDemo() {
    categories = [
      { id: "focus", title: "Deep work", hexColor: "#E5484D", archived: false, position: 0 },
      { id: "code", title: "Code review", hexColor: "#3B82F6", archived: false, position: 1 },
      { id: "write", title: "Writing", hexColor: "#14B8A6", archived: false, position: 2 },
    ];
    const plan: [string, string, number, number, Mood | null, string][] = [
      ["Redesign the onboarding flow", "focus", 50, 8, "focused", "Wireframes done."],
      ["Review PR #42", "code", 25, 5, "neutral", ""],
      ["Write release notes", "write", 40, 10, "focused", ""],
      ["Inbox zero", "focus", 20, 0, "distracted", ""],
    ];
    const total = plan.reduce((sum, p) => sum + p[2] + p[3], 0);
    let t = Date.now() - (total + 30) * MIN;
    const block = (kind: StoredSession["kind"], len: number): StoredSession => ({
      id: crypto.randomUUID(),
      kind,
      result: "fullFocus",
      intent: "",
      categoryId: null,
      plannedSec: len * 60,
      startedAt: t,
      endedAt: t + len * MIN,
      focusSec: len * 60,
      pauseSec: 0,
      overtimeSec: 0,
      mood: null,
      notesMd: "",
      pauses: [],
    });
    for (const [intent, categoryId, len, brk, mood, notesMd] of plan) {
      sessions.push({ ...block("focus", len), intent, categoryId, mood, notesMd });
      history.unshift({ intent, categoryId, at: t, plannedSec: len * 60 });
      t += len * MIN;
      if (brk) sessions.push(block("break", brk));
      t += brk * MIN;
    }
  }

  if (typeof location !== "undefined" && new URLSearchParams(location.search).has("demo")) {
    seedDemo();
  }

  function beginBreak() {
    const long = config.longBreakEvery > 0 && focusStreak >= config.longBreakEvery;
    if (long) focusStreak = 0;
    start(
      long ? "long_break" : "break",
      "",
      null,
      long ? config.longBreakSec : config.breakDefaultSec,
    );
  }

  function tick() {
    const now = Date.now();
    if (undo && now > undo.expiresAt) undo = null;
    if (phase === "breathing" && run && now >= run.startedAt) {
      phase = "focus";
      emit("session_start");
    }
    if ((phase === "focus" || phase === "break") && run && elapsed(run, now) >= run.plannedMs) {
      const focus = phase === "focus";
      phase = focus ? "focusOvertime" : "breakOvertime";
      emit(focus ? "session_planned_reached" : "break_planned_reached");
    }
    if (
      phase === "reflection" &&
      config.reflectionAutoValidateSec > 0 &&
      now >= reflectionStartedAt + config.reflectionAutoValidateSec * SEC
    ) {
      void command({ type: "validate", mood: null, notesMd: "" });
    }
  }
  setInterval(tick, 250);

  async function command(cmd: TimerCommand): Promise<TimerSnapshot> {
    const now = Date.now();
    const fail = () => Promise.reject(new Error(`${cmd.type} not allowed in ${phase}`));
    switch (cmd.type) {
      case "start":
        if (phase !== "idle") return fail();
        undo = null;
        start(cmd.kind, cmd.intent, cmd.categoryId ?? null, cmd.plannedSec);
        emit(
          cmd.kind !== "focus"
            ? "break_start"
            : config.breathingCycles > 0
              ? "breathing_start"
              : "session_start",
        );
        break;
      case "skipBreathing":
        if (phase !== "breathing" || !run) return fail();
        run.startedAt = now;
        phase = "focus";
        emit("session_start");
        break;
      case "pause":
        if (!run || !["focus", "focusOvertime", "break", "breakOvertime"].includes(phase))
          return fail();
        run.pauses.push({ start: now });
        pausedFrom = phase;
        phase = "paused";
        emit("session_pause");
        break;
      case "resume": {
        if (phase !== "paused" || !run) return fail();
        const p = run.pauses[run.pauses.length - 1];
        if (p) p.end = now;
        phase = pausedFrom ?? "focus";
        pausedFrom = null;
        emit("session_unpause");
        break;
      }
      case "setPlanned":
        if (!run) return fail();
        run.plannedMs = cmd.plannedSec * SEC;
        if (elapsed(run, now) < run.plannedMs) {
          if (phase === "focusOvertime") phase = "focus";
          if (phase === "breakOvertime") phase = "break";
        }
        emit();
        break;
      case "finish":
        if (!run || run.kind !== "focus" || phase === "breathing") return fail();
        run.pauses.forEach((p) => (p.end ??= now));
        endedAt = now;
        reflectionStartedAt = now;
        pausedFrom = null;
        phase = "reflection";
        emit("reflection_start");
        break;
      case "abandon": {
        if (!run || run.kind !== "focus") return fail();
        const saved = { run, phase, pausedFrom };
        undo = {
          expiresAt: now + 5 * SEC,
          restore: () => ({ run, phase, pausedFrom } = saved),
        };
        run = null;
        phase = "idle";
        pausedFrom = null;
        emit();
        break;
      }
      case "undo":
        if (!undo || now > undo.expiresAt) return fail();
        undo.restore();
        undo = null;
        emit();
        break;
      case "startBreak":
        if (phase === "reflection")
          return command({ type: "validate", notesMd: "", startBreak: true });
        if (run?.kind === "focus") {
          run.pauses.forEach((p) => (p.end ??= now));
          record();
          run = null;
          pausedFrom = null;
        }
        beginBreak();
        emit("session_end", "break_start");
        break;
      case "validate": {
        if (phase !== "reflection" || !run) return fail();
        if (cmd.intent) run.intent = cmd.intent;
        if (cmd.categoryId) run.categoryId = cmd.categoryId;
        record(cmd.mood ?? null, cmd.notesMd ?? "");
        run = null;
        endedAt = null;
        phase = "idle";
        if (cmd.startBreak ?? config.autoStartBreak) {
          beginBreak();
          emit("session_end", "break_start");
        } else emit("session_end");
        break;
      }
      case "endBreak":
        if (!run || run.kind === "focus") return fail();
        run.pauses.forEach((p) => (p.end ??= now));
        record();
        run = null;
        pausedFrom = null;
        phase = "idle";
        emit("break_end");
        break;
    }
    return snapshot();
  }

  /** Mirrors `control::perform` closely enough for the browser preview. */
  async function performAction(action: Action): Promise<void> {
    const focusLike = ["focus", "focusOvertime", "break", "breakOvertime"];
    switch (action.type) {
      case "start": {
        const cat =
          categories.find((c) => c.id === action.categoryId) ??
          categories.find(
            (c) => c.title.toLowerCase() === (action.categoryName ?? "").trim().toLowerCase(),
          ) ??
          categories.find((c) => !c.archived);
        await command({
          type: "start",
          kind: "focus",
          intent: action.intent ?? "",
          categoryId: cat?.id ?? null,
          plannedSec: (action.durationMin ?? config.focusDefaultSec / 60) * 60,
        });
        return;
      }
      case "startPrevious": {
        const last = history[0]; // newest first, like `lastSession`
        await command({
          type: "start",
          kind: "focus",
          intent: last?.intent ?? "",
          categoryId: last?.categoryId ?? categories[0]?.id ?? null,
          plannedSec: last?.plannedSec ?? config.focusDefaultSec,
        });
        return;
      }
      case "togglePause":
        if (phase === "idle") return performAction({ type: "startPrevious" });
        if (phase === "paused") await command({ type: "resume" });
        else if (focusLike.includes(phase)) await command({ type: "pause" });
        else if (phase === "breathing") await command({ type: "skipBreathing" });
        return;
      case "pause":
        if (phase === "breathing") await command({ type: "skipBreathing" });
        if (phase !== "paused") await command({ type: "pause" });
        return;
      case "resume":
        if (phase === "breathing") await command({ type: "skipBreathing" });
        else if (phase === "paused") await command({ type: "resume" });
        return;
      case "abandon":
        await command({ type: "abandon" });
        return;
      case "break":
        await command(
          phase === "idle"
            ? { type: "start", kind: "break", intent: "", plannedSec: config.breakDefaultSec }
            : { type: "startBreak" },
        );
        return;
      case "finish":
        await command({ type: run && run.kind !== "focus" ? "endBreak" : "finish" });
        return;
      case "open":
        navListeners.forEach((cb) =>
          cb(
            action.target.view === "settings"
              ? { view: "settings", section: action.target.section ?? null }
              : action.target,
          ),
        );
        return;
      default:
        return; // window actions have no meaning in a browser tab
    }
  }

  return {
    appInfo: async () => ({
      version: "0.0.0-web",
      platform: "web",
      arch: "web",
      schemaVersion: 1,
      vibrancy: false,
    }),
    preferences: async () => prefs,
    setPreferences: async (p) => (prefs = p),
    setUiLanguage: async () => {},
    frontendReady: async () => {},

    timer: async () => snapshot(),
    command,
    timerConfig: async () => config,
    setTimerConfig: async (c) => Object.assign(config, c),
    todaySummary: async () => ({ focusSessions: todayCount(), dailyGoal: config.dailyGoal }),
    intentSuggestions: async (query, categoryId) => {
      const seen = new Map<string, IntentSuggestion>();
      for (const h of history) {
        if (!h.intent.toLowerCase().includes(query.trim().toLowerCase())) continue;
        if (categoryId && h.categoryId !== categoryId) continue;
        const prev = seen.get(h.intent);
        if (prev) prev.uses++;
        else
          seen.set(h.intent, {
            intent: h.intent,
            categoryId: h.categoryId,
            uses: 1,
            lastUsedAt: h.at,
          });
      }
      return [...seen.values()].slice(0, 8);
    },
    lastSession: async (): Promise<LastSession | null> =>
      history[0]
        ? {
            intent: history[0].intent,
            categoryId: history[0].categoryId,
            plannedSec: history[0].plannedSec,
          }
        : null,

    listSessions: async (from, to) =>
      sessions
        .filter((x) => x.startedAt < to && x.endedAt > from)
        .sort((a, b) => a.startedAt - b.startedAt)
        .map((x) => ({ ...x, pauses: [...x.pauses] })),
    updateSession: async (id, edit: SessionEdit) => {
      const cur = sessions.find((x) => x.id === id);
      if (!cur) throw new Error("session not found");
      validateSpan(edit.startedAt, edit.endedAt);
      const shiftStart = edit.startedAt - cur.startedAt;
      const shiftEnd = edit.endedAt - cur.endedAt;
      const pauses =
        shiftStart === shiftEnd
          ? cur.pauses.map((p) => ({
              startedAt: p.startedAt + shiftStart,
              endedAt: p.endedAt + shiftStart,
            }))
          : cur.pauses
              .map((p) => ({
                startedAt: Math.max(p.startedAt, edit.startedAt),
                endedAt: Math.min(p.endedAt, edit.endedAt),
              }))
              .filter((p) => p.endedAt > p.startedAt);
      const next = recompute({
        ...cur,
        intent: edit.intent.trim(),
        categoryId: edit.categoryId ?? null,
        mood: edit.mood ?? null,
        notesMd: edit.notesMd,
        startedAt: edit.startedAt,
        endedAt: edit.endedAt,
        pauses,
      });
      sessions = sessions.map((x) => (x.id === id ? next : x));
      notifySessions();
      return next;
    },
    addSession: async (m: ManualSession) => {
      validateSpan(m.startedAt, m.endedAt);
      const sec = Math.floor((m.endedAt - m.startedAt) / SEC);
      const added: StoredSession = {
        id: crypto.randomUUID(),
        kind: m.kind,
        result: "fullFocus",
        intent: m.intent.trim(),
        categoryId: m.categoryId ?? null,
        plannedSec: sec,
        startedAt: m.startedAt,
        endedAt: m.endedAt,
        focusSec: sec,
        pauseSec: 0,
        overtimeSec: 0,
        mood: m.mood ?? null,
        notesMd: m.notesMd,
        pauses: [],
      };
      sessions.push(added);
      notifySessions();
      return added;
    },
    setSessionDeleted: async (id, deleted) => {
      if (deleted) {
        const gone = sessions.find((x) => x.id === id);
        if (gone) trash.set(id, gone);
        sessions = sessions.filter((x) => x.id !== id);
      } else {
        const back = trash.get(id);
        if (back) sessions.push(back);
        trash.delete(id);
      }
      notifySessions();
    },

    searchSessions: async (query) => {
      const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
      return sessions
        .filter((x) => {
          const text = `${x.intent} ${x.notesMd}`.toLowerCase();
          return terms.every((t) => text.includes(t));
        })
        .map((x) => x.id);
    },

    exportSessions: async (format) => {
      const rows = [...sessions]
        .sort((a, b) => a.startedAt - b.startedAt)
        .map((x) => toExport(x, categories));
      const body =
        format === "json"
          ? JSON.stringify(rows, null, 2)
          : [
              "id,title,category,type,duration,pauseDuration,startDate,endDate,notes",
              ...rows.map((r) =>
                [
                  r.id,
                  r.title,
                  r.category?.title ?? "",
                  r.type,
                  r.duration,
                  r.pauseDuration,
                  r.startDate,
                  r.endDate,
                  r.notes,
                ]
                  .map((v) => `"${String(v).replaceAll('"', '""')}"`)
                  .join(","),
              ),
            ].join("\n");
      const url = URL.createObjectURL(new Blob([body], { type: "text/plain" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `momentum-sessions.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      return rows.length;
    },
    importSessionsFile: async () => {
      throw new Error("file import needs the desktop app");
    },
    importSessionsText: async (content) => {
      const { rows, issues } = parseExportJson(content);
      const report: ImportReport = {
        summary: { imported: 0, duplicates: 0, categoriesCreated: 0 },
        issues: issues.slice(0, 50).map((reason, i) => ({ row: i + 1, reason })),
        issueCount: issues.length,
      };
      const ids = new Set(sessions.map((x) => x.id));
      for (const { session, category } of rows) {
        if (ids.has(session.id)) {
          report.summary.duplicates++;
          continue;
        }
        let categoryId: string | null = null;
        if (category) {
          const found =
            categories.find((c) => c.id === category.id) ??
            categories.find((c) => c.title.toLowerCase() === category.title.toLowerCase());
          if (found) categoryId = found.id;
          else {
            categoryId = category.id || crypto.randomUUID();
            categories = [
              ...categories,
              {
                id: categoryId,
                title: category.title,
                hexColor: category.color || PALETTE[categories.length % PALETTE.length]!,
                archived: category.status === "archived",
                position: categories.length,
              },
            ];
            report.summary.categoriesCreated++;
          }
        }
        sessions.push({ ...session, categoryId });
        ids.add(session.id);
        report.summary.imported++;
        // Imported focus sessions feed the intention suggestions, as in the real store.
        if (session.kind === "focus" && session.intent)
          history.push({
            intent: session.intent,
            categoryId,
            at: session.startedAt,
            plannedSec: session.plannedSec,
          });
      }
      history.sort((x, y) => y.at - x.at);
      notifySessions();
      return report;
    },
    listBackups: async () => backups.map((b) => b.info).reverse(),
    backupNow: async () => {
      const info: BackupInfo = {
        name: `manual-${backups.length + 1}.sqlite3`,
        createdAt: Date.now(),
        sizeBytes: JSON.stringify(sessions).length,
        automatic: false,
      };
      backups.push({
        info,
        sessions: sessions.map((x) => ({ ...x })),
        categories: [...categories],
      });
      return info;
    },
    restoreBackup: async (name) => {
      const b = backups.find((x) => x.info.name === name);
      if (!b) throw new Error("backup not found");
      sessions = b.sessions.map((x) => ({ ...x }));
      categories = [...b.categories];
      notifySessions();
    },

    categories: async () => categories.filter(Boolean),
    createCategory: async (title, hexColor) => {
      const used = new Set(categories.map((c) => c.hexColor));
      const cat: CategoryDto = {
        id: crypto.randomUUID(),
        title: title.trim(),
        hexColor: hexColor ?? PALETTE.find((p) => !used.has(p)) ?? PALETTE[0]!,
        archived: false,
        position: categories.length,
      };
      categories = [...categories, cat];
      return cat;
    },
    updateCategory: async (id, title, hexColor) => {
      categories = categories.map((c) => (c.id === id ? { ...c, title, hexColor } : c));
    },
    setCategoryArchived: async (id, archived) => {
      categories = categories.map((c) => (c.id === id ? { ...c, archived } : c));
    },
    deleteCategory: async (id) => {
      if (categories.filter((c) => !c.archived && c.id !== id).length === 0)
        throw new Error("cannot delete the last category");
      categories = categories.filter((c) => c.id !== id);
    },
    reorderCategories: async (ids) => {
      categories = ids
        .map((id) => categories.find((c) => c.id === id))
        .filter((c): c is CategoryDto => !!c)
        .map((c, position) => ({ ...c, position }));
    },

    playSound: async () => {},
    soundSettings: async () => sounds,
    setSoundSettings: async (s) => (sounds = s),

    onTimerChanged: async (cb) => {
      timerListeners.add(cb);
      return () => timerListeners.delete(cb);
    },
    onTimerEvent: async (cb) => {
      eventListeners.add(cb);
      return () => eventListeners.delete(cb);
    },
    onSessionsChanged: async (cb) => {
      sessionListeners.add(cb);
      return () => sessionListeners.delete(cb);
    },

    systemSettings: async () => systemStatus(),
    setSystemSettings: async (next) => {
      system = { ...next, miniOpacity: Math.min(100, Math.max(40, next.miniOpacity)) };
      systemListeners.forEach((cb) => cb());
      return systemStatus();
    },
    performAction,
    runUrl: async (url) => {
      const u = new URL(url.replace(/^momentum:\/\//, "momentum://x/"));
      const [cmd, section] = u.pathname.replace(/^\//, "").split("/");
      const q = (k: string) => u.searchParams.get(k);
      const nav: Record<string, NavTarget> = {
        main: { view: "main" },
        analytics: { view: "analytics" },
        calendar: { view: "calendar" },
        settings: { view: "settings", section: section ?? null },
      };
      if (cmd && nav[cmd]) return performAction({ type: "open", target: nav[cmd] });
      if (cmd === "start") {
        const d = Number.parseInt(q("duration") ?? "", 10);
        return performAction({
          type: "start",
          intent: q("intent"),
          durationMin: Number.isFinite(d) ? d : null,
          categoryId: q("categoryId"),
          categoryName: q("categoryName"),
          notes: q("notes"),
        });
      }
      const simple: Record<string, Action> = {
        "start-previous": { type: "startPrevious" },
        pause: { type: "pause" },
        resume: { type: "resume" },
        toggle: { type: "togglePause" },
        break: { type: "break" },
        finish: { type: "finish" },
        abandon: { type: "abandon" },
      };
      const action = cmd ? simple[cmd] : undefined;
      if (!action) throw new Error(`unknown command: ${cmd ?? ""}`);
      return performAction(action);
    },
    takePendingNotes: async () => null,
    openDndSettings: async () => {},
    onNavigate: async (cb) => {
      navListeners.add(cb);
      return () => navListeners.delete(cb);
    },
    onSystemSettingsChanged: async (cb) => {
      systemListeners.add(cb);
      return () => systemListeners.delete(cb);
    },
    checkForUpdate: async () => null,
    installUpdate: async () => {},
    autoUpdate: async () => autoUpdate,
    setAutoUpdate: async (on) => {
      autoUpdate = on;
    },
    onUpdateAvailable: async () => () => {},
    ...createMockBlocker(),
    ...createMockIntegrations(),
  };
}
