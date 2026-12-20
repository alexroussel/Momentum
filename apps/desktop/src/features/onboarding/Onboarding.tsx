/**
 * First-run onboarding (DESIGN §4.9): four short, skippable screens, then the timer with the
 * cursor in the intention field. Everything chosen here stays editable in Settings.
 */
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, ArrowRight, Check, Plus } from "lucide-react";
import { inTauri, ipc } from "@/lib/ipc";
import { useAppStore } from "@/stores/app";
import { useSettingsStore } from "@/stores/settings";
import { useTimerStore } from "@/stores/timer";
import { Caps } from "@/components/Caps";

const STEPS = 4;
const SUGGESTIONS = ["work", "study", "writing", "code", "reading", "admin", "creative"] as const;
type Preset = "25" | "45" | "50" | "custom";
const PRESETS: Record<Exclude<Preset, "custom">, [number, number]> = {
  "25": [25, 5],
  "45": [45, 15],
  "50": [50, 10],
};

export function Onboarding() {
  const { t } = useTranslation();
  const prefs = useAppStore((s) => s.prefs);
  const config = useTimerStore((s) => s.config);
  const categories = useTimerStore((s) => s.categories);
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const [busy, setBusy] = useState(false);

  const [name, setName] = useState(prefs.name);
  const [goal, setGoal] = useState(config?.dailyGoal ?? 8);
  const existing = categories.filter((c) => !c.archived).map((c) => c.title);
  const [picked, setPicked] = useState<string[]>(() => [
    ...existing.slice(0, 3),
    ...[t("onboarding.suggestions.work"), t("onboarding.suggestions.study")]
      .filter((s) => !existing.some((e) => e.toLowerCase() === s.toLowerCase()))
      .slice(0, Math.max(0, 3 - existing.length)),
  ]);
  const [custom, setCustom] = useState("");
  const [preset, setPreset] = useState<Preset>("25");
  const [focus, setFocus] = useState(25);
  const [rest, setRest] = useState(5);
  const [notifications, setNotifications] = useState(true);
  const [shortcuts, setShortcuts] = useState(true);
  const [extension, setExtension] = useState(false);

  const go = (delta: number) => {
    setDir(delta);
    setStep((s) => Math.min(STEPS - 1, Math.max(0, s + delta)));
  };

  const skip = () => void useAppStore.getState().setOnboarded(true);

  const finish = async () => {
    setBusy(true);
    try {
      await useAppStore.getState().setName(name.trim());
      const [focusMin, breakMin] = preset === "custom" ? [focus, rest] : PRESETS[preset];
      const cfg = await ipc.setTimerConfig({
        ...(config ?? (await ipc.timerConfig())),
        dailyGoal: goal,
        focusDefaultSec: focusMin * 60,
        breakDefaultSec: breakMin * 60,
      });
      useTimerStore.setState({ config: { ...cfg } });
      useTimerStore.getState().setDraft({ minutes: focusMin });

      // Categories: create the new picks, archive the unpicked ones (at least one stays).
      const lower = picked.map((p) => p.toLowerCase());
      for (const title of picked)
        if (!categories.some((c) => c.title.toLowerCase() === title.toLowerCase()))
          await ipc.createCategory(title, null);
      for (const c of categories)
        if (!c.archived && !lower.includes(c.title.toLowerCase()))
          await ipc.setCategoryArchived(c.id, true);
      // The first pick becomes the first category (and the one preselected on the timer).
      const all = await ipc.categories();
      const order = [
        ...lower.map((l) => all.find((c) => c.title.toLowerCase() === l)?.id),
        ...all.map((c) => c.id),
      ].filter((id, i, a): id is string => !!id && a.indexOf(id) === i);
      await ipc.reorderCategories(order);
      await useTimerStore.getState().refreshCategories();
      const first = useTimerStore.getState().categories.find((c) => c.id === order[0]);
      if (first) useTimerStore.getState().setDraft({ categoryId: first.id });
      await useTimerStore.getState().refreshSessions();

      if (!shortcuts) {
        const status = await ipc.systemSettings();
        const none = Object.fromEntries(
          Object.keys(status.settings.shortcuts).map((k) => [k, null]),
        ) as typeof status.settings.shortcuts;
        await ipc.setSystemSettings({ ...status.settings, shortcuts: none });
      }
      if (notifications && inTauri) {
        const n = await import("@tauri-apps/plugin-notification");
        if (!(await n.isPermissionGranted())) await n.requestPermission();
      }
    } catch (e) {
      console.error("onboarding: could not save every choice", e);
    } finally {
      await useAppStore.getState().setOnboarded(true);
      if (extension) useSettingsStore.getState().show("site-blocker");
    }
  };

  const canNext =
    step !== 1 || (picked.length > 0 && picked.length <= 5 && picked.every((p) => p.trim()));
  const toggle = (title: string) =>
    setPicked((p) =>
      p.some((x) => x.toLowerCase() === title.toLowerCase())
        ? p.filter((x) => x.toLowerCase() !== title.toLowerCase())
        : [...p, title],
    );
  const chips = [
    ...existing,
    ...SUGGESTIONS.map((s) => t(`onboarding.suggestions.${s}`)),
    ...picked,
  ].filter((v, i, a) => a.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === i);

  return (
    <section
      aria-label={t("onboarding.title")}
      className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto px-6 pb-6"
    >
      <div className="flex w-full max-w-[440px] flex-col gap-6">
        <div className="flex items-center justify-between">
          <p className="label-mono text-3" aria-live="polite">
            <Caps>{t("onboarding.step", { n: step + 1, total: STEPS })}</Caps>
          </p>
          <button type="button" onClick={skip} className="text-xs text-3 hover:text-1">
            {t("onboarding.skip")}
          </button>
        </div>
        <div className="flex gap-1.5" aria-hidden>
          {Array.from({ length: STEPS }, (_, i) => (
            <span
              key={i}
              className={`h-1 flex-1 rounded-full transition-colors ${
                i <= step ? "bg-[color:var(--cat)]" : "bg-hover"
              }`}
            />
          ))}
        </div>

        <AnimatePresence mode="wait" custom={dir} initial={false}>
          <motion.div
            key={step}
            custom={dir}
            initial={{ opacity: 0, x: dir * 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: dir * -24 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="flex min-h-[300px] flex-col gap-5"
          >
            {step === 0 && (
              <Screen title={t("onboarding.welcome.title")} body={t("onboarding.welcome.body")}>
                <Field label={t("onboarding.welcome.name")}>
                  <AutoFocusInput
                    value={name}
                    onChange={setName}
                    placeholder={t("settings.profile.namePlaceholder")}
                    onEnter={() => go(1)}
                  />
                </Field>
                <Field label={t("onboarding.welcome.goal")} hint={t("onboarding.welcome.goalHint")}>
                  <Stepper
                    value={goal}
                    min={1}
                    max={24}
                    onChange={setGoal}
                    label={t("onboarding.welcome.goal")}
                  />
                </Field>
              </Screen>
            )}
            {step === 1 && (
              <Screen
                title={t("onboarding.categories.title")}
                body={t("onboarding.categories.body")}
              >
                <div
                  role="group"
                  aria-label={t("onboarding.categories.title")}
                  className="flex flex-wrap gap-2"
                >
                  {chips.map((c) => {
                    const on = picked.some((p) => p.toLowerCase() === c.toLowerCase());
                    return (
                      <button
                        key={c}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggle(c)}
                        className={`flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13px] transition-colors ${
                          on
                            ? "border-[color:var(--cat)] bg-hover text-1"
                            : "border-line bg-card text-2 hover:text-1"
                        }`}
                      >
                        {on && <Check size={12} />} {c}
                      </button>
                    );
                  })}
                </div>
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const v = custom.trim();
                    if (v && !picked.some((p) => p.toLowerCase() === v.toLowerCase()))
                      setPicked([...picked, v]);
                    setCustom("");
                  }}
                >
                  <input
                    value={custom}
                    maxLength={40}
                    onChange={(e) => setCustom(e.target.value)}
                    placeholder={t("settings.categories.newPlaceholder")}
                    aria-label={t("settings.categories.new")}
                    className="h-9 min-w-0 flex-1 rounded-[var(--radius-input)] border border-line bg-inset px-3 text-[13px] text-1 select-text"
                  />
                  <button
                    type="submit"
                    aria-label={t("settings.categories.add")}
                    className="flex size-9 items-center justify-center rounded-[var(--radius-input)] border border-line bg-card text-2 hover:text-1"
                  >
                    <Plus size={14} />
                  </button>
                </form>
                <p className="text-xs text-3">
                  {picked.length === 0
                    ? t("onboarding.categories.none")
                    : t("onboarding.categories.count", { count: picked.length })}
                </p>
              </Screen>
            )}
            {step === 2 && (
              <Screen title={t("onboarding.durations.title")} body={t("onboarding.durations.body")}>
                <div
                  role="radiogroup"
                  aria-label={t("onboarding.durations.title")}
                  className="grid grid-cols-2 gap-2"
                >
                  {(["25", "45", "50", "custom"] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      role="radio"
                      aria-checked={preset === p}
                      onClick={() => setPreset(p)}
                      className={`flex flex-col items-start gap-0.5 rounded-[var(--radius-card)] border px-4 py-3 text-left transition-colors ${
                        preset === p
                          ? "border-[color:var(--cat)] bg-hover"
                          : "border-line bg-card hover:bg-hover"
                      }`}
                    >
                      <span className="font-mono text-[15px] text-1 tabular-nums">
                        {p === "custom"
                          ? t("onboarding.durations.custom")
                          : `${PRESETS[p][0]} / ${PRESETS[p][1]}`}
                      </span>
                      <span className="text-xs text-3">
                        {t(`onboarding.durations.presets.${p}`)}
                      </span>
                    </button>
                  ))}
                </div>
                {preset === "custom" && (
                  <div className="flex gap-6">
                    <Field label={t("settings.timer.focus")}>
                      <Stepper
                        value={focus}
                        min={5}
                        max={180}
                        step={5}
                        onChange={setFocus}
                        label={t("settings.timer.focus")}
                        unit={t("settings.units.min")}
                      />
                    </Field>
                    <Field label={t("settings.timer.break")}>
                      <Stepper
                        value={rest}
                        min={1}
                        max={60}
                        onChange={setRest}
                        label={t("settings.timer.break")}
                        unit={t("settings.units.min")}
                      />
                    </Field>
                  </div>
                )}
              </Screen>
            )}
            {step === 3 && (
              <Screen title={t("onboarding.extras.title")} body={t("onboarding.extras.body")}>
                <Check3
                  label={t("onboarding.extras.notifications")}
                  hint={t("onboarding.extras.notificationsHint")}
                  checked={notifications}
                  onChange={setNotifications}
                />
                <Check3
                  label={t("onboarding.extras.shortcuts")}
                  hint={t("onboarding.extras.shortcutsHint")}
                  checked={shortcuts}
                  onChange={setShortcuts}
                />
                <Check3
                  label={t("onboarding.extras.extension")}
                  hint={t("onboarding.extras.extensionHint")}
                  checked={extension}
                  onChange={setExtension}
                />
              </Screen>
            )}
          </motion.div>
        </AnimatePresence>

        <div className="flex items-center justify-between">
          {step > 0 ? (
            <button
              type="button"
              onClick={() => go(-1)}
              className="flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] text-2 hover:bg-hover hover:text-1"
            >
              <ArrowLeft size={14} /> {t("onboarding.back")}
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            disabled={!canNext || busy}
            onClick={() => (step === STEPS - 1 ? void finish() : go(1))}
            className="btn-primary h-10 px-6 disabled:opacity-40"
          >
            <Caps>{step === STEPS - 1 ? t("onboarding.start") : t("onboarding.next")}</Caps>
            <ArrowRight size={14} />
          </button>
        </div>
      </div>
    </section>
  );
}

