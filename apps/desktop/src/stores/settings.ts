import { create } from "zustand";
import { ipc, type SystemSettings, type SystemStatus } from "@/lib/ipc";

/** Settings sections with a deep link `momentum://settings/<slug>` (DESIGN §4.8). */
export const SETTINGS_SECTIONS = [
  "general",
  "shortcuts",
  "menubar",
  "window",
  "ambient",
  "calendars",
  "slack",
  "todo",
  "automations",
  "window-tracker",
  "site-blocker",
  "app-blocker",
  "developer",
  "about",
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** Unknown or not-yet-built slugs (`sounds`, …) fall back to General. */
export function sectionOf(slug: string | null | undefined): SettingsSection {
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
