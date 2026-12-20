/**
 * Settings › Calendars, Slack, To-dos, Automations (scripts & webhooks), Window tracker and
 * Ambient sounds (DESIGN §6.3 – §6.8, ADR-047 – ADR-052). Every source has a "Test" button and
 * shows its last error in words.
 */
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FolderOpen, Pause, Play, Plus, X } from "lucide-react";
import {
  ipc,
  type AccountKind,
  type AmbientSettings,
  type AmbientTrack,
  type AutomationEvent,
  type AutomationRun,
  type CalendarSource,
  type IntegrationsStatus,
  type RemoteCalendar,
  type Template,
} from "@/lib/ipc";
import { formatTimeOfDay } from "@/lib/time";
import { useTimerStore } from "@/stores/timer";
import { Row, Rows, Toggle } from "./controls";
import { Caps } from "@/components/Caps";

const button =
  "flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-card px-3 text-xs text-2 hover:bg-hover hover:text-1 disabled:opacity-40";
const input =
  "h-8 min-w-0 rounded-lg border border-line bg-inset px-2.5 text-xs text-1 select-text";
const select = "h-8 rounded-lg border border-line bg-card px-2 text-xs text-1";

const AUTOMATION_EVENTS: AutomationEvent[] = [
  "session_start",
  "session_pause",
  "session_unpause",
  "session_went_too_long",
  "session_end",
  "break_start",
  "break_went_too_long",
  "break_end",
  "stop_working",
];
const TEMPLATES: Template[] = [
  "quitApp",
  "openApp",
  "spotify",
  "doNotDisturbOn",
  "doNotDisturbOff",
];
const AMBIENT_SOUNDS = ["white", "pink", "brown", "rain", "cafe", "forest", "waves"];
type Phase = "focus" | "overtime" | "break" | "breakOvertime";
const PHASES: Phase[] = ["focus", "overtime", "break", "breakOvertime"];

