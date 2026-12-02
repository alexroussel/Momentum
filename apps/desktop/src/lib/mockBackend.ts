/**
 * In-memory backend for running the UI in a plain browser (dev preview, tests, screenshots).
 * It mirrors the Rust timer closely enough for the UI, but the Rust engine is the reference:
 * reminders, persistence and edge cases are only implemented there.
 */
import type {
  Backend,
  CategoryDto,
  IntentSuggestion,
  LastSession,
  Preferences,
  SoundSettings,
  TimerCommand,
  TimerConfig,
  TimerEvent,
  TimerSnapshot,
} from "./ipc";

type RunState = NonNullable<TimerSnapshot["run"]> & { pauses: { start: number; end?: number }[] };

const SEC = 1000;
const PALETTE = ["#E5484D", "#7C3AED", "#14B8A6", "#F59E0B", "#3B82F6", "#22C55E"];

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
  let prefs: Preferences = { theme: "dark", language: null };
  let sounds: SoundSettings = { enabled: true, volume: 0.6, dialTicks: true };
  let categories: CategoryDto[] = [
    { id: "focus", title: "Focus", hexColor: "#E5484D", archived: false, position: 0 },
  ];
  const history: { intent: string; categoryId: string | null; at: number; plannedSec: number }[] =
    [];
  let phase: TimerSnapshot["phase"] = "idle";
  let pausedFrom: TimerSnapshot["phase"] | null = null;
  let run: RunState | null = null;
  let endedAt: number | null = null;
  let reflectionStartedAt = 0;
  let focusStreak = 0;
  let todayCount = 0;
  let undo: { expiresAt: number; restore: () => void } | null = null;

  const timerListeners = new Set<(s: TimerSnapshot) => void>();
  const eventListeners = new Set<(e: TimerEvent) => void>();
  const sessionListeners = new Set<() => void>();

  const pausedMs = (r: RunState, now: number) =>
    r.pauses.reduce((sum, p) => sum + ((p.end ?? now) - p.start), 0);
  const elapsed = (r: RunState, now: number) => Math.max(0, now - r.startedAt - pausedMs(r, now));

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

  function record() {
    if (run?.kind === "focus") {
      history.unshift({
        intent: run.intent,
        categoryId: run.categoryId,
        at: Date.now(),
        plannedSec: run.plannedMs / SEC,
      });
      todayCount++;
      focusStreak++;
      sessionListeners.forEach((cb) => cb());
    }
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
        record();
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
        run = null;
        pausedFrom = null;
        phase = "idle";
        emit("break_end");
        break;
    }
    return snapshot();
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
    todaySummary: async () => ({ focusSessions: todayCount, dailyGoal: config.dailyGoal }),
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
  };
}
