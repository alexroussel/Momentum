/** In-memory site/app blocker for the browser preview and tests (same shape as the Rust side). */
import type { Backend, BlockEntry, BlockerSettings, BlockerStatus } from "./ipc";

type BlockerApi = Pick<
  Backend,
  | "blocker"
  | "setBlockerSettings"
  | "addBlockEntry"
  | "deleteBlockEntry"
  | "removePairing"
  | "newPairingCode"
  | "runningApps"
  | "emergencyUsed"
  | "onBlockerChanged"
>;

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const code = () =>
  Array.from(
    { length: 8 },
    (_, i) => (i === 4 ? "-" : "") + ALPHABET[Math.floor(Math.random() * ALPHABET.length)],
  ).join("");

/** Mirrors `normalize_site_pattern`: no scheme, no `www.`, lower case, no trailing slash. */
export function normalizeSite(input: string): string | null {
  const p = input
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "");
  return p && !/\s/.test(p) ? p : null;
}

export function createMockBlocker(): BlockerApi {
  let settings: BlockerSettings = {
    sitesEnabled: true,
    appsEnabled: false,
    focusSitesMode: "block",
    breakSitesMode: "block",
    appAction: "hide",
    emergencyEnabled: true,
    emergencyMinutes: 5,
    appOverlay: true,
  };
  let entries: BlockEntry[] = [];
  let pairings: BlockerStatus["pairings"] = [];
  let pairingCode = code();
  const listeners = new Set<() => void>();

  const status = (): BlockerStatus => ({
    settings,
    entries,
    pairings,
    connected: [],
    pairingCode,
    port: 47390,
    serverError: null,
    apps: { hide: true, quit: true, limitation: null },
    policy: {
      active: false,
      list: null,
      mode: null,
      patterns: [],
      intent: "",
      categoryColor: null,
      kind: null,
      paused: false,
      plannedMs: null,
      remainingMs: null,
      serverNow: null,
      emergencyUntil: null,
      emergencyAvailable: false,
      emergencyMinutes: settings.emergencyMinutes,
    },
  });
  const changed = () => {
    listeners.forEach((cb) => cb());
    return status();
  };

  return {
    blocker: async () => status(),
    setBlockerSettings: async (next) => {
      settings = { ...next, emergencyMinutes: Math.min(30, Math.max(1, next.emergencyMinutes)) };
      return changed();
    },
    addBlockEntry: async (list, kind, raw, mode) => {
      const pattern =
        kind === "site" ? normalizeSite(raw) : raw.trim().replace(/\.(exe|app)$/i, "") || null;
      if (!pattern) throw new Error("invalid pattern");
      const mode2 = kind === "app" ? "block" : mode;
      if (
        !entries.some(
          (e) => e.list === list && e.kind === kind && e.pattern === pattern && e.mode === mode2,
        )
      ) {
        entries = [...entries, { id: crypto.randomUUID(), list, kind, pattern, mode: mode2 }];
      }
      return changed();
    },
    deleteBlockEntry: async (id) => {
      entries = entries.filter((e) => e.id !== id);
      return changed();
    },
    removePairing: async (id) => {
      pairings = pairings.filter((p) => p.id !== id);
      return changed();
    },
    newPairingCode: async () => {
      pairingCode = code();
      return changed();
    },
    runningApps: async () => [
      { name: "Discord", pattern: "discord.exe" },
      { name: "Slack", pattern: "slack.exe" },
      { name: "Steam", pattern: "steam.exe" },
    ],
    emergencyUsed: async () => false,
    onBlockerChanged: async (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}
