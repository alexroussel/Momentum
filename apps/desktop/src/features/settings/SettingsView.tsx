import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  Code2,
  Info,
  Keyboard,
  MonitorSmartphone,
  PanelTop,
  Settings2,
  Workflow,
} from "lucide-react";
import { acceleratorFromEvent, formatAccelerator } from "@/lib/accelerator";
import { ipc, type SystemSettings } from "@/lib/ipc";
import { useAppStore } from "@/stores/app";
import { SETTINGS_SECTIONS, useSettingsStore, type SettingsSection } from "@/stores/settings";

const ICONS: Record<SettingsSection, typeof Info> = {
  general: Settings2,
  shortcuts: Keyboard,
  menubar: PanelTop,
  window: MonitorSmartphone,
  automations: Workflow,
  developer: Code2,
  about: Info,
};

type ShortcutId = keyof SystemSettings["shortcuts"];
const SHORTCUT_IDS: ShortcutId[] = [
  "togglePause",
  "finish",
  "startBreak",
  "startPrevious",
  "toggleWindow",
  "toggleMini",
];

/** Settings (DESIGN §4.8): one section per deep link `momentum://settings/<slug>`. */
export function SettingsView() {
  const { t } = useTranslation();
  const section = useSettingsStore((s) => s.section);
  const status = useSettingsStore((s) => s.status);
  const error = useSettingsStore((s) => s.error);
  const close = useSettingsStore((s) => s.close);
  const show = useSettingsStore((s) => s.show);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, [role=menu], [role=dialog], [data-recording]")) return;
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  return (
    <section aria-label={t("settings.title")} className="flex min-h-0 flex-1 flex-col px-4 pb-4">
      <header className="flex items-center gap-3 pb-3">
        <button
          type="button"
          onClick={close}
          className="flex h-8 items-center gap-1.5 rounded-full border border-line bg-card pr-3 pl-2 text-xs text-2 hover:bg-hover hover:text-1"
          title={`${t("journal.back")} (Esc)`}
        >
          <ArrowLeft size={14} /> {t("journal.back")}
        </button>
        <h1 className="text-base font-semibold text-1">{t("settings.title")}</h1>
        {error && (
          <p role="alert" className="truncate text-xs text-[color:var(--bad)]">
            {error}
          </p>
        )}
      </header>
      <div className="flex min-h-0 flex-1 gap-3">
        <nav
          aria-label={t("settings.title")}
          className="flex w-48 shrink-0 flex-col gap-0.5 overflow-y-auto rounded-[var(--radius-card)] border border-line bg-panel p-1.5"
        >
          {SETTINGS_SECTIONS.map((s) => {
            const Icon = ICONS[s];
            return (
              <button
                key={s}
                type="button"
                onClick={() => show(s)}
                aria-current={section === s ? "page" : undefined}
                className={`flex h-8 items-center gap-2 rounded-lg px-2.5 text-left text-[13px] transition-colors ${
                  section === s ? "bg-hover text-1" : "text-2 hover:bg-hover hover:text-1"
                }`}
              >
                <Icon size={14} strokeWidth={1.5} />
                {t(`settings.sections.${s}`)}
              </button>
            );
          })}
        </nav>
        <div
          key={section}
          className="min-w-0 flex-1 overflow-y-auto rounded-[var(--radius-card)] border border-line bg-panel p-5"
        >
          <h2 className="pb-4 text-[15px] font-semibold text-1">
            {t(`settings.sections.${section}`)}
          </h2>
          {status ? <Section section={section} /> : <p className="text-2">…</p>}
        </div>
      </div>
    </section>
  );
}

function Section({ section }: { section: SettingsSection }) {
  switch (section) {
    case "general":
      return <GeneralSection />;
    case "shortcuts":
      return <ShortcutsSection />;
    case "menubar":
      return <MenuBarSection />;
    case "window":
      return <WindowSection />;
    case "automations":
      return <AutomationsSection />;
    case "developer":
      return <DeveloperSection />;
    case "about":
      return <AboutSection />;
  }
}

function useSettings() {
  const settings = useSettingsStore((s) => s.status!.settings);
  const update = useSettingsStore((s) => s.update);
  return { settings, update };
}

