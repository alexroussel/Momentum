/** Pure blocking decisions shared by the background script and its tests. */
import { isWebUrl, siteMatches } from "./match";
import type { SitePolicy, StoredPolicy } from "./protocol";

/** Offline, the last policy keeps blocking until the session should have ended + this grace. */
export const OFFLINE_GRACE_MS = 2 * 60_000;

/** Remaining milliseconds now, counted down locally from the last policy. */
export function remainingNow(stored: StoredPolicy, now: number): number {
  const { policy, receivedAt } = stored;
  return policy.paused ? policy.remainingMs : policy.remainingMs - (now - receivedAt);
}

/**
 * Whether the stored policy still applies: always while connected; offline only until the
 * session's planned end + grace (the app may have quit mid-session).
 */
export function effectivePolicy(
  stored: StoredPolicy | null,
  connected: boolean,
  now: number,
): SitePolicy | null {
  if (!stored || !stored.policy.active) return null;
  if (connected) return stored.policy;
  return remainingNow(stored, now) > -OFFLINE_GRACE_MS ? stored.policy : null;
}

/** Whether this URL must be blocked under the policy. */
export function shouldBlock(policy: SitePolicy | null, url: string | undefined): boolean {
  if (!policy?.active || !isWebUrl(url)) return false;
  const matched = policy.patterns.some((p) => siteMatches(p, url));
  return policy.mode === "allow" ? !matched : matched;
}

/** Extension page shown instead of a blocked page; the original URL rides along to restore it. */
export function blockedPageUrl(base: string, original: string): string {
  return `${base}?u=${encodeURIComponent(original)}`;
}

/** The original URL of a blocked tab, or null when `url` is not our blocked page. */
export function originalUrl(base: string, url: string | undefined): string | null {
  if (!url?.startsWith(`${base}?`)) return null;
  const u = new URL(url).searchParams.get("u");
  return isWebUrl(u ?? undefined) ? u : null;
}

/** `25:00`, `1:05:00`, `+3:12` in overtime. */
export function formatClock(ms: number): string {
  const over = ms < 0;
  const total = Math.ceil(Math.abs(ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  const body = `${h > 0 ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
  return over ? `+${body}` : body;
}
