import { create } from "zustand";
import { ipc, type SystemSettings, type SystemStatus } from "@/lib/ipc";

/** Settings sections with a deep link `momentum://settings/<slug>` (DESIGN §4.8). */
export const SETTINGS_SECTIONS = [
  "general",
  "profile",
  "timer",
  "sounds",
  "ambient",
  "categories",
  "calendars",
  "site-blocker",
  "app-blocker",
  "slack",
  "todo",
  "automations",
  "shortcuts",
  "menubar",
  "window",
  "appearance",
  "language",
  "window-tracker",
  "data",
  "developer",
  "about",
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** Unknown slugs fall back to General; `display` and `notifications` are aliases. */
export function sectionOf(slug: string | null | undefined): SettingsSection {
  if (slug === "display") return "appearance";
  if (slug === "notifications") return "sounds";
  return (SETTINGS_SECTIONS as readonly string[]).includes(slug ?? "")
    ? (slug as SettingsSection)
    : "general";
}

interface SettingsStore {
  open: boolean;
  section: SettingsSection;
  status: SystemStatus | null;
  saving: boolean;
  error: string | null;
  show: (section?: string | null) => void;
  close: () => void;
  load: () => Promise<void>;
  update: (patch: Partial<SystemSettings>) => Promise<void>;
}

export const useSettingsStore = create<SettingsStore>((set, get) => ({
  open: false,
  section: "general",
  status: null,
  saving: false,
  error: null,

  show(section) {
    set({ open: true, section: sectionOf(section ?? get().section) });
    void get().load();
  },

  close() {
    set({ open: false });
  },

  async load() {
    try {
      set({ status: await ipc.systemSettings(), error: null });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  async update(patch) {
    const current = get().status;
    if (!current) return;
    const next = { ...current.settings, ...patch };
    // Optimistic: the switch moves at once, the OS answer (conflicts, refusals) follows.
    set({ status: { ...current, settings: next }, saving: true });
    try {
      set({ status: await ipc.setSystemSettings(next), error: null });
    } catch (e) {
      set({ status: current, error: String(e) });
    } finally {
      set({ saving: false });
    }
  },
}));