function usePlatform() {
  return useAppStore((s) => s.info?.platform ?? "web");
}

// ---------------------------------------------------------------------------------------------

function GeneralSection() {
  const { t } = useTranslation();
  const { settings, update } = useSettings();
  const autostartError = useSettingsStore((s) => s.status?.autostartError);
  return (
    <Rows>
      <Toggle
        label={t("settings.general.launchAtLogin")}
        checked={settings.launchAtLogin}
        onChange={(v) => void update({ launchAtLogin: v })}
        error={
          autostartError ? t("settings.general.autostartError", { error: autostartError }) : null
        }
      />
      <Toggle
        label={t("settings.general.startHidden")}
        hint={t("settings.general.startHiddenHint")}
        checked={settings.startHidden}
        disabled={!settings.launchAtLogin}
        onChange={(v) => void update({ startHidden: v })}
      />
      <Toggle
        label={t("settings.general.closeToTray")}
        hint={t("settings.general.closeToTrayHint")}
        checked={settings.closeToTray}
        onChange={(v) => void update({ closeToTray: v })}
      />
    </Rows>
  );
}

function ShortcutsSection() {
  const { t } = useTranslation();
  const { settings, update } = useSettings();
  const errors = useSettingsStore((s) => s.status?.shortcutErrors ?? []);
  const isMac = usePlatform() === "macos";
  return (
    <>
      <p className="pb-4 text-[13px] text-2">{t("settings.shortcuts.intro")}</p>
      <Rows>
        {SHORTCUT_IDS.map((id) => (
          <Row
            key={id}
            label={t(`settings.shortcuts.actions.${id}`)}
            error={
              errors.find((e) => e.id === id)
                ? t("settings.shortcuts.conflict", {
                    error: errors.find((e) => e.id === id)!.error,
                  })
                : null
            }
          >
            <ShortcutRecorder
              value={settings.shortcuts[id] ?? null}
              isMac={isMac}
              label={t(`settings.shortcuts.actions.${id}`)}
              onChange={(accel) =>
                void update({ shortcuts: { ...settings.shortcuts, [id]: accel } })
              }
            />
          </Row>
        ))}
      </Rows>
    </>
  );
}

export function ShortcutRecorder({
  value,
  isMac,
  label,
  onChange,
}: {
  value: string | null;
  isMac: boolean;
  label: string;
  onChange: (accelerator: string | null) => void;
}) {
  const { t } = useTranslation();
  const [recording, setRecording] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!recording) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      setRecording(false);
      return;
    }
    if ((e.key === "Backspace" || e.key === "Delete") && !e.ctrlKey && !e.metaKey && !e.altKey) {
      onChange(null);
      setRecording(false);
      return;
    }
    const result = acceleratorFromEvent(e.nativeEvent, isMac);
    if (result.kind === "pending") return;
    if (result.kind === "invalid") {
      setInvalid(true);
      return;
    }
    onChange(result.accelerator);
    setRecording(false);
  };

  return (
    <div className="flex items-center gap-2">
      <button
        ref={ref}
        type="button"
        aria-label={label}
        data-recording={recording ? "" : undefined}
        onClick={() => {
          setInvalid(false);
          setRecording((r) => !r);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setRecording(false)}
        className={`h-8 min-w-36 rounded-lg border px-3 font-mono text-xs transition-colors ${
          recording
            ? "border-[color:var(--focus-ring)] bg-inset text-1"
            : "border-line bg-card text-2 hover:text-1"
        }`}
      >
        {recording
          ? invalid
            ? t("settings.shortcuts.needModifier")
            : t("settings.shortcuts.recording")
          : value
            ? formatAccelerator(value, isMac)
            : t("settings.shortcuts.none")}
      </button>
      {value && !recording && (
        <button
          type="button"
          onClick={() => onChange(null)}
          className="text-xs text-3 hover:text-1"
        >
          {t("settings.shortcuts.clear")}
        </button>
      )}
    </div>
  );
}