function Screen({
  title,
  body,
  children,
}: {
  title: string;
  body: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="text-[22px] font-semibold text-1">{title}</h1>
        <p className="text-[13px] leading-relaxed text-2">{body}</p>
      </div>
      {children}
    </>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs text-2">{label}</span>
      {children}
      {hint && <span className="text-xs text-3">{hint}</span>}
    </div>
  );
}

function AutoFocusInput({
  value,
  onChange,
  placeholder,
  onEnter,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  onEnter: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <input
      ref={ref}
      value={value}
      maxLength={60}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => e.key === "Enter" && onEnter()}
      placeholder={placeholder}
      className="h-10 rounded-[var(--radius-input)] border border-line bg-inset px-3 text-[15px] text-1 select-text"
    />
  );
}

function Stepper({
  value,
  min,
  max,
  step = 1,
  unit,
  label,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  label: string;
  onChange: (v: number) => void;
}) {
  const set = (v: number) => onChange(Math.min(max, Math.max(min, v)));
  const btn =
    "flex size-9 items-center justify-center rounded-full border border-line bg-card text-[15px] text-2 hover:text-1 disabled:opacity-30";
  return (
    <div
      role="spinbutton"
      tabIndex={0}
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuetext={unit ? `${value} ${unit}` : String(value)}
      onKeyDown={(e) => {
        if (e.key === "ArrowUp" || e.key === "ArrowRight") set(value + step);
        else if (e.key === "ArrowDown" || e.key === "ArrowLeft") set(value - step);
        else return;
        e.preventDefault();
      }}
      className="flex w-fit items-center gap-3 rounded-full"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        className={btn}
        disabled={value <= min}
        onClick={() => set(value - step)}
      >
        −
      </button>
      <span className="min-w-12 text-center font-mono text-[17px] text-1 tabular-nums">
        {value}
        {unit && <span className="pl-1 text-xs text-3">{unit}</span>}
      </span>
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        className={btn}
        disabled={value >= max}
        onClick={() => set(value + step)}
      >
        +
      </button>
    </div>
  );
}

function Check3({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-[var(--radius-card)] border border-line bg-card px-4 py-3 hover:bg-hover">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 size-4 accent-[color:var(--cat)]"
      />
      <span className="flex flex-col gap-0.5">
        <span className="text-[13px] text-1">{label}</span>
        <span className="text-xs text-3">{hint}</span>
      </span>
    </label>
  );
}
