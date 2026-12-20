/**
 * Settings sections for the core of the app (phase 8): profile, timer, sounds, categories,
 * appearance, language, data and updates. Each one has a deep link (`momentum://settings/<slug>`).
 */
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Download,
  History,
  Moon,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  Sun,
  Trash2,
  Upload,
} from "lucide-react";
import { confirmDialog } from "@/lib/confirm";
import {
  ipc,
  type BackupInfo,
  type CategoryDto,
  type SoundSettings,
  type TimerConfig,
  type UpdateInfo,
} from "@/lib/ipc";
import { SUPPORTED_LANGUAGES } from "@/i18n";
import { useAppStore, type ThemePreference } from "@/stores/app";
import { useTimerStore } from "@/stores/timer";
import { useSettingsStore } from "@/stores/settings";
import { Button, NumberRow, Row, Rows, TextRow, Toggle } from "./controls";
import { Caps } from "@/components/Caps";

const MIN = 60;

function useReportError() {
  return (e: unknown) => useSettingsStore.setState({ error: String(e) });
}

/** The timer configuration, saved field by field (the timer store follows). */
function useTimerConfig() {
  const config = useTimerStore((s) => s.config);
  const fail = useReportError();
  const update = async (patch: Partial<TimerConfig>) => {
    const current = useTimerStore.getState().config;
    if (!current) return;
    try {
      const next = { ...(await ipc.setTimerConfig({ ...current, ...patch })) };
      useTimerStore.setState({ config: next });
      useSettingsStore.setState({ error: null });
      if ("dailyGoal" in patch) await useTimerStore.getState().refreshSessions();
    } catch (e) {
      fail(e);
    }
  };
  return { config, update };
}

function SubTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="label-mono pt-2 pb-1 text-3">
      {typeof children === "string" ? <Caps>{children}</Caps> : children}
    </h3>
  );
}

// ---------------------------------------------------------------------------------------------

export function ProfileSection() {
  const { t } = useTranslation();
  const name = useAppStore((s) => s.prefs.name);
  const setName = useAppStore((s) => s.setName);
  const { config, update } = useTimerConfig();
  if (!config) return null;
  return (
    <Rows>
      <TextRow
        label={t("settings.profile.name")}
        value={name}
        placeholder={t("settings.profile.namePlaceholder")}
        onCommit={(v) => void setName(v)}
      />
      <NumberRow
        label={t("settings.profile.dailyGoal")}
        hint={t("settings.profile.dailyGoalHint")}
        value={config.dailyGoal}
        min={1}
        max={24}
        unit={t("settings.units.sessions")}
        onCommit={(v) => void update({ dailyGoal: v })}
      />
    </Rows>
  );
}

/** The breathing intro before focus: a switch, then its length while on (0 cycles = off). */
function BreathingRows({
  cycles,
  onChange,
}: {
  cycles: number;
  onChange: (cycles: number) => void;
}) {
  const { t } = useTranslation();
  // Turning it back on restores the last length.
  const [last, setLast] = useState(cycles || 1);
  return (
    <>
      <Toggle
        label={t("settings.timer.breathing")}
        hint={t("settings.timer.breathingHint")}
        checked={cycles > 0}
        onChange={(on) => onChange(on ? last : 0)}
      />
      {cycles > 0 && (
        <NumberRow
          label={t("settings.timer.breathingCycles")}
          hint={t("settings.timer.breathingCyclesHint")}
          value={cycles}
          min={1}
          max={10}
          unit={t("settings.units.cycles")}
          onCommit={(v) => {
            setLast(v);
            onChange(v);
          }}
        />
      )}
    </>
  );
}