/** Shared state of the integrations sections (reloaded on `IntegrationsChanged`). */
function useIntegrations() {
  const [status, setStatus] = useState<IntegrationsStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    ipc.integrations().then(setStatus, (e) => setError(String(e)));
  }, []);

  useEffect(() => {
    load();
    let unlisten: (() => void) | undefined;
    let alive = true;
    void ipc.onIntegrationsChanged(load).then((u) => (alive ? (unlisten = u) : u()));
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [load]);

  const run = useCallback(async (call: () => Promise<IntegrationsStatus>) => {
    setBusy(true);
    try {
      setStatus(await call());
      setError(null);
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  return { status, error, busy, run, setStatus };
}

type Result = { ok: boolean; text: string } | "running";

/** A "Test" button with its outcome next to it. */
function TestButton({ onTest }: { onTest: () => Promise<string> }) {
  const { t } = useTranslation();
  const [result, setResult] = useState<Result | null>(null);
  return (
    <span className="flex min-w-0 items-center gap-2">
      {result && result !== "running" && (
        <span
          role="status"
          className={`max-w-64 truncate text-xs ${result.ok ? "text-[color:var(--good)]" : "text-[color:var(--bad)]"}`}
          title={result.text}
        >
          {result.text}
        </span>
      )}
      <button
        type="button"
        className={button}
        disabled={result === "running"}
        onClick={() => {
          setResult("running");
          onTest().then(
            (text) => setResult({ ok: true, text }),
            (e) => setResult({ ok: false, text: String(e) }),
          );
        }}
      >
        {result === "running"
          ? t("settings.integrations.testing")
          : t("settings.integrations.test")}
      </button>
    </span>
  );
}

function ErrorLine({ error }: { error: string | null | undefined }) {
  return error ? (
    <p role="alert" className="pb-3 text-xs text-[color:var(--bad)]">
      {error}
    </p>
  ) : null;
}

function Title({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="label-mono pb-2 text-3">
      {typeof children === "string" ? <Caps>{children}</Caps> : children}
    </h3>
  );
}

// ---------------------------------------------------------------------------------------------
// Calendars
// ---------------------------------------------------------------------------------------------

export function CalendarsSection() {
  const { t } = useTranslation();
  const { status, error, busy, run } = useIntegrations();
  const categories = useTimerStore((s) => s.categories);
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [exported, setExported] = useState<string | null>(null);
  if (!status) return <ErrorLine error={error} />;
  const accounts = status.accounts.filter((a) => a.kind === "google" || a.kind === "outlook");
  const update = (c: CalendarSource, patch: Partial<CalendarSource>) =>
    void run(() => ipc.updateCalendarSource({ ...c, ...patch }));

  return (
    <div className="flex flex-col gap-6">
      <ErrorLine error={error} />
      <div>
        <Title>{t("settings.calendars.shown")}</Title>
        {status.calendars.length === 0 ? (
          <p className="text-[13px] text-3">{t("settings.calendars.none")}</p>
        ) : (
          <Rows>
            {status.calendars.map((c) => (
              <div key={c.id} className="flex flex-col gap-2 py-3">
                <div className="flex items-center gap-2">
                  <span
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ background: c.color ?? "var(--text-3)" }}
                  />
                  <span
                    className="min-w-0 flex-1 truncate text-[13px] text-1"
                    title={c.urlOrAccount}
                  >
                    {c.name}
                  </span>
                  <span className="label-mono shrink-0 text-3">
                    <Caps>{t(`settings.calendars.kind.${c.kind}`)}</Caps>
                  </span>
                  <TestButton
                    onTest={() =>
                      ipc
                        .testCalendar(c.id)
                        .then((n) => t("settings.calendars.testOk", { count: n }))
                    }
                  />
                  <button
                    type="button"
                    aria-label={t("settings.integrations.remove")}
                    title={t("settings.integrations.remove")}
                    className="text-3 hover:text-1"
                    onClick={() => void run(() => ipc.deleteCalendarSource(c.id))}
                  >
                    <X size={14} />
                  </button>
                </div>
                {status.errors[c.id] && (
                  <p role="alert" className="text-xs text-[color:var(--bad)]">
                    {status.errors[c.id]}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-4 pl-4.5 text-xs text-2">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={c.enabled}
                      onChange={(e) => update(c, { enabled: e.target.checked })}
                    />
                    {t("settings.calendars.showInTimeline")}
                  </label>
                  {c.kind !== "ics" && (
                    <>
                      <label className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={c.writeEnabled}
                          onChange={(e) => update(c, { writeEnabled: e.target.checked })}
                        />
                        {t("settings.calendars.write")}
                      </label>
                      {c.writeEnabled && (
                        <select
                          className={select}
                          aria-label={t("settings.calendars.writeCategory")}
                          value={c.categoryId ?? ""}
                          onChange={(e) => update(c, { categoryId: e.target.value || null })}
                        >
                          <option value="">{t("settings.calendars.allCategories")}</option>
                          {categories
                            .filter((cat) => !cat.archived)
                            .map((cat) => (
                              <option key={cat.id} value={cat.id}>
                                {cat.title}
                              </option>
                            ))}
                        </select>
                      )}
                    </>
                  )}
                </div>
              </div>
            ))}
          </Rows>
        )}
      </div>

      <div>
        <Title>{t("settings.calendars.ics")}</Title>
        <p className="pb-2 text-[13px] text-2">{t("settings.calendars.icsIntro")}</p>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => ipc.addIcsCalendar(url, name)).then((ok) => {
              if (ok) {
                setUrl("");
                setName("");
              }
            });
          }}
        >
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://… .ics · webcal://…"
            aria-label={t("settings.calendars.icsUrl")}
            spellCheck={false}
            className={`${input} flex-1 font-mono`}
          />
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("settings.calendars.icsName")}
            aria-label={t("settings.calendars.icsName")}
            className={`${input} w-36`}
          />
          <button type="submit" className={button} disabled={busy || !url.trim()}>
            <Plus size={13} /> {t("settings.calendars.subscribe")}
          </button>
        </form>
      </div>

      <div>
        <Title>{t("settings.calendars.accounts")}</Title>
        <p className="pb-2 text-[13px] text-2">{t("settings.calendars.accountsIntro")}</p>
        <Rows>
          {accounts.map((a) => (
            <AccountCalendars
              key={a.id}
              accountId={a.id}
              label={`${t(`settings.calendars.kind.${a.kind}`)} · ${a.label}`}
              error={status.errors[a.id]}
              onAdd={(cal) => void run(() => ipc.addAccountCalendar(a.id, cal))}
              onRemove={() => void run(() => ipc.removeAccount(a.id))}
            />
          ))}
          {(["google", "outlook"] as AccountKind[]).map((kind) => {
            const ready =
              kind === "google" ? !!status.oauth.googleClientId : !!status.oauth.microsoftClientId;
            return (
              <Row
                key={kind}
                label={t(`settings.calendars.connect.${kind}`)}
                hint={
                  ready ? t("settings.calendars.connectHint") : t("settings.calendars.needClient")
                }
              >
                <button
                  type="button"
                  className={button}
                  disabled={busy || !ready}
                  onClick={() => void run(() => ipc.connectCalendarAccount(kind))}
                >
                  {busy ? t("settings.calendars.waiting") : t("settings.calendars.signIn")}
                </button>
              </Row>
            );
          })}
        </Rows>
        <OAuthClientsForm status={status} onSave={(c) => void run(() => ipc.setOAuthClients(c))} />
      </div>

      <div>
        <Title>{t("settings.calendars.export")}</Title>
        <Row label={t("settings.calendars.exportLabel")} hint={exported ?? undefined}>
          <button
            type="button"
            className={button}
            onClick={() =>
              void ipc.exportCalendar().then(
                (n) => n !== null && setExported(t("settings.calendars.exported", { count: n })),
                (e) => setExported(String(e)),
              )
            }
          >
            {t("settings.calendars.exportButton")}
          </button>
        </Row>
      </div>
    </div>
  );
}

