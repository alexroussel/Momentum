/** Settings › Site blocker and App blocker (DESIGN §6, ADR-043 – ADR-046). */
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, RefreshCw, X } from "lucide-react";
import {
  ipc,
  type BlockEntry,
  type BlockKind,
  type BlockList,
  type BlockMode,
  type BlockerSettings,
  type BlockerStatus,
  type RunningApp,
} from "@/lib/ipc";
import { Row, Rows, Toggle } from "./controls";

/** Shown as one-click chips while the focus block list is empty (`SUGGESTED_SITES`). */
const SUGGESTED_SITES = [
  "youtube.com",
  "reddit.com",
  "x.com",
  "facebook.com",
  "instagram.com",
  "tiktok.com",
  "news.ycombinator.com",
];

/** Apps are stored without `.exe` / `.app` and matched case-insensitively (`normalize_app_pattern`). */
const appKey = (pattern: string) => pattern.toLowerCase().replace(/\.(exe|app)$/, "");

function useBlocker() {
  const [status, setStatus] = useState<BlockerStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    ipc.blocker().then(setStatus, (e) => setError(String(e)));
  }, []);

  useEffect(() => {
    load();
    let unlisten: (() => void) | undefined;
    let alive = true;
    void ipc.onBlockerChanged(load).then((u) => (alive ? (unlisten = u) : u()));
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [load]);

  const run = useCallback(async (call: Promise<BlockerStatus>) => {
    try {
      setStatus(await call);
      setError(null);
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    }
  }, []);

  const update = useCallback(
    (patch: Partial<BlockerSettings>) => {
      if (!status) return;
      const next = { ...status.settings, ...patch };
      setStatus({ ...status, settings: next });
      void run(ipc.setBlockerSettings(next));
    },
    [status, run],
  );

  return { status, error, run, update };
}

const button =
  "flex h-8 items-center gap-1.5 rounded-lg border border-line bg-card px-3 text-xs text-2 hover:bg-hover hover:text-1 disabled:opacity-40";

// ---------------------------------------------------------------------------------------------

