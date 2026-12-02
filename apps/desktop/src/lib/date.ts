/** Local-calendar day helpers (DST-safe: they move by calendar days, not by 24 h). */

export const HOUR = 3_600_000;
export const MINUTE = 60_000;

export function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function addDays(dayStart: number, days: number): number {
  const d = new Date(dayStart);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

/** First day of the week (0 = Sunday … 6 = Saturday) for a locale; Monday when unknown. */
export function firstDayOfWeek(locale: string): number {
  try {
    const loc = new Intl.Locale(locale) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    const info = loc.getWeekInfo?.() ?? loc.weekInfo;
    if (info) return info.firstDay % 7;
  } catch {
    // Older engines: fall through.
  }
  return locale.toLowerCase().startsWith("en-us") ? 0 : 1;
}

export function startOfWeek(dayStart: number, locale: string): number {
  const first = firstDayOfWeek(locale);
  const offset = (new Date(dayStart).getDay() - first + 7) % 7;
  return addDays(startOfDay(dayStart), -offset);
}

/** Overlap in ms between `[a0, a1)` and `[b0, b1)`. */
export function overlap(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

export function snapTo(ms: number, stepMs: number, origin = 0): number {
  return origin + Math.round((ms - origin) / stepMs) * stepMs;
}
