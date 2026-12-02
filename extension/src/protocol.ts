/**
 * Messages exchanged with the Momentum app over `ws://127.0.0.1:47390` (ADR-044). The policy
 * mirrors `SitePolicy` in `apps/desktop/src-tauri/src/blocker/mod.rs`.
 */

export const APP_PORT = 47390;

export interface SitePolicy {
  active: boolean;
  list: "focus" | "break" | null;
  mode: "block" | "allow" | null;
  patterns: string[];
  intent: string;
  categoryColor: string | null;
  kind: "focus" | "break" | "long_break" | null;
  paused: boolean;
  plannedMs: number;
  /** Remaining at `serverNow` (negative in overtime). */
  remainingMs: number;
  serverNow: number;
  emergencyUntil: number | null;
  emergencyAvailable: boolean;
  emergencyMinutes: number;
}

export type ServerMessage =
  | { type: "paired"; token: string }
  | { type: "welcome" }
  | { type: "unpaired" }
  | { type: "pairFailed"; reason: string }
  | { type: "state"; policy: SitePolicy }
  | { type: "emergency"; ok: boolean; error?: string }
  | { type: "pong" };

export type ClientMessage =
  | { type: "hello"; token: string; browser: string; version: string }
  | { type: "pair"; code: string; browser: string; version: string }
  | { type: "emergency" }
  | { type: "ping" };

/** The policy as last received, with the local time it arrived (to count down offline). */
export interface StoredPolicy {
  policy: SitePolicy;
  receivedAt: number;
}

export type Connection = "connected" | "connecting" | "offline" | "unpaired";

/** What the popup and the blocked page ask the background for. */
export type PageRequest =
  { type: "getState" } | { type: "pair"; code: string } | { type: "emergency" };

export interface PageState {
  connection: Connection;
  paired: boolean;
  stored: StoredPolicy | null;
}
