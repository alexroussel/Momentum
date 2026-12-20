import { useEffect, useMemo, useRef, useState } from "react";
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
  Globe,
  AppWindow,
  CalendarDays,
  Hash,
  ListTodo,
  ScanEye,
  Waves,
  User,
  Timer,
  Bell,
  Tags,
  Palette,
  Languages,
  Database,
  Search,
  X,
} from "lucide-react";
import { acceleratorFromEvent, formatAccelerator } from "@/lib/accelerator";
import { ipc, type SystemSettings } from "@/lib/ipc";
import { useAppStore } from "@/stores/app";
import { CodeBlock, Row, Rows, TextRow, Toggle } from "./controls";
import { AppBlockerSection, SiteBlockerSection } from "./BlockerSections";
import {
  AmbientSection,
  CalendarsSection,
  ScriptsAndWebhooks,
  SlackSection,
  TodoSection,
  WindowTrackerSection,
} from "./IntegrationSections";
import {
  AppearanceSection,
  CategoriesSection,
  DataSection,
  LanguageSection,
  ProfileSection,
  SoundsSection,
  TimerSection,
  UpdatesBlock,
} from "./CoreSections";
import { SETTINGS_SECTIONS, useSettingsStore, type SettingsSection } from "@/stores/settings";
import { normalize, searchSettings, type SettingsHit } from "./search";
import { Caps } from "@/components/Caps";

const ICONS: Record<SettingsSection, typeof Info> = {
  general: Settings2,
  profile: User,
  timer: Timer,
  sounds: Bell,
  categories: Tags,
  appearance: Palette,
  language: Languages,
  data: Database,
  shortcuts: Keyboard,
  menubar: PanelTop,
  window: MonitorSmartphone,
  ambient: Waves,
  calendars: CalendarDays,
  slack: Hash,
  todo: ListTodo,
  automations: Workflow,
  "window-tracker": ScanEye,
  "site-blocker": Globe,
  "app-blocker": AppWindow,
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
  const { t, i18n } = useTranslation();
  const section = useSettingsStore((s) => s.section);
  const status = useSettingsStore((s) => s.status);
  const error = useSettingsStore((s) => s.error);
  const close = useSettingsStore((s) => s.close);
  const show = useSettingsStore((s) => s.show);

  const [query, setQuery] = useState("");
  const hits = useMemo(() => searchSettings(query, i18n.language), [query, i18n.language]);
  const searchRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<{ hit: SettingsHit; at: number } | null>(null);
  const openHit = (hit: SettingsHit) => {
    show(hit.section);
    setTarget({ hit, at: Date.now() });
  };
  useHighlight(contentRef, target);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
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
          <div className="relative mb-1">
            <Search
              size={13}
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-3"
            />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && hits[0]) openHit(hits[0]);
                if (e.key === "Escape" && query) {
                  e.preventDefault();
                  setQuery("");
                }
              }}
              placeholder={t("settings.search.placeholder")}
              aria-label={t("settings.search.placeholder")}
              title={`${t("settings.search.placeholder")} (Ctrl+F)`}
              className="h-8 w-full rounded-lg border border-line bg-inset pr-7 pl-7 text-[13px] text-1 outline-none select-text placeholder:text-3 focus:border-[color-mix(in_oklch,var(--cat)_55%,var(--border))] [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  searchRef.current?.focus();
                }}
                aria-label={t("settings.search.clear")}
                className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-3 hover:bg-hover hover:text-1"
              >
                <X size={12} />
              </button>
            )}
          </div>
          {query.trim() !== "" && (
            <SearchResults
              hits={hits}
              query={query}
              current={target?.hit}
              section={section}
              onOpen={openHit}
            />
          )}
          {query.trim() === "" &&
            SETTINGS_SECTIONS.map((s) => {
              const Icon = ICONS[s];
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => show(s)}
                  aria-current={section === s ? "page" : undefined}
                  className={`flex min-h-8 items-center gap-2 rounded-lg px-2.5 py-1 text-left text-[13px] leading-tight transition-colors ${
                    section === s ? "bg-hover text-1" : "text-2 hover:bg-hover hover:text-1"
                  }`}
                >
                  <Icon size={14} strokeWidth={1.5} className="shrink-0" />
                  {t(`settings.sections.${s}`)}
                </button>
              );
            })}
        </nav>
        <div
          key={section}
          ref={contentRef}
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