function MenuBarSection() {
  const { t } = useTranslation();
  const { settings, update } = useSettings();
  const platform = usePlatform();
  return (
    <Rows>
      {platform === "macos" && (
        <Toggle
          label={t("settings.menubar.menuBarText")}
          checked={settings.menuBarText}
          onChange={(v) => void update({ menuBarText: v })}
        />
      )}
      <Toggle
        label={t(
          platform === "macos" ? "settings.menubar.hideDockIcon" : "settings.menubar.hideTaskbar",
        )}
        hint={t("settings.menubar.hideDockIconHint")}
        checked={settings.hideDockIcon}
        onChange={(v) => void update({ hideDockIcon: v })}
      />
      <Toggle
        label={t("settings.menubar.hideDuringFocus")}
        hint={t("settings.menubar.hideDuringFocusHint")}
        checked={settings.hideDuringFocus}
        onChange={(v) => void update({ hideDuringFocus: v })}
      />
    </Rows>
  );
}

function WindowSection() {
  const { t } = useTranslation();
  const { settings, update } = useSettings();
  const [opacity, setOpacity] = useState(settings.miniOpacity);
  return (
    <Rows>
      <Toggle
        label={t("settings.window.miniOnFocus")}
        checked={settings.miniOnFocus}
        onChange={(v) => void update({ miniOnFocus: v })}
      />
      <Row label={t("settings.window.miniOpacity")}>
        <div className="flex items-center gap-3">
          <input
            type="range"
            min={40}
            max={100}
            step={5}
            value={opacity}
            aria-label={t("settings.window.miniOpacity")}
            onChange={(e) => setOpacity(Number(e.target.value))}
            onPointerUp={() => void update({ miniOpacity: opacity })}
            onKeyUp={() => void update({ miniOpacity: opacity })}
            className="w-40 accent-[color:var(--cat)]"
          />
          <span className="w-10 text-right font-mono text-xs text-2 tabular-nums">{opacity}%</span>
        </div>
      </Row>
      <Row label={t("settings.window.miniPlayer")}>
        <button
          type="button"
          onClick={() => void ipc.performAction({ type: "toggleMini" })}
          className="h-8 rounded-lg border border-line bg-card px-3 text-xs text-2 hover:bg-hover hover:text-1"
        >
          {t("settings.window.toggleMini")}
        </button>
      </Row>
    </Rows>
  );
}

function AutomationsSection() {
  const { t } = useTranslation();
  const { settings, update } = useSettings();
  const supported = useSettingsStore((s) => s.status?.dndSupported ?? false);
  const platform = usePlatform();
  const dnd = settings.dnd;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h3 className="label-mono pb-2 text-3">{t("settings.automations.dndTitle")}</h3>
        <Rows>
          <Toggle
            label={t("settings.automations.dnd")}
            hint={t(
              platform === "macos"
                ? "settings.automations.dndHintMac"
                : platform === "linux"
                  ? "settings.automations.dndHintLinux"
                  : "settings.automations.dndHintUnsupported",
            )}
            checked={dnd.enabled}
            disabled={!supported}
            onChange={(v) => void update({ dnd: { ...dnd, enabled: v } })}
          />
          {platform === "macos" && (
            <>
              <TextRow
                label={t("settings.automations.macOn")}
                value={dnd.macOnShortcut}
                placeholder={t("settings.automations.macOnPlaceholder")}
                onCommit={(v) => void update({ dnd: { ...dnd, macOnShortcut: v } })}
              />
              <TextRow
                label={t("settings.automations.macOff")}
                value={dnd.macOffShortcut}
                placeholder={t("settings.automations.macOffPlaceholder")}
                onCommit={(v) => void update({ dnd: { ...dnd, macOffShortcut: v } })}
              />
            </>
          )}
          <Row label={t("settings.automations.systemSettings")}>
            <button
              type="button"
              onClick={() => void ipc.openDndSettings()}
              className="h-8 rounded-lg border border-line bg-card px-3 text-xs text-2 hover:bg-hover hover:text-1"
            >
              {t("settings.automations.openSystemSettings")}
            </button>
          </Row>
        </Rows>
      </div>
      <div>
        <h3 className="label-mono pb-2 text-3">{t("settings.automations.urlTitle")}</h3>
        <p className="pb-2 text-[13px] text-2">{t("settings.automations.urlIntro")}</p>
        <CodeBlock
          lines={[
            "momentum://start?intent=Write%20report&duration=45&categoryName=Work",
            "momentum://start-previous",
            "momentum://pause · resume · toggle · break · finish · abandon",
            "momentum://main · analytics · calendar · settings/shortcuts",
          ]}
        />
      </div>
      <div>
        <h3 className="label-mono pb-2 text-3">{t("settings.automations.cliTitle")}</h3>
        <p className="pb-2 text-[13px] text-2">{t("settings.automations.cliIntro")}</p>
        <CodeBlock
          lines={[
            'momentum start --intent "Write report" --duration 45',
            "momentum status --json",
            "momentum pause · resume · toggle · break · finish · abandon",
            "momentum settings shortcuts · mini · quit",
          ]}
        />
      </div>
    </div>
  );
}

