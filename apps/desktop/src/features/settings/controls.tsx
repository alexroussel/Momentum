/** Building blocks of the settings sections: labelled rows, switches, text fields. */
import { useState } from "react";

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