export function TimerSection() {
  const { t } = useTranslation();
  const { config, update } = useTimerConfig();
  if (!config) return null;
  const m = t("settings.units.min");
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[13px] text-2">{t("settings.timer.intro")}</p>
      <Rows>
        <NumberRow
          label={t("settings.timer.focus")}
          value={Math.round(config.focusDefaultSec / MIN)}
          min={1}
          max={240}
          unit={m}
          onCommit={(v) => void update({ focusDefaultSec: v * MIN })}
        />
        <NumberRow
          label={t("settings.timer.break")}
          value={Math.round(config.breakDefaultSec / MIN)}
          min={1}
          max={120}
          unit={m}
          onCommit={(v) => void update({ breakDefaultSec: v * MIN })}
        />
        <NumberRow
          label={t("settings.timer.longBreak")}
          value={Math.round(config.longBreakSec / MIN)}
          min={1}
          max={120}
          unit={m}
          onCommit={(v) => void update({ longBreakSec: v * MIN })}
        />
        <NumberRow
          label={t("settings.timer.longBreakEvery")}
          hint={t("settings.timer.zeroNever")}
          value={config.longBreakEvery}
          min={0}
          max={12}
          unit={t("settings.units.sessions")}
          onCommit={(v) => void update({ longBreakEvery: v })}
        />
        <Toggle
          label={t("settings.timer.autoStartBreak")}
          hint={t("settings.timer.autoStartBreakHint")}
          checked={config.autoStartBreak}
          onChange={(v) => void update({ autoStartBreak: v })}
        />
        <BreathingRows
          cycles={config.breathingCycles}
          onChange={(breathingCycles) => void update({ breathingCycles })}
        />
        <NumberRow
          label={t("settings.timer.autoValidate")}
          hint={t("settings.timer.zeroNever")}
          value={config.reflectionAutoValidateSec}
          min={0}
          max={600}
          unit={t("settings.units.sec")}
          onCommit={(v) => void update({ reflectionAutoValidateSec: v })}
        />
      </Rows>
    </div>
  );
}

const PREVIEWS = ["start", "end", "presence", "warning"] as const;

export function SoundsSection() {
  const { t } = useTranslation();
  const [sounds, setSounds] = useState<SoundSettings | null>(null);
  const [volume, setVolume] = useState(60);
  const { config, update } = useTimerConfig();
  const fail = useReportError();
  useEffect(() => {
    void ipc.soundSettings().then((s) => {
      setSounds(s);
      setVolume(Math.round((s.volume ?? 0.6) * 100));
    });
  }, []);
  if (!sounds || !config) return null;
  const save = (patch: Partial<SoundSettings>) =>
    void ipc
      .setSoundSettings({ ...sounds, ...patch })
      .then(setSounds)
      .catch(fail);
  const m = t("settings.units.min");
  return (
    <div className="flex flex-col gap-4">
      <Rows>
        <Toggle
          label={t("settings.sounds.enabled")}
          checked={sounds.enabled}
          onChange={(v) => save({ enabled: v })}
        />
        <Row label={t("settings.sounds.volume")}>
          <div className="flex items-center gap-3">
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={volume}
              disabled={!sounds.enabled}
              aria-label={t("settings.sounds.volume")}
              onChange={(e) => setVolume(Number(e.target.value))}
              onPointerUp={() => save({ volume: volume / 100 })}
              onKeyUp={() => save({ volume: volume / 100 })}
              className="w-40 accent-[color:var(--cat)] disabled:opacity-40"
            />
            <span className="w-10 text-right font-mono text-xs text-2 tabular-nums">{volume}%</span>
          </div>
        </Row>
        <Toggle
          label={t("settings.sounds.dialTicks")}
          checked={sounds.dialTicks}
          disabled={!sounds.enabled}
          onChange={(v) => save({ dialTicks: v })}
        />
        <Row label={t("settings.sounds.preview")}>
          <div className="flex gap-1.5">
            {PREVIEWS.map((s) => (
              <Button
                key={s}
                label={t(`settings.sounds.names.${s}`)}
                disabled={!sounds.enabled}
                onClick={() => void ipc.playSound(s)}
              >
                <Play size={12} /> {t(`settings.sounds.names.${s}`)}
              </Button>
            ))}
          </div>
        </Row>
      </Rows>
      <div>
        <SubTitle>{t("settings.sounds.alertsTitle")}</SubTitle>
        <Rows>
          <NumberRow
            label={t("settings.sounds.presence")}
            hint={t("settings.timer.zeroNever")}
            value={Math.round(config.presenceIntervalSec / MIN)}
            min={0}
            max={120}
            unit={m}
            onCommit={(v) => void update({ presenceIntervalSec: v * MIN })}
          />
          <NumberRow
            label={t("settings.sounds.warnBeforeEnd")}
            hint={t("settings.timer.zeroNever")}
            value={Math.round(config.warnBeforeEndSec / MIN)}
            min={0}
            max={60}
            unit={m}
            onCommit={(v) => void update({ warnBeforeEndSec: v * MIN })}
          />
          <NumberRow
            label={t("settings.sounds.tooLong")}
            hint={t("settings.sounds.tooLongHint")}
            value={Math.round(config.tooLongAfterSec / MIN)}
            min={0}
            max={240}
            unit={m}
            onCommit={(v) => void update({ tooLongAfterSec: v * MIN })}
          />
        </Rows>
      </div>
    </div>
  );
}