function DeveloperSection() {
  const { t } = useTranslation();
  const [url, setUrl] = useState("momentum://start?intent=Deep%20work&duration=25");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const run = () => {
    setResult(null);
    ipc
      .runUrl(url.trim())
      .then(() => setResult({ ok: true, text: t("settings.developer.ok") }))
      .catch((e: unknown) => setResult({ ok: false, text: String(e) }));
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-2">{t("settings.developer.intro")}</p>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
      >
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          aria-label={t("settings.developer.url")}
          spellCheck={false}
          className="h-9 min-w-0 flex-1 rounded-[var(--radius-input)] border border-line bg-inset px-3 font-mono text-xs text-1 select-text"
        />
        <button
          type="submit"
          className="h-9 rounded-[var(--radius-input)] border border-line bg-card px-4 text-xs text-1 hover:bg-hover"
        >
          {t("settings.developer.run")}
        </button>
      </form>
      {result && (
        <p
          role="status"
          className={`text-xs ${result.ok ? "text-[color:var(--good)]" : "text-[color:var(--bad)]"}`}
        >
          {result.text}
        </p>
      )}
    </div>
  );
}

function AboutSection() {
  const { t } = useTranslation();
  const info = useAppStore((s) => s.info);
  return (
    <div className="flex flex-col gap-2 text-[13px] text-2">
      <p className="text-1">
        Momentum <span className="font-mono text-2">{info?.version}</span>
      </p>
      <p>{t("settings.about.tagline")}</p>
      <p className="font-mono text-xs text-3">
        {info?.platform} · {info?.arch} · schema v{info?.schemaVersion}
      </p>
      <p>{t("settings.about.license")}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

function Rows({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col divide-y divide-[color:var(--border)]">{children}</div>;
}

function Row({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string | null;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-6 py-3">
      <div className="min-w-0">
        <p className="text-[13px] text-1">{label}</p>
        {hint && <p className="pt-0.5 text-xs text-3">{hint}</p>}
        {error && (
          <p role="alert" className="pt-0.5 text-xs text-[color:var(--bad)]">
            {error}
          </p>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Toggle({
  label,
  hint,
  error,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  error?: string | null;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <Row label={label} hint={hint} error={error}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 rounded-full transition-colors disabled:opacity-40 ${
          checked ? "bg-[color:var(--cat)]" : "bg-hover"
        }`}
      >
        <span
          className={`absolute top-0.5 size-4 rounded-full bg-white shadow transition-[left] ${
            checked ? "left-[18px]" : "left-0.5"
          }`}
        />
      </button>
    </Row>
  );
}

function TextRow({
  label,
  value,
  placeholder,
  onCommit,
}: {
  label: string;
  value: string;
  placeholder: string;
  onCommit: (v: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  return (
    <Row label={label}>
      <input
        value={draft}
        placeholder={placeholder}
        aria-label={label}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => draft !== value && onCommit(draft)}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        className="h-8 w-56 rounded-lg border border-line bg-inset px-2.5 text-xs text-1 select-text"
      />
    </Row>
  );
}

function CodeBlock({ lines }: { lines: string[] }) {
  return (
    <pre className="overflow-x-auto rounded-lg border border-line bg-inset p-3 font-mono text-[11px] leading-5 text-2 select-text">
      {lines.join("\n")}
    </pre>
  );
}