export function SiteBlockerSection() {
  const { t } = useTranslation();
  const { status, error, run, update } = useBlocker();
  const [list, setList] = useState<BlockList>("focus");
  if (!status) return <p className="text-2">…</p>;
  const { settings } = status;
  const mode = list === "focus" ? settings.focusSitesMode : settings.breakSitesMode;
  const connected = new Set(status.connected.map((c) => c.pairingId));

  return (
    <div className="flex flex-col gap-6">
      {(error || status.serverError) && (
        <p role="alert" className="text-xs text-[color:var(--bad)]">
          {status.serverError
            ? t("blocker.serverError", { port: status.port, error: status.serverError })
            : error}
        </p>
      )}
      <Rows>
        <Toggle
          label={t("blocker.sitesEnabled")}
          hint={t("blocker.sitesEnabledHint")}
          checked={settings.sitesEnabled}
          onChange={(v) => update({ sitesEnabled: v })}
        />
      </Rows>

      <section className="flex flex-col gap-3">
        <h3 className="text-[13px] font-semibold text-1">{t("blocker.extensionTitle")}</h3>
        <p className="text-xs text-3">{t("blocker.extensionIntro")}</p>
        <div className="flex items-center gap-3">
          <span className="text-xs text-2">{t("blocker.pairingCode")}</span>
          <code
            data-testid="pairing-code"
            className="rounded-lg border border-line bg-inset px-3 py-1.5 font-mono text-sm tracking-[0.12em] text-1 select-text"
          >
            {status.pairingCode}
          </code>
          <button
            type="button"
            className={button}
            title={t("blocker.newCode")}
            onClick={() => void run(ipc.newPairingCode())}
          >
            <RefreshCw size={12} /> {t("blocker.newCode")}
          </button>
        </div>
        {status.pairings.length === 0 ? (
          <p className="text-xs text-3">{t("blocker.noBrowser")}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {status.pairings.map((p) => (
              <li key={p.id} className="flex items-center gap-2 text-[13px] text-1">
                <span
                  aria-hidden
                  className={`size-2 rounded-full ${connected.has(p.id) ? "bg-[color:var(--good)]" : "bg-hover"}`}
                />
                <span>{p.browser}</span>
                <span className="text-xs text-3">
                  {connected.has(p.id) ? t("blocker.connected") : t("blocker.notConnected")}
                </span>
                <button
                  type="button"
                  className="ml-auto text-xs text-3 hover:text-1"
                  onClick={() => void run(ipc.removePairing(p.id))}
                >
                  {t("blocker.forget")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <h3 className="text-[13px] font-semibold text-1">{t("blocker.listsTitle")}</h3>
          <Segmented
            label={t("blocker.listsTitle")}
            value={list}
            options={[
              ["focus", t("blocker.lists.focus")],
              ["break", t("blocker.lists.break")],
            ]}
            onChange={setList}
          />
        </div>
        <Segmented
          label={t("blocker.modeLabel")}
          value={mode}
          options={[
            ["block", t("blocker.mode.block")],
            ["allow", t("blocker.mode.allow")],
          ]}
          onChange={(m: BlockMode) =>
            update(list === "focus" ? { focusSitesMode: m } : { breakSitesMode: m })
          }
        />
        <p className="text-xs text-3">
          {mode === "allow" ? t("blocker.modeAllowHint") : t("blocker.modeBlockHint")}
        </p>
        <EntryList
          kind="site"
          list={list}
          mode={mode}
          status={status}
          run={run}
          placeholder="youtube.com"
          suggestions={list === "focus" && mode === "block" ? SUGGESTED_SITES : []}
        />
      </section>

      <Rows>
        <Toggle
          label={t("blocker.emergency")}
          hint={t("blocker.emergencyHint")}
          checked={settings.emergencyEnabled}
          onChange={(v) => update({ emergencyEnabled: v })}
        />
        <Row label={t("blocker.emergencyMinutes")}>
          <input
            type="number"
            min={1}
            max={30}
            value={settings.emergencyMinutes}
            disabled={!settings.emergencyEnabled}
            aria-label={t("blocker.emergencyMinutes")}
            onChange={(e) => {
              const v = Number.parseInt(e.target.value, 10);
              if (Number.isFinite(v)) update({ emergencyMinutes: Math.min(30, Math.max(1, v)) });
            }}
            className="h-8 w-20 rounded-lg border border-line bg-inset px-2.5 text-right font-mono text-xs text-1 disabled:opacity-40"
          />
        </Row>
      </Rows>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

export function AppBlockerSection() {
  const { t } = useTranslation();
  const { status, error, run, update } = useBlocker();
  const [running, setRunning] = useState<RunningApp[] | null>(null);
  if (!status) return <p className="text-2">…</p>;
  const { settings, apps } = status;
  const listed = new Set(
    status.entries
      .filter((e) => e.kind === "app" && e.list === "focus")
      .map((e) => appKey(e.pattern)),
  );

  return (
    <div className="flex flex-col gap-6">
      {error && (
        <p role="alert" className="text-xs text-[color:var(--bad)]">
          {error}
        </p>
      )}
      {apps.limitation === "wayland" && (
        <p className="rounded-lg border border-line bg-inset p-3 text-xs text-2">
          {t("blocker.waylandNote")}
        </p>
      )}
      <Rows>
        <Toggle
          label={t("blocker.appsEnabled")}
          hint={t("blocker.appsEnabledHint")}
          checked={settings.appsEnabled}
          onChange={(v) => update({ appsEnabled: v })}
        />
        <Row label={t("blocker.appAction")} hint={t("blocker.appActionHint")}>
          {(describedBy) => (
            <Segmented
              label={t("blocker.appAction")}
              describedBy={describedBy}
              value={settings.appAction}
              options={[
                ["hide", t("blocker.action.hide"), !apps.hide],
                ["quit", t("blocker.action.quit"), !apps.quit],
              ]}
              onChange={(v) => update({ appAction: v })}
            />
          )}
        </Row>
        <Toggle
          label={t("blocker.appOverlay")}
          checked={settings.appOverlay}
          onChange={(v) => update({ appOverlay: v })}
        />
      </Rows>

      <section className="flex flex-col gap-3">
        <h3 className="text-[13px] font-semibold text-1">{t("blocker.appsTitle")}</h3>
        <p className="text-xs text-3">{t("blocker.appsIntro")}</p>
        <EntryList
          kind="app"
          list="focus"
          mode="block"
          status={status}
          run={run}
          placeholder={t("blocker.appPlaceholder")}
          suggestions={[]}
        />
        <div className="flex flex-col gap-2">
          <button
            type="button"
            className={`${button} self-start`}
            onClick={() => void ipc.runningApps().then(setRunning, () => setRunning([]))}
          >
            <RefreshCw size={12} /> {t("blocker.pickRunning")}
          </button>
          {running && (
            <ul aria-label={t("blocker.runningApps")} className="flex flex-wrap gap-1.5">
              {running.length === 0 && <li className="text-xs text-3">{t("blocker.noRunning")}</li>}
              {running.map((a) => (
                <li key={a.pattern}>
                  <button
                    type="button"
                    disabled={listed.has(appKey(a.pattern))}
                    title={a.pattern}
                    onClick={() => void run(ipc.addBlockEntry("focus", "app", a.pattern, "block"))}
                    className="flex h-7 items-center gap-1 rounded-full border border-line px-2.5 text-xs text-2 hover:bg-hover hover:text-1 disabled:opacity-40"
                  >
                    <Plus size={11} /> {a.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

function EntryList({
  kind,
  list,
  mode,
  status,
  run,
  placeholder,
  suggestions,
}: {
  kind: BlockKind;
  list: BlockList;
  mode: BlockMode;
  status: BlockerStatus;
  run: (call: Promise<BlockerStatus>) => Promise<boolean>;
  placeholder: string;
  suggestions: string[];
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);
  const entries: BlockEntry[] = status.entries.filter(
    (e) => e.kind === kind && e.list === list && e.mode === mode,
  );
  const present = new Set(entries.map((e) => e.pattern));
  const add = async (pattern: string) => {
    if (!pattern.trim()) return;
    const ok = await run(ipc.addBlockEntry(list, kind, pattern, mode));
    setInvalid(!ok);
    if (ok) setDraft("");
  };
  const label = t(kind === "site" ? "blocker.addSite" : "blocker.addApp");

  return (
    <div className="flex flex-col gap-2">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void add(draft);
        }}
      >
        <input
          value={draft}
          placeholder={placeholder}
          aria-label={label}
          aria-invalid={invalid || undefined}
          onChange={(e) => {
            setDraft(e.target.value);
            setInvalid(false);
          }}
          className="h-8 w-64 rounded-lg border border-line bg-inset px-2.5 font-mono text-xs text-1 select-text aria-[invalid]:border-[color:var(--bad)]"
        />
        <button type="submit" className={button} disabled={!draft.trim()}>
          <Plus size={12} /> {t("blocker.add")}
        </button>
      </form>
      {entries.length === 0 ? (
        <p className="text-xs text-3">{t("blocker.emptyList")}</p>
      ) : (
        <ul aria-label={label} className="flex flex-wrap gap-1.5">
          {entries.map((e) => (
            <li
              key={e.id}
              className="flex h-7 items-center gap-1 rounded-full border border-line bg-card pr-1 pl-2.5 font-mono text-xs text-1"
            >
              {e.pattern}
              <button
                type="button"
                aria-label={t("blocker.remove", { pattern: e.pattern })}
                onClick={() => void run(ipc.deleteBlockEntry(e.id))}
                className="grid size-5 place-items-center rounded-full text-3 hover:bg-hover hover:text-1"
              >
                <X size={11} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {suggestions.some((s) => !present.has(s)) && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-3">{t("blocker.suggestions")}</span>
          {suggestions
            .filter((s) => !present.has(s))
            .map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void add(s)}
                className="flex h-6 items-center gap-1 rounded-full border border-dashed border-line px-2 font-mono text-[11px] text-2 hover:bg-hover hover:text-1"
              >
                <Plus size={10} /> {s}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

function Segmented<T extends string>({
  label,
  describedBy,
  value,
  options,
  onChange,
}: {
  label: string;
  describedBy?: string;
  value: T;
  options: [T, string, boolean?][];
  onChange: (v: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-describedby={describedBy}
      className="flex w-fit rounded-lg border border-line bg-inset p-0.5"
    >
      {options.map(([v, text, disabled]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          disabled={disabled}
          onClick={() => onChange(v)}
          className={`h-7 rounded-md px-3 text-xs transition-colors disabled:opacity-40 ${
            value === v ? "bg-card text-1 shadow-sm" : "text-2 hover:text-1"
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