export function CategoriesSection() {
  const { t } = useTranslation();
  const categories = useTimerStore((s) => s.categories);
  const refresh = useTimerStore((s) => s.refreshCategories);
  const [title, setTitle] = useState("");
  const fail = (e: unknown) =>
    useSettingsStore.setState({
      error: String(e).includes("last category") ? t("categories.deleteLastError") : String(e),
    });
  const run = (p: Promise<unknown>) =>
    void p
      .then(() => refresh())
      .then(() => useSettingsStore.setState({ error: null }))
      .catch(fail);
  const sorted = [...categories].sort(
    (a, b) => Number(a.archived) - Number(b.archived) || a.position - b.position,
  );
  const active = sorted.filter((c) => !c.archived);
  const move = (c: CategoryDto, delta: number) => {
    const ids = active.map((x) => x.id);
    const i = ids.indexOf(c.id);
    const j = i + delta;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    run(ipc.reorderCategories([...ids, ...sorted.filter((x) => x.archived).map((x) => x.id)]));
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-2">{t("settings.categories.intro")}</p>
      <ul className="flex flex-col divide-y divide-[color:var(--border)]">
        {sorted.map((c) => (
          <CategoryRow
            key={c.id}
            category={c}
            first={active[0]?.id === c.id}
            last={active.at(-1)?.id === c.id}
            onSave={(title, color) => run(ipc.updateCategory(c.id, title, color))}
            onMove={(d) => move(c, d)}
            onArchive={() => run(ipc.setCategoryArchived(c.id, !c.archived))}
            onDelete={() =>
              void confirmDialog(t("settings.categories.deleteConfirm", { name: c.title })).then(
                (ok) => ok && run(ipc.deleteCategory(c.id)),
              )
            }
          />
        ))}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) return;
          run(ipc.createCategory(title.trim(), null));
          setTitle("");
        }}
      >
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t("settings.categories.newPlaceholder")}
          aria-label={t("settings.categories.new")}
          maxLength={40}
          className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-inset px-2.5 text-xs text-1 select-text"
        />
        <button
          type="submit"
          disabled={!title.trim()}
          className="flex h-8 items-center gap-1.5 rounded-lg border border-line bg-card px-3 text-xs text-2 hover:bg-hover hover:text-1 disabled:opacity-40"
        >
          <Plus size={12} /> {t("settings.categories.add")}
        </button>
      </form>
    </div>
  );
}

