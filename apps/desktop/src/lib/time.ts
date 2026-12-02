/** Duration parsing and formatting shared by the timer UI. */

/**
 * Parses what a user may type into the dial: "45", "45m", "1h30", "1h 30m", "1:30", "90 min",
 * "2h". A leading "-" means a break. Returns signed whole minutes, or null if not understood.
 */
export function parseDuration(input: string): number | null {
  const s = input.trim().toLowerCase().replace(/\s+/g, "");
  if (!s) return null;
  const sign = s.startsWith("-") ? -1 : 1;
  const body = s.replace(/^[-+]/, "");

  let minutes: number | null = null;
  let m: RegExpMatchArray | null;
  if ((m = body.match(/^(\d{1,3})(?:m|min|mn)?$/))) {
    minutes = Number(m[1]);
  } else if ((m = body.match(/^(\d{1,2})[:h](\d{1,2})?(?:m|min|mn)?$/))) {
    const mins = Number(m[2] ?? 0);
    if (mins >= 60) return null;
    minutes = Number(m[1]) * 60 + mins;
  }
  if (minutes === null || minutes === 0) return null;
  return sign * minutes;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 45:00, 1:05:00 — floors to the second so a countdown never shows a second too early. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** Countdown display: rounds up so "25:00" shows right after start and "00:00" only at the end. */
export function formatCountdown(remainingMs: number): string {
  return formatClock(Math.ceil(Math.max(0, remainingMs) / 1000) * 1000);
}

/** 15:42 in the user's locale (24 h or 12 h as the OS prefers). */
export function formatTimeOfDay(epochMs: number, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(
    new Date(epochMs),
  );
}

/** "1h 20m", "45m", "0m" */
export function formatMinutes(totalMinutes: number): string {
  const t = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(t / 60);
  const m = t % 60;
  return h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}