function AccountCalendars({
  accountId,
  label,
  error,
  onAdd,
  onRemove,
}: {
  accountId: string;
  label: string;
  error: string | undefined;
  onAdd: (c: RemoteCalendar) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [list, setList] = useState<RemoteCalendar[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-2 py-3">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[13px] text-1">{label}</span>
        <button
          type="button"
          className={button}
          onClick={() =>
            ipc.accountCalendars(accountId).then(
              (l) => {
                setList(l);
                setListError(null);
              },
              (e) => setListError(String(e)),
            )
          }
        >
          {t("settings.calendars.addCalendar")}
        </button>
        <button type="button" className={button} onClick={onRemove}>
          {t("settings.integrations.disconnect")}
        </button>
      </div>
      <ErrorLine error={listError ?? error} />
      {list && (
        <div className="flex flex-wrap gap-1.5">
          {list.map((c) => (
            <button
              key={c.id}
              type="button"
              className={button}
              onClick={() => {
                onAdd(c);
                setList(list.filter((x) => x.id !== c.id));
              }}
            >
              <span
                className="size-2 rounded-full"
                style={{ background: c.color ?? "var(--text-3)" }}
              />
              {c.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function OAuthClientsForm({
  status,
  onSave,
}: {
  status: IntegrationsStatus;
  onSave: (c: IntegrationsStatus["oauth"]) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(status.oauth);
  const field = (key: keyof typeof draft, label: string, secret = false) => (
    <label className="flex items-center justify-between gap-4 text-xs text-2">
      {label}
      <input
        type={secret ? "password" : "text"}
        value={draft[key]}
        spellCheck={false}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
        className={`${input} w-72 font-mono`}
      />
    </label>
  );
  return (
    <details className="mt-3 rounded-lg border border-line p-3">
      <summary className="cursor-pointer text-xs text-2">{t("settings.calendars.clients")}</summary>
      <p className="py-2 text-xs text-3">{t("settings.calendars.clientsIntro")}</p>
      <div className="flex flex-col gap-2">
        {field("googleClientId", t("settings.calendars.googleClientId"))}
        {field("googleClientSecret", t("settings.calendars.googleClientSecret"), true)}
        {field("microsoftClientId", t("settings.calendars.microsoftClientId"))}
        <div className="flex justify-end">
          <button type="button" className={button} onClick={() => onSave(draft)}>
            {t("settings.integrations.save")}
          </button>
        </div>
      </div>
    </details>
  );
}

// ---------------------------------------------------------------------------------------------
// Slack
// ---------------------------------------------------------------------------------------------

export function SlackSection() {
  const { t } = useTranslation();
  const { status, error, busy, run } = useIntegrations();
  const [token, setToken] = useState("");
  if (!status) return <ErrorLine error={error} />;
  const slack = status.slack;
  const workspaces = status.accounts.filter((a) => a.kind === "slack");
  const set = (patch: Partial<typeof slack>) =>
    void run(() => ipc.setSlackSettings({ ...slack, ...patch }));
  return (
    <div className="flex flex-col gap-6">
      <ErrorLine error={error} />
      <Rows>
        <Toggle
          label={t("settings.slack.enabled")}
          hint={t("settings.slack.enabledHint")}
          checked={slack.enabled}
          onChange={(v) => set({ enabled: v })}
        />
        <Toggle
          label={t("settings.slack.shareIntent")}
          checked={slack.shareIntent}
          onChange={(v) => set({ shareIntent: v })}
        />
        <Toggle
          label={t("settings.slack.snooze")}
          checked={slack.snooze}
          onChange={(v) => set({ snooze: v })}
        />
        <Row label={t("settings.slack.emoji")}>
          <input
            defaultValue={slack.emoji}
            aria-label={t("settings.slack.emoji")}
            onBlur={(e) => e.target.value !== slack.emoji && set({ emoji: e.target.value })}
            className={`${input} w-32 font-mono`}
          />
        </Row>
      </Rows>
      <div>
        <Title>{t("settings.slack.workspaces")}</Title>
        <Rows>
          {workspaces.map((w) => (
            <Row key={w.id} label={w.label} error={status.errors[w.id]}>
              <span className="flex items-center gap-2">
                <TestButton onTest={() => ipc.testSlack(w.id)} />
                <button
                  type="button"
                  className={button}
                  onClick={() => void run(() => ipc.removeAccount(w.id))}
                >
                  {t("settings.integrations.disconnect")}
                </button>
              </span>
            </Row>
          ))}
        </Rows>
        <p className="pt-3 pb-2 text-[13px] text-2">{t("settings.slack.tokenIntro")}</p>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => ipc.connectSlack(token)).then((ok) => ok && setToken(""));
          }}
        >
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="xoxp-…"
            aria-label={t("settings.slack.token")}
            className={`${input} flex-1 font-mono`}
          />
          <button type="submit" className={button} disabled={busy || !token.trim()}>
            {t("settings.integrations.connect")}
          </button>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// To-dos
// ---------------------------------------------------------------------------------------------

const TASK_SERVICES: AccountKind[] = ["todoist", "linear", "github"];

export function TodoSection() {
  const { t } = useTranslation();
  const { status, error, busy, run } = useIntegrations();
  const [kind, setKind] = useState<AccountKind>("todoist");
  const [token, setToken] = useState("");
  if (!status) return <ErrorLine error={error} />;
  const accounts = status.accounts.filter((a) => TASK_SERVICES.includes(a.kind));
  const tasks = status.tasks;
  const count = (n: number) => t("settings.todo.testOk", { count: n });
  return (
    <div className="flex flex-col gap-6">
      <ErrorLine error={error} />
      <p className="text-[13px] text-2">{t("settings.todo.intro")}</p>
      <Rows>
        <Toggle
          label={t("settings.todo.complete")}
          hint={t("settings.todo.completeHint")}
          checked={tasks.completeOnFinish}
          onChange={(v) => void run(() => ipc.setTaskSettings({ ...tasks, completeOnFinish: v }))}
        />
      </Rows>
      <div>
        <Title>{t("settings.todo.services")}</Title>
        <Rows>
          {accounts.map((a) => (
            <Row
              key={a.id}
              label={`${t(`settings.todo.kind.${a.kind}`)} · ${a.label}`}
              error={status.errors[a.id]}
            >
              <span className="flex items-center gap-2">
                <TestButton onTest={() => ipc.testTaskSource(a.id).then(count)} />
                <button
                  type="button"
                  className={button}
                  onClick={() => void run(() => ipc.removeAccount(a.id))}
                >
                  {t("settings.integrations.disconnect")}
                </button>
              </span>
            </Row>
          ))}
        </Rows>
        <p className="pt-3 pb-2 text-[13px] text-2">{t(`settings.todo.tokenHint.${kind}`)}</p>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => ipc.connectTaskAccount(kind, token)).then((ok) => ok && setToken(""));
          }}
        >
          <select
            className={select}
            value={kind}
            aria-label={t("settings.todo.service")}
            onChange={(e) => setKind(e.target.value as AccountKind)}
          >
            {TASK_SERVICES.map((k) => (
              <option key={k} value={k}>
                {t(`settings.todo.kind.${k}`)}
              </option>
            ))}
          </select>
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={t("settings.todo.token")}
            aria-label={t("settings.todo.token")}
            className={`${input} flex-1 font-mono`}
          />
          <button type="submit" className={button} disabled={busy || !token.trim()}>
            {t("settings.integrations.connect")}
          </button>
        </form>
      </div>
      <div>
        <Title>{t("settings.todo.local")}</Title>
        <Rows>
          <Row
            label={t("settings.todo.markdown")}
            hint={tasks.markdownPath ?? t("settings.todo.markdownHint")}
            error={status.errors.markdown}
          >
            <span className="flex items-center gap-2">
              {tasks.markdownPath && (
                <TestButton onTest={() => ipc.testTaskSource("markdown").then(count)} />
              )}
              <button
                type="button"
                className={button}
                onClick={() =>
                  void ipc
                    .pickMarkdownFile()
                    .then(
                      (path) =>
                        path &&
                        void run(() => ipc.setTaskSettings({ ...tasks, markdownPath: path })),
                    )
                }
              >
                {t("settings.todo.choose")}
              </button>
              {tasks.markdownPath && (
                <button
                  type="button"
                  aria-label={t("settings.integrations.remove")}
                  className="text-3 hover:text-1"
                  onClick={() =>
                    void run(() => ipc.setTaskSettings({ ...tasks, markdownPath: null }))
                  }
                >
                  <X size={14} />
                </button>
              )}
            </span>
          </Row>
          {status.thingsAvailable && (
            <Row label={t("settings.todo.things")} error={status.errors.things}>
              <span className="flex items-center gap-2">
                {tasks.thingsEnabled && (
                  <TestButton onTest={() => ipc.testTaskSource("things").then(count)} />
                )}
                <input
                  type="checkbox"
                  aria-label={t("settings.todo.things")}
                  checked={tasks.thingsEnabled}
                  onChange={(e) =>
                    void run(() =>
                      ipc.setTaskSettings({ ...tasks, thingsEnabled: e.target.checked }),
                    )
                  }
                />
              </span>
            </Row>
          )}
        </Rows>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Automations: scripts, templates, webhooks, run log
// ---------------------------------------------------------------------------------------------

export function ScriptsAndWebhooks() {
  const { t, i18n } = useTranslation();
  const { status, error, busy, run } = useIntegrations();
  const [runs, setRuns] = useState<AutomationRun[]>([]);
  const [hookEvent, setHookEvent] = useState<AutomationEvent>("session_start");
  const [hookUrl, setHookUrl] = useState("");
  const [tplEvent, setTplEvent] = useState<AutomationEvent>("session_start");
  const [template, setTemplate] = useState<Template>("quitApp");
  const [arg, setArg] = useState("");

  useEffect(() => {
    if (status) void ipc.automationRuns().then(setRuns, () => {});
  }, [status]);

  if (!status) return <ErrorLine error={error} />;
  const settings = status.automations;
  const needsArg = template === "quitApp" || template === "openApp" || template === "spotify";
  const eventLabel = (e: string) => t(`settings.scripts.events.${e}`, { defaultValue: e });

  return (
    <div className="flex flex-col gap-6">
      <ErrorLine error={error} />
      <div>
        <Title>{t("settings.scripts.title")}</Title>
        <p className="pb-2 text-[13px] text-2">{t("settings.scripts.intro")}</p>
        <Rows>
          <Toggle
            label={t("settings.scripts.enabled")}
            hint={t("settings.scripts.enabledHint")}
            checked={settings.scriptsEnabled}
            onChange={(v) =>
              void run(() => ipc.setAutomationSettings({ ...settings, scriptsEnabled: v }))
            }
          />
          <Row label={t("settings.scripts.folder")} hint={status.scriptsDir}>
            <button type="button" className={button} onClick={() => void ipc.openScriptsFolder()}>
              <FolderOpen size={13} /> {t("settings.scripts.open")}
            </button>
          </Row>
          <Row label={t("settings.scripts.timeout")}>
            <span className="flex items-center gap-2 text-xs text-2">
              <input
                type="number"
                min={1}
                max={600}
                defaultValue={settings.timeoutSec}
                aria-label={t("settings.scripts.timeout")}
                onBlur={(e) => {
                  const v = Number(e.target.value);
                  if (v && v !== settings.timeoutSec) {
                    void run(() => ipc.setAutomationSettings({ ...settings, timeoutSec: v }));
                  }
                }}
                className={`${input} w-20 text-right`}
              />
              s
            </span>
          </Row>
        </Rows>
        <table className="mt-3 w-full text-xs">
          <tbody className="divide-y divide-[color:var(--border)]">
            {AUTOMATION_EVENTS.map((e) => {
              const script = status.scripts.find((s) => s.event === e);
              const hooks = status.webhooks.filter((w) => w.event === e).length;
              return (
                <tr key={e}>
                  <td className="py-2 text-1">{eventLabel(e)}</td>
                  <td className="truncate py-2 font-mono text-[11px] text-3" title={script?.path}>
                    {script ? script.path.split(/[\\/]/).pop() : "—"}
                    {hooks > 0 && ` · ${t("settings.scripts.webhookCount", { count: hooks })}`}
                  </td>
                  <td className="py-2 text-right">
                    {(script || hooks > 0) && (
                      <TestButton
                        onTest={() =>
                          ipc
                            .testAutomation(e)
                            .then((n) => t("settings.scripts.testOk", { count: n }))
                        }
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div>
        <Title>{t("settings.scripts.templates")}</Title>
        <p className="pb-2 text-[13px] text-2">{t("settings.scripts.templatesIntro")}</p>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => ipc.writeAutomationTemplate(tplEvent, template, arg)).then(
              (ok) => ok && setArg(""),
            );
          }}
        >
          <select
            className={select}
            value={tplEvent}
            aria-label={t("settings.scripts.event")}
            onChange={(e) => setTplEvent(e.target.value as AutomationEvent)}
          >
            {AUTOMATION_EVENTS.map((e) => (
              <option key={e} value={e}>
                {eventLabel(e)}
              </option>
            ))}
          </select>
          <select
            className={select}
            value={template}
            aria-label={t("settings.scripts.template")}
            onChange={(e) => setTemplate(e.target.value as Template)}
          >
            {TEMPLATES.map((tp) => (
              <option key={tp} value={tp}>
                {t(`settings.scripts.tpl.${tp}`)}
              </option>
            ))}
          </select>
          {needsArg && (
            <input
              value={arg}
              onChange={(e) => setArg(e.target.value)}
              placeholder={t(
                template === "spotify"
                  ? "settings.scripts.uriPlaceholder"
                  : "settings.scripts.appPlaceholder",
              )}
              aria-label={t("settings.scripts.argument")}
              className={`${input} min-w-40 flex-1`}
            />
          )}
          <button type="submit" className={button} disabled={busy || (needsArg && !arg.trim())}>
            {t("settings.scripts.create")}
          </button>
        </form>
      </div>

      <div>
        <Title>{t("settings.scripts.webhooks")}</Title>
        <p className="pb-2 text-[13px] text-2">{t("settings.scripts.webhooksIntro")}</p>
        <Rows>
          {status.webhooks.map((w) => (
            <div key={w.id} className="flex items-center gap-2 py-2 text-xs">
              <input
                type="checkbox"
                aria-label={t("settings.scripts.webhookEnabled")}
                checked={w.enabled}
                onChange={(e) => void run(() => ipc.setAutomationEnabled(w.id, e.target.checked))}
              />
              <span className="w-36 shrink-0 text-2">{eventLabel(w.event)}</span>
              <span
                className="min-w-0 flex-1 truncate font-mono text-[11px] text-1"
                title={w.target}
              >
                {w.target}
              </span>
              <button
                type="button"
                aria-label={t("settings.integrations.remove")}
                className="text-3 hover:text-1"
                onClick={() => void run(() => ipc.deleteAutomation(w.id))}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </Rows>
        <form
          className="flex gap-2 pt-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => ipc.addWebhook(hookEvent, hookUrl)).then((ok) => ok && setHookUrl(""));
          }}
        >
          <select
            className={select}
            value={hookEvent}
            aria-label={t("settings.scripts.event")}
            onChange={(e) => setHookEvent(e.target.value as AutomationEvent)}
          >
            {AUTOMATION_EVENTS.map((e) => (
              <option key={e} value={e}>
                {eventLabel(e)}
              </option>
            ))}
          </select>
          <input
            value={hookUrl}
            onChange={(e) => setHookUrl(e.target.value)}
            placeholder="https://example.com/hook"
            aria-label={t("settings.scripts.webhookUrl")}
            spellCheck={false}
            className={`${input} flex-1 font-mono`}
          />
          <button type="submit" className={button} disabled={busy || !hookUrl.trim()}>
            <Plus size={13} /> {t("settings.scripts.addWebhook")}
          </button>
        </form>
      </div>

      <div>
        <Title>{t("settings.scripts.log")}</Title>
        {runs.length === 0 ? (
          <p className="text-[13px] text-3">{t("settings.scripts.logEmpty")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-[color:var(--border)] text-xs">
            {runs.slice(0, 30).map((r) => (
              <li key={r.id}>
                <details>
                  <summary className="flex cursor-pointer items-center gap-2 py-1.5">
                    <span
                      className={`size-1.5 shrink-0 rounded-full ${r.ok ? "bg-[color:var(--good)]" : "bg-[color:var(--bad)]"}`}
                    />
                    <span className="w-12 shrink-0 font-mono text-[11px] text-3 tabular-nums">
                      {formatTimeOfDay(r.startedAt ?? 0, i18n.language)}
                    </span>
                    <span className="w-32 shrink-0 truncate text-2">{eventLabel(r.event)}</span>
                    <span
                      className="min-w-0 flex-1 truncate font-mono text-[11px] text-1"
                      title={r.target}
                    >
                      {r.target.split(/[\\/]/).pop()}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-3">
                      {r.exitCode ?? "—"} · {r.durationMs ?? 0} ms
                    </span>
                  </summary>
                  <pre className="mb-2 max-h-40 overflow-auto rounded-md border border-line bg-inset p-2 font-mono text-[11px] whitespace-pre-wrap text-2 select-text">
                    {r.output || t("settings.scripts.noOutput")}
                  </pre>
                </details>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Window tracker
// ---------------------------------------------------------------------------------------------

export function WindowTrackerSection() {
  const { t } = useTranslation();
  const { status, error, busy, run } = useIntegrations();
  const categories = useTimerStore((s) => s.categories);
  const [keyword, setKeyword] = useState("");
  const [categoryId, setCategoryId] = useState<string>("");
  if (!status) return <ErrorLine error={error} />;
  const tracker = status.tracker;
  const catName = (id: string | null) => categories.find((c) => c.id === id)?.title;
  return (
    <div className="flex flex-col gap-6">
      <ErrorLine error={error} />
      <p className="text-[13px] text-2">{t("settings.tracker.intro")}</p>
      <Rows>
        <Toggle
          label={t("settings.tracker.enabled")}
          checked={tracker.enabled}
          onChange={(v) => void run(() => ipc.setTrackerSettings({ ...tracker, enabled: v }))}
        />
        <Row label={t("settings.tracker.cooldown")} hint={t("settings.tracker.cooldownHint")}>
          {(describedBy) => (
            <span className="flex items-center gap-2 text-xs text-2">
              <input
                type="number"
                min={5}
                max={480}
                defaultValue={tracker.cooldownMin}
                aria-label={t("settings.tracker.cooldown")}
                aria-describedby={describedBy}
                onBlur={(e) => {
                  const v = Number(e.target.value);
                  if (v && v !== tracker.cooldownMin) {
                    void run(() => ipc.setTrackerSettings({ ...tracker, cooldownMin: v }));
                  }
                }}
                className={`${input} w-20 text-right`}
              />
              min
            </span>
          )}
        </Row>
      </Rows>
      <div>
        <Title>{t("settings.tracker.keywords")}</Title>
        <Rows>
          {status.trackerRules.map((r) => (
            <div key={r.id} className="flex items-center gap-2 py-2 text-[13px]">
              <span className="min-w-0 flex-1 truncate text-1">{r.keyword}</span>
              {r.categoryId && <span className="text-xs text-3">{catName(r.categoryId)}</span>}
              <TestButton
                onTest={() =>
                  ipc
                    .testTrackerPrompt(r.keyword, r.categoryId)
                    .then(() => t("settings.tracker.shown"))
                }
              />
              <button
                type="button"
                aria-label={t("settings.integrations.remove")}
                className="text-3 hover:text-1"
                onClick={() => void run(() => ipc.deleteTrackerRule(r.id))}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </Rows>
        <form
          className="flex gap-2 pt-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => ipc.addTrackerRule(keyword, categoryId || null)).then(
              (ok) => ok && setKeyword(""),
            );
          }}
        >
          <input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder={t("settings.tracker.keywordPlaceholder")}
            aria-label={t("settings.tracker.keyword")}
            className={`${input} flex-1`}
          />
          <select
            className={select}
            value={categoryId}
            aria-label={t("settings.tracker.category")}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            <option value="">{t("settings.tracker.noCategory")}</option>
            {categories
              .filter((c) => !c.archived)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
          </select>
          <button type="submit" className={button} disabled={busy || keyword.trim().length < 2}>
            <Plus size={13} /> {t("settings.tracker.add")}
          </button>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Ambient sounds
// ---------------------------------------------------------------------------------------------

export function AmbientSection() {
  const { t } = useTranslation();
  const { status, error, run, setStatus } = useIntegrations();
  const [playing, setPlaying] = useState<Phase | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  // Leaving the section stops the preview.
  useEffect(() => () => void ipc.previewAmbient(null), []);

  if (!status) return <ErrorLine error={error} />;
  const ambient = status.ambient;
  const save = (next: AmbientSettings) => {
    setStatus({ ...status, ambient: next });
    void run(() => ipc.setAmbientSettings(next));
  };
  const setTrack = (phase: Phase, track: AmbientTrack) => {
    save({ ...ambient, [phase]: track });
    if (playing === phase) void ipc.previewAmbient(track);
  };
  const soundName = (s: string) =>
    s.startsWith("file:") ? s.slice(5) : t(`settings.ambient.sounds.${s || "none"}`);
  const options = ["", ...AMBIENT_SOUNDS, ...status.ambientFiles.map((f) => `file:${f}`)];

  return (
    <div className="flex flex-col gap-6">
      <ErrorLine error={error ?? importError} />
      <p className="text-[13px] text-2">{t("settings.ambient.intro")}</p>
      <Rows>
        <Toggle
          label={t("settings.ambient.enabled")}
          checked={ambient.enabled}
          onChange={(v) => save({ ...ambient, enabled: v })}
        />
        <Row label={t("settings.ambient.master")}>
          <Volume
            value={ambient.master ?? 0.6}
            label={t("settings.ambient.master")}
            onCommit={(v) => save({ ...ambient, master: v })}
          />
        </Row>
        <Row label={t("settings.ambient.crossfade")}>
          <span className="flex items-center gap-2 text-xs text-2">
            <input
              type="number"
              min={0}
              max={30}
              step={0.5}
              defaultValue={ambient.crossfadeSec ?? 3}
              aria-label={t("settings.ambient.crossfade")}
              onBlur={(e) => save({ ...ambient, crossfadeSec: Number(e.target.value) })}
              className={`${input} w-20 text-right`}
            />
            s
          </span>
        </Row>
      </Rows>
      <div>
        <Title>{t("settings.ambient.phases")}</Title>
        <Rows>
          {PHASES.map((phase) => {
            const track = ambient[phase];
            return (
              <Row key={phase} label={t(`settings.ambient.phase.${phase}`)}>
                <span className="flex items-center gap-2">
                  <select
                    className={select}
                    value={track.sound}
                    aria-label={t(`settings.ambient.phase.${phase}`)}
                    onChange={(e) => setTrack(phase, { ...track, sound: e.target.value })}
                  >
                    {options.map((o) => (
                      <option key={o} value={o}>
                        {soundName(o)}
                      </option>
                    ))}
                  </select>
                  <Volume
                    value={track.volume ?? 0.5}
                    label={t("settings.ambient.volume")}
                    onCommit={(v) => setTrack(phase, { ...track, volume: v })}
                  />
                  <button
                    type="button"
                    className={button}
                    disabled={!track.sound}
                    aria-label={t(
                      playing === phase ? "settings.ambient.stop" : "settings.ambient.preview",
                    )}
                    title={t(
                      playing === phase ? "settings.ambient.stop" : "settings.ambient.preview",
                    )}
                    onClick={() => {
                      const next = playing === phase ? null : phase;
                      setPlaying(next);
                      void ipc.previewAmbient(next ? track : null);
                    }}
                  >
                    {playing === phase ? <Pause size={13} /> : <Play size={13} />}
                  </button>
                </span>
              </Row>
            );
          })}
        </Rows>
      </div>
      <div>
        <Title>{t("settings.ambient.files")}</Title>
        <p className="pb-2 text-[13px] text-2">{t("settings.ambient.filesIntro")}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          {status.ambientFiles.map((f) => (
            <span
              key={f}
              className="flex h-7 items-center gap-1.5 rounded-full border border-line bg-card pr-1.5 pl-3 text-xs text-1"
            >
              {f}
              <button
                type="button"
                aria-label={t("settings.integrations.remove")}
                className="text-3 hover:text-1"
                onClick={() => void run(() => ipc.deleteAmbientSound(f))}
              >
                <X size={12} />
              </button>
            </span>
          ))}
          <button
            type="button"
            className={button}
            onClick={() =>
              void ipc.importAmbientSound().then(
                () => setImportError(null),
                (e) => setImportError(String(e)),
              )
            }
          >
            <Plus size={13} /> {t("settings.ambient.import")}
          </button>
        </div>
      </div>
    </div>
  );
}

function Volume({
  value,
  label,
  onCommit,
}: {
  value: number;
  label: string;
  onCommit: (v: number) => void;
}) {
  const [v, setV] = useState(Math.round(value * 100));
  return (
    <span className="flex items-center gap-2">
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={v}
        aria-label={label}
        onChange={(e) => setV(Number(e.target.value))}
        onPointerUp={() => onCommit(v / 100)}
        onKeyUp={() => onCommit(v / 100)}
        className="w-24 accent-[color:var(--cat)]"
      />
      <span className="w-8 text-right font-mono text-[11px] text-2 tabular-nums">{v}%</span>
    </span>
  );
}