function CategoryRow({
  category: c,
  first,
  last,
  onSave,
  onMove,
  onArchive,
  onDelete,
}: {
  category: CategoryDto;
  first: boolean;
  last: boolean;
  onSave: (title: string, color: string) => void;
  onMove: (delta: number) => void;
  onArchive: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const [title, setTitle] = useState(c.title);
  const icon =
    "flex size-7 items-center justify-center rounded-md text-3 hover:bg-hover hover:text-1 disabled:opacity-30";
  return (
    <li className={`flex items-center gap-2 py-2 ${c.archived ? "opacity-60" : ""}`}>
      <input
        type="color"
        value={c.hexColor}
        aria-label={t("settings.categories.colorOf", { name: c.title })}
        onChange={(e) => onSave(c.title, e.target.value.toUpperCase())}
        className="size-7 shrink-0 cursor-pointer rounded-md border border-line bg-transparent p-0.5"
      />
      <input
        value={title}
        aria-label={t("settings.categories.nameOf", { name: c.title })}
        maxLength={40}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => {
          const v = title.trim();
          if (!v) setTitle(c.title);
          else if (v !== c.title) onSave(v, c.hexColor);
        }}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        className="h-8 min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 text-[13px] text-1 select-text hover:border-line focus:border-line focus:bg-inset"
      />
      {c.archived && (
        <span className="label-mono text-3">
          <Caps>{t("categories.archived")}</Caps>
        </span>
      )}
      {!c.archived && (
        <>
          <button
            type="button"
            className={icon}
            disabled={first}
            onClick={() => onMove(-1)}
            aria-label={`${t("categories.moveUp")} · ${c.title}`}
            title={t("categories.moveUp")}
          >
            <ArrowUp size={14} />
          </button>
          <button
            type="button"
            className={icon}
            disabled={last}
            onClick={() => onMove(1)}
            aria-label={`${t("categories.moveDown")} · ${c.title}`}
            title={t("categories.moveDown")}
          >
            <ArrowDown size={14} />
          </button>
        </>
      )}
      <button
        type="button"
        className={icon}
        onClick={onArchive}
        aria-label={`${t(c.archived ? "categories.unarchive" : "categories.archive")} · ${c.title}`}
        title={t(c.archived ? "categories.unarchive" : "categories.archive")}
      >
        {c.archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
      </button>
      <button
        type="button"
        className={icon}
        onClick={onDelete}
        aria-label={`${t("categories.delete")} · ${c.title}`}
        title={t("categories.delete")}
      >
        <Trash2 size={14} />
      </button>
    </li>
  );
}

const THEMES: { value: ThemePreference; icon: typeof Sun }[] = [
  { value: "dark", icon: Moon },
  { value: "light", icon: Sun },
  { value: "system", icon: Monitor },
];

export function AppearanceSection() {
  const { t } = useTranslation();
  const theme = useAppStore((s) => s.prefs.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  return (
    <div className="flex flex-col gap-4">
      <div role="radiogroup" aria-label={t("appearance.theme")} className="grid grid-cols-3 gap-2">
        {THEMES.map(({ value, icon: Icon }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={theme === value}
            onClick={() => void setTheme(value)}
            className={`flex h-20 flex-col items-center justify-center gap-2 rounded-[var(--radius-card)] border text-[13px] transition-colors ${
              theme === value
                ? "border-[color:var(--cat)] bg-hover text-1"
                : "border-line bg-card text-2 hover:text-1"
            }`}
          >
            <Icon size={18} strokeWidth={1.5} />
            {t(`appearance.themes.${value}`)}
          </button>
        ))}
      </div>
      <p className="text-xs text-3">{t("settings.appearance.accentHint")}</p>
      <p className="text-xs text-3">{t("settings.appearance.motionHint")}</p>
    </div>
  );
}

export function LanguageSection() {
  const { t } = useTranslation();
  const language = useAppStore((s) => s.prefs.language ?? null);
  const setLanguage = useAppStore((s) => s.setLanguage);
  const options: (string | null)[] = [null, ...SUPPORTED_LANGUAGES];
  return (
    <div className="flex flex-col gap-3">
      <div role="radiogroup" aria-label={t("language.label")} className="flex flex-col gap-1">
        {options.map((l) => (
          <button
            key={l ?? "system"}
            type="button"
            role="radio"
            aria-checked={language === l}
            onClick={() => void setLanguage(l)}
            className={`flex h-9 items-center gap-3 rounded-lg px-3 text-left text-[13px] ${
              language === l ? "bg-hover text-1" : "text-2 hover:bg-hover hover:text-1"
            }`}
          >
            <span
              className={`size-3 rounded-full border ${
                language === l ? "border-[color:var(--cat)] bg-[color:var(--cat)]" : "border-line"
              }`}
            />
            {l ? t(`language.names.${l}`) : t("language.system")}
          </button>
        ))}
      </div>
      <p className="text-xs text-3">{t("settings.language.contribute")}</p>
    </div>
  );
}

export function DataSection() {
  const { t, i18n } = useTranslation();
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const reload = () =>
    void ipc
      .listBackups()
      .then(setBackups)
      .catch(() => setBackups([]));
  useEffect(reload, []);
  const fail = (e: unknown) => setNotice(t("journal.data.failed", { error: String(e) }));
  const when = (b: BackupInfo) =>
    new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" }).format(
      b.createdAt,
    );
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[13px] text-2">{t("settings.data.intro")}</p>
      <div className="flex flex-wrap gap-2">
        {(["csv", "json"] as const).map((format) => (
          <Button
            key={format}
            onClick={() =>
              void ipc
                .exportSessions(format)
                .then((n) => n !== null && setNotice(t("journal.data.exported", { count: n })))
                .catch(fail)
            }
          >
            <Download size={12} /> {t("journal.data.export", { format: format.toUpperCase() })}
          </Button>
        ))}
        <Button
          onClick={() =>
            void ipc
              .importSessionsFile()
              .then(
                (r) =>
                  r &&
                  setNotice(
                    t("journal.data.imported", {
                      imported: r.summary.imported,
                      duplicates: r.summary.duplicates,
                      issues: r.issueCount,
                    }),
                  ),
              )
              .catch(fail)
          }
        >
          <Upload size={12} /> {t("journal.data.import")}
        </Button>
        <Button
          onClick={() =>
            void ipc
              .backupNow()
              .then(() => {
                setNotice(t("journal.data.backedUp"));
                reload();
              })
              .catch(fail)
          }
        >
          <Archive size={12} /> {t("journal.data.backupNow")}
        </Button>
      </div>
      {notice && (
        <p role="status" className="text-xs text-2">
          {notice}
        </p>
      )}
      <div>
        <SubTitle>{t("settings.data.backups")}</SubTitle>
        <p className="pb-2 text-xs text-3">{t("settings.data.backupsHint")}</p>
        {backups.length === 0 ? (
          <p className="text-xs text-3">{t("settings.data.noBackups")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-[color:var(--border)]">
            {backups.map((b) => (
              <li key={b.name} className="flex items-center gap-3 py-2 text-[13px] text-2">
                <span className="flex-1">{when(b)}</span>
                <span className="label-mono text-3">
                  <Caps>{t(b.automatic ? "journal.data.auto" : "journal.data.manual")}</Caps>
                </span>
                <Button
                  label={`${t("journal.data.restore")} · ${when(b)}`}
                  onClick={() =>
                    void (async () => {
                      if (
                        !(await confirmDialog(t("journal.data.restoreConfirm", { when: when(b) })))
                      )
                        return;
                      await ipc.restoreBackup(b.name);
                      setNotice(t("journal.data.restored", { when: when(b) }));
                    })().catch(fail)
                  }
                >
                  <History size={12} /> {t("settings.data.restore")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Settings › About: automatic checks, "Check now" and "Restart to update". */
export function UpdatesBlock() {
  const { t } = useTranslation();
  const [auto, setAuto] = useState<boolean | null>(null);
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "checking" }
    | { kind: "upToDate" }
    | { kind: "available"; info: UpdateInfo }
    | { kind: "installing" }
    | { kind: "error"; error: string }
  >({ kind: "idle" });
  useEffect(() => {
    void ipc.autoUpdate().then(setAuto);
  }, []);
  const check = () => {
    setState({ kind: "checking" });
    ipc
      .checkForUpdate()
      .then((info) => setState(info ? { kind: "available", info } : { kind: "upToDate" }))
      .catch((e: unknown) => setState({ kind: "error", error: String(e) }));
  };
  const install = () => {
    setState({ kind: "installing" });
    ipc.installUpdate().catch((e: unknown) => setState({ kind: "error", error: String(e) }));
  };
  return (
    <div className="pt-4">
      <SubTitle>{t("settings.about.updates")}</SubTitle>
      <Rows>
        {auto !== null && (
          <Toggle
            label={t("settings.about.autoCheck")}
            hint={t("settings.about.autoCheckHint")}
            checked={auto}
            onChange={(v) => {
              setAuto(v);
              void ipc.setAutoUpdate(v);
            }}
          />
        )}
        <Row
          label={
            state.kind === "available"
              ? t("update.available", { version: state.info.version })
              : t("settings.about.checkNow")
          }
          hint={
            state.kind === "upToDate"
              ? t("settings.about.upToDate")
              : state.kind === "checking"
                ? t("settings.about.checking")
                : state.kind === "installing"
                  ? t("update.installing")
                  : undefined
          }
          error={state.kind === "error" ? state.error : null}
        >
          {state.kind === "available" || state.kind === "installing" ? (
            <Button onClick={install} disabled={state.kind === "installing"}>
              <RefreshCw size={12} /> {t("update.restart")}
            </Button>
          ) : (
            <Button onClick={check} disabled={state.kind === "checking"}>
              <RefreshCw size={12} className={state.kind === "checking" ? "animate-spin" : ""} />
              {t("settings.about.check")}
            </Button>
          )}
        </Row>
      </Rows>
    </div>
  );
}
