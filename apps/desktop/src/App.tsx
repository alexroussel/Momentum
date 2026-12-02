import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { BarChart3, Moon, Monitor, Play, Settings, Sun, Volume2, VolumeX } from "lucide-react";
import { TitleBar } from "@/components/TitleBar";
import { TimerPanel } from "@/features/timer/TimerPanel";
import { useAppStore, type ThemePreference } from "@/stores/app";
import { useTimerStore } from "@/stores/timer";
import { ipc, type SoundSettings } from "@/lib/ipc";
import { SUPPORTED_LANGUAGES } from "@/i18n";

export function App() {
  const { t } = useTranslation();
  const { info, prefs, load, setTheme, setLanguage } = useAppStore();
  const initTimer = useTimerStore((s) => s.init);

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

      <TimerPanel />

      <footer className="flex items-center justify-between gap-4 px-5 pb-4">
        <div className="flex w-48 items-center gap-2">
          <ThemeSwitch value={prefs.theme} onChange={(v) => void setTheme(v)} />
          <SoundToggle />
        </div>

        <nav
          aria-label="toolbar"
          className="flex items-center gap-1 rounded-full border border-line bg-panel p-1"
        >
          <ToolbarIcon label={t("toolbar.analytics")}>
            <BarChart3 size={16} strokeWidth={1.5} />
          </ToolbarIcon>
          <ToolbarIcon label={t("toolbar.miniPlayer")}>
            <Play size={16} strokeWidth={1.5} />
          </ToolbarIcon>
          <ToolbarIcon label={t("toolbar.settings")}>
            <Settings size={16} strokeWidth={1.5} />
          </ToolbarIcon>
        </nav>

        <div className="flex w-48 justify-end">
          <select
            aria-label={t("language.label")}
            className="h-8 rounded-full border border-line bg-card px-3 text-xs text-2"
            value={prefs.language ?? ""}
            onChange={(e) => void setLanguage(e.target.value || null)}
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
    </div>
  );
}

function ToolbarIcon({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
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