function SearchResults({
  hits,
  query,
  current,
  section,
  onOpen,
}: {
  hits: SettingsHit[];
  query: string;
  current?: SettingsHit;
  section: SettingsSection;
  onOpen: (hit: SettingsHit) => void;
}) {
  const { t } = useTranslation();
  if (hits.length === 0) {
    return (
      <p role="status" className="px-2.5 py-2 text-xs text-3">
        {t("settings.search.none", { query: query.trim() })}
      </p>
    );
  }
  return (
    <ul aria-label={t("settings.search.results")} className="flex flex-col gap-0.5">
      {hits.map((hit) => {
        const Icon = ICONS[hit.section];
        const active =
          hit.section === section && (current ? current.match === hit.match : !hit.match);
        return (
          <li key={`${hit.section}:${hit.match ?? ""}`}>
            <button
              type="button"
              onClick={() => onOpen(hit)}
              aria-current={active ? "page" : undefined}
              className={`flex w-full items-start gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] leading-tight transition-colors ${
                active ? "bg-hover text-1" : "text-2 hover:bg-hover hover:text-1"
              }`}
            >
              <Icon size={14} strokeWidth={1.5} className="mt-px shrink-0" />
              <span className="min-w-0">
                <span className="block">{hit.match ?? hit.title}</span>
                {hit.match && <span className="block pt-0.5 text-[11px] text-3">{hit.title}</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** After a search result opens its section, scrolls to the matching setting and flashes it. */
function useHighlight(
  contentRef: React.RefObject<HTMLDivElement | null>,
  target: { hit: SettingsHit; at: number } | null,
) {
  useEffect(() => {
    const match = target?.hit.match;
    if (!match) return;
    const needle = normalize(match);
    let tries = 0;
    let flashed: HTMLElement | null = null;
    // Some sections load their data first: look again for a moment.
    const timer = window.setInterval(() => {
      const root = contentRef.current;
      const has = (text: string | null) => normalize(text ?? "").includes(needle);
      // Visible text first, then controls named only by their label (sliders, icon buttons).
      const found = root
        ? ([...root.querySelectorAll<HTMLElement>("p, span, label, button, h3, td, li")].find(
            (el) => has(el.textContent) && ![...el.children].some((c) => has(c.textContent)),
          ) ??
          [...root.querySelectorAll<HTMLElement>("[aria-label], [title], [placeholder]")].find(
            (el) =>
              has(el.getAttribute("aria-label")) ||
              has(el.getAttribute("title")) ||
              has(el.getAttribute("placeholder")),
          ))
        : undefined;
      if (found || ++tries > 20) window.clearInterval(timer);
      if (!found) return;
      flashed =
        found.closest<HTMLElement>("[data-setting]") ??
        (found.matches("p, span, label, button, h3, td, li") ? found : found.parentElement) ??
        found;
      flashed.scrollIntoView?.({ block: "center" });
      flashed.removeAttribute("data-search-hit");
      void flashed.offsetWidth; // restart the animation
      flashed.setAttribute("data-search-hit", "");
    }, 50);
    return () => {
      window.clearInterval(timer);
      flashed?.removeAttribute("data-search-hit");
    };
  }, [contentRef, target]);
}

function Section({ section }: { section: SettingsSection }) {
  switch (section) {
    case "general":
      return <GeneralSection />;
    case "profile":
      return <ProfileSection />;
    case "timer":
      return <TimerSection />;
    case "sounds":
      return <SoundsSection />;
    case "categories":
      return <CategoriesSection />;
    case "appearance":
      return <AppearanceSection />;
    case "language":
      return <LanguageSection />;
    case "data":
      return <DataSection />;
    case "shortcuts":
      return <ShortcutsSection />;
    case "menubar":
      return <MenuBarSection />;
    case "window":
      return <WindowSection />;
    case "ambient":
      return <AmbientSection />;
    case "calendars":
      return <CalendarsSection />;
    case "slack":
      return <SlackSection />;
    case "todo":
      return <TodoSection />;
    case "automations":
      return <AutomationsSection />;
    case "window-tracker":
      return <WindowTrackerSection />;
    case "site-blocker":
      return <SiteBlockerSection />;
    case "app-blocker":
      return <AppBlockerSection />;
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

  const shown = recording
    ? invalid
      ? t("settings.shortcuts.needModifier")
      : t("settings.shortcuts.recording")
    : value
      ? formatAccelerator(value, isMac)
      : t("settings.shortcuts.none");

  return (
    <div className="flex items-center gap-2">
      <button
        ref={ref}
        type="button"
        // Starts with what the button shows (the keys) for voice control.
        aria-label={`${shown}, ${label}`}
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
        {shown}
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
        <h3 className="label-mono pb-2 text-3">
          <Caps>{t("settings.automations.dndTitle")}</Caps>
        </h3>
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
        <h3 className="label-mono pb-2 text-3">
          <Caps>{t("settings.automations.urlTitle")}</Caps>
        </h3>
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
        <h3 className="label-mono pb-2 text-3">
          <Caps>{t("settings.automations.cliTitle")}</Caps>
        </h3>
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
      <ScriptsAndWebhooks />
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
      <UpdatesBlock />
    </div>
  );
}
