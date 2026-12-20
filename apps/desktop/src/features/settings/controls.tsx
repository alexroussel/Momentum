/** Building blocks of the settings sections: labelled rows, switches, text fields. */
import { useId, useState } from "react";

export function Rows({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col divide-y divide-[color:var(--border)]">{children}</div>;
}

export function Row({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string | null;
  /** A function gets the ids of the hint and error, for the control's `aria-describedby`. */
  children: React.ReactNode | ((describedBy: string | undefined) => React.ReactNode);
}) {
  const id = useId();
  const describedBy =
    [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div data-setting className="flex items-center justify-between gap-6 py-3">
      <div className="min-w-0">
        <p className="text-[13px] text-1">{label}</p>
        {hint && (
          <p id={`${id}-hint`} className="pt-0.5 text-xs text-3">
            {hint}
          </p>
        )}
        {error && (
          <p id={`${id}-error`} role="alert" className="pt-0.5 text-xs text-[color:var(--bad)]">
            {error}
          </p>
        )}
      </div>
      <div className="shrink-0">
        {typeof children === "function" ? children(describedBy) : children}
      </div>
    </div>
  );
}

export function Toggle({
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
      {(describedBy) => (
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-label={label}
          aria-describedby={describedBy}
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
      )}
    </Row>
  );
}

export function TextRow({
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

export function CodeBlock({ lines }: { lines: string[] }) {
  return (
    <pre className="overflow-x-auto rounded-lg border border-line bg-inset p-3 font-mono text-[11px] leading-5 text-2 select-text">
      {lines.join("\n")}
    </pre>
  );
}

/** A bounded number with a unit, committed on blur or Enter (clamped, never NaN). */
export function NumberRow({
  label,
  hint,
  value,
  min,
  max,
  unit,
  onCommit,
}: {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  unit?: string;
  onCommit: (v: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const [prev, setPrev] = useState(value);
  if (prev !== value) {
    setPrev(value);
    setDraft(String(value));
  }
  const commit = () => {
    const n = Math.round(Number(draft));
    const v = Number.isFinite(n) && draft.trim() !== "" ? Math.min(max, Math.max(min, n)) : value;
    setDraft(String(v));
    if (v !== value) onCommit(v);
  };
  return (
    <Row label={label} hint={hint}>
      {(describedBy) => (
        <div className="flex items-center gap-2">
          <input
            aria-describedby={describedBy}
            type="number"
            inputMode="numeric"
            min={min}
            max={max}
            value={draft}
            aria-label={label}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            className="h-8 w-20 rounded-lg border border-line bg-inset px-2.5 text-right font-mono text-xs text-1 tabular-nums select-text"
          />
          {unit && <span className="w-10 text-xs text-3">{unit}</span>}
        </div>
      )}
    </Row>
  );
}

export function Button({
  children,
  onClick,
  disabled,
  label,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="flex h-8 items-center gap-1.5 rounded-lg border border-line bg-card px-3 text-xs text-2 hover:bg-hover hover:text-1 disabled:opacity-40"
    >
      {children}
    </button>
  );
}
