import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import {
  BarChart3,
  Moon,
  Monitor,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Settings,
  Sun,
  Volume2,
  VolumeX,
} from "lucide-react";
import { TitleBar } from "@/components/TitleBar";
import { CalendarPanel } from "@/features/calendar/CalendarPanel";
import { JournalView } from "@/features/journal/JournalView";
import { Onboarding } from "@/features/onboarding/Onboarding";
import { UpdateBanner } from "@/components/UpdateBanner";
import { SettingsView } from "@/features/settings/SettingsView";
import { TimerPanel } from "@/features/timer/TimerPanel";
import { useAppStore, type ThemePreference } from "@/stores/app";
import { useJournalStore } from "@/stores/journal";
import { useSettingsStore } from "@/stores/settings";
import { useTimerStore } from "@/stores/timer";
import { inTauri, ipc, type NavTarget, type SoundSettings } from "@/lib/ipc";
import { SUPPORTED_LANGUAGES } from "@/i18n";

export function App() {
  const { t, i18n } = useTranslation();
  const { info, prefs, ready, load, setTheme, setLanguage, setCalendarCollapsed } = useAppStore();
  const timerReady = useTimerStore((s) => s.ready);
  const onboarding = ready && timerReady && !prefs.onboarded;
  const journalOpen = useJournalStore((s) => s.open);
  const settingsOpen = useSettingsStore((s) => s.open);
  const covered = journalOpen || settingsOpen;
  const setJournalLocale = useJournalStore((s) => s.setLocale);
  useEffect(() => setJournalLocale(i18n.language), [i18n.language, setJournalLocale]);
  const initTimer = useTimerStore((s) => s.init);
  const collapsed = prefs.calendarCollapsed;
  const wide = useWide();
  // The calendar also hides when the window is too narrow for it: the toggle then shows it again.
  const calendarShown = !collapsed && wide;

  const toggleCalendar = useCallback(() => {
    const hide = calendarIsShown();
    void setCalendarCollapsed(hide);
    void resizeForCalendar(hide);
  }, [setCalendarCollapsed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // `code` keeps the shortcut on layouts where "\\" needs AltGr (e.g. AZERTY).
      if ((e.ctrlKey || e.metaKey) && (e.key === "\\" || e.code === "Backslash")) {
        e.preventDefault();
        toggleCalendar();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        const journal = useJournalStore.getState();
        if (journal.open) journal.setOpen(false);
        else openJournal();
      } else if ((e.ctrlKey || e.metaKey) && e.key === ",") {
        e.preventDefault();
        const settings = useSettingsStore.getState();
        if (settings.open) settings.close();
        else openSettings();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleCalendar]);

  // Tray, URL scheme, CLI and shortcuts can ask for a view (`momentum://settings/shortcuts`).
  useEffect(() => {
    const unlisten = ipc.onNavigate((target) => navigate(target, toggleCalendar));
    return () => void unlisten.then((u) => u());
  }, [toggleCalendar]);

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    Promise.all([load(), initTimer().then((c) => (cleanup = c))])
      .then(() => ipc.frontendReady())
      .catch((e: unknown) => console.error("failed to load app state", e));
    return () => cleanup?.();
  }, [load, initTimer]);

  return (
    <div className="flex h-full flex-col bg-app">
      <TitleBar platform={info?.platform ?? "web"} />
      <UpdateBanner />

      {onboarding && <Onboarding />}
      {!onboarding && journalOpen && <JournalView />}
      {!onboarding && settingsOpen && !journalOpen && <SettingsView />}
      {!onboarding && (
        <div className={covered ? "hidden" : "flex min-h-0 flex-1"}>
          <div
            className={`relative flex min-w-0 flex-col ${
              collapsed
                ? "flex-1"
                : "flex-1 min-[820px]:w-[clamp(400px,42%,560px)] min-[820px]:flex-none"
            }`}
          >
            <button
              type="button"
              onClick={toggleCalendar}
              className="absolute top-0 right-3 z-20 flex size-8 items-center justify-center rounded-full text-3 transition-colors hover:bg-hover hover:text-1"
              aria-label={calendarShown ? t("window.hideCalendar") : t("window.showCalendar")}
              title={`${calendarShown ? t("window.hideCalendar") : t("window.showCalendar")} (Ctrl+\\)`}
              aria-expanded={calendarShown}
            >
              {calendarShown ? (
                <PanelRightClose size={16} strokeWidth={1.5} />
              ) : (
                <PanelRightOpen size={16} strokeWidth={1.5} />
              )}
            </button>
            <TimerPanel />
            <Footer
              theme={prefs.theme}
              language={prefs.language ?? null}
              onTheme={(v) => void setTheme(v)}
              onLanguage={(v) => void setLanguage(v)}
            />
          </div>
          {!collapsed && (
            <div className="hidden min-w-0 flex-1 pb-4 min-[820px]:flex">
              <CalendarPanel />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Opens the journal, widening a narrow window so its columns fit. */
function openJournal() {
  useSettingsStore.getState().close();
  useJournalStore.getState().setOpen(true);
  void resizeForCalendar(false);
}

function openSettings(section?: string | null) {
  useJournalStore.getState().setOpen(false);
  useSettingsStore.getState().show(section);
}

/** Brings up the view an action asked for (the window itself is shown by Rust). */
function navigate(target: NavTarget, toggleCalendar: () => void) {
  switch (target.view) {
    case "main":
      useJournalStore.getState().setOpen(false);
      useSettingsStore.getState().close();
      break;
    case "analytics":
      openJournal();
      break;
    case "calendar":
      useJournalStore.getState().setOpen(false);
      useSettingsStore.getState().close();
      if (!calendarIsShown()) toggleCalendar();
      break;
    case "settings":
      openSettings(target.section);
      break;
  }
}

/** Below this width the calendar does not fit next to the timer and is hidden. */
const WIDE = "(min-width: 820px)";
const isWide = () => window.matchMedia?.(WIDE).matches ?? true;

function useWide() {
  return useSyncExternalStore((onChange) => {
    const query = window.matchMedia?.(WIDE);
    query?.addEventListener?.("change", onChange);
    return () => query?.removeEventListener?.("change", onChange);
  }, isWide);
}

/** Whether the calendar is on screen: not collapsed, and the window is wide enough for it. */
function calendarIsShown() {
  return !useAppStore.getState().prefs.calendarCollapsed && isWide();
}

/** Shrinks the window to the timer when the calendar is hidden, grows it back when shown. */
async function resizeForCalendar(collapsed: boolean) {
  if (!inTauri) return;
  try {
    const win = getCurrentWindow();
    if (await win.isMaximized()) return;
    const size = (await win.innerSize()).toLogical(await win.scaleFactor());
    if (collapsed && size.width > 600) await win.setSize(new LogicalSize(480, size.height));
    else if (!collapsed && size.width < 960) await win.setSize(new LogicalSize(1120, size.height));
  } catch (e) {
    console.warn("could not resize the window", e);
  }
}

function Footer({
  theme,
  language,
  onTheme,
  onLanguage,
}: {
  theme: ThemePreference;
  language: string | null;
  onTheme: (v: ThemePreference) => void;
  onLanguage: (v: string | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <footer className="flex items-center justify-between gap-4 px-5 pb-4">
      <div className="flex w-48 items-center gap-2">
        <ThemeSwitch value={theme} onChange={onTheme} />
        <SoundToggle />
      </div>

      <nav
        aria-label="toolbar"
        className="flex items-center gap-1 rounded-full border border-line bg-panel p-1"
      >
        <ToolbarIcon label={`${t("toolbar.analytics")} (Ctrl+J)`} onClick={openJournal}>
          <BarChart3 size={16} strokeWidth={1.5} />
        </ToolbarIcon>
        <ToolbarIcon
          label={t("toolbar.miniPlayer")}
          onClick={() => void ipc.performAction({ type: "toggleMini" })}
        >
          <Play size={16} strokeWidth={1.5} />
        </ToolbarIcon>
        <ToolbarIcon label={`${t("toolbar.settings")} (Ctrl+,)`} onClick={() => openSettings()}>
          <Settings size={16} strokeWidth={1.5} />
        </ToolbarIcon>
      </nav>

      <div className="flex w-48 justify-end">
        <select
          aria-label={t("language.label")}
          className="h-8 rounded-full border border-line bg-card px-3 text-xs text-2"
          value={language ?? ""}
          onChange={(e) => onLanguage(e.target.value || null)}
        >
          <option value="">{t("language.system")}</option>
          {SUPPORTED_LANGUAGES.map((l) => (
            <option key={l} value={l}>
              {t(`language.names.${l}`)}
            </option>
          ))}
        </select>
      </div>
    </footer>
  );
}

function ToolbarIcon({
  label,
  children,
  onClick,
}: {
  label: string;
  children: React.ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex size-8 items-center justify-center rounded-full text-2 transition-colors hover:bg-hover hover:text-1"
    >
      {children}
    </button>
  );
}

function SoundToggle() {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<SoundSettings | null>(null);
  useEffect(() => {
    void ipc.soundSettings().then(setSettings);
  }, []);
  if (!settings) return null;
  const label = settings.enabled ? t("toolbar.soundOn") : t("toolbar.soundOff");
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={settings.enabled}
      title={label}
      onClick={() =>
        void ipc.setSoundSettings({ ...settings, enabled: !settings.enabled }).then(setSettings)
      }
      className="flex size-8 items-center justify-center rounded-full border border-line bg-card text-2 hover:text-1"
    >
      {settings.enabled ? (
        <Volume2 size={14} strokeWidth={1.5} />
      ) : (
        <VolumeX size={14} strokeWidth={1.5} />
      )}
    </button>
  );
}

const THEMES: { value: ThemePreference; icon: typeof Sun }[] = [
  { value: "dark", icon: Moon },
  { value: "light", icon: Sun },
  { value: "system", icon: Monitor },
];

function ThemeSwitch({
  value,
  onChange,
}: {
  value: ThemePreference;
  onChange: (v: ThemePreference) => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="radiogroup"
      aria-label={t("appearance.theme")}
      className="flex rounded-full border border-line bg-card p-0.5"
    >
      {THEMES.map(({ value: v, icon: Icon }) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          aria-label={t(`appearance.themes.${v}`)}
          title={t(`appearance.themes.${v}`)}
          onClick={() => onChange(v)}
          className={`flex size-7 items-center justify-center rounded-full transition-colors ${
            value === v ? "bg-hover text-1" : "text-3 hover:text-1"
          }`}
        >
          <Icon size={14} strokeWidth={1.5} />
        </button>
      ))}
    </div>
  );
}
