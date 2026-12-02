/**
 * Browser-only stand-in for the Rust interchange module (`momentum-core::interchange`), used
 * by the mock backend. It handles Momentum's own JSON export format (which the demo generator
 * also produces); the Rust importer is the reference and is far more tolerant.
 */
import type { CategoryDto, Mood, SessionKind, SessionResult, StoredSession } from "./ipc";

export interface ExportCategory {
  id: string;
  title: string;
  status: "active" | "archived";
  color: string;
}

/** Same shape as `ExportSession` in Rust (camelCase JSON). */
export interface ExportSession {
  id: string;
  title: string;
  category: ExportCategory | null;
  type: "fullFocus" | "partialFocus" | "endEarly" | "pause" | "rest";
  duration: number;
  pauseDuration: number;
  startDate: string;
  endDate: string;
  notes: string;
  pauses: { startDate: string; endDate: string }[];
  mood: Mood | null;
  plannedDuration: number;
  kind: SessionKind;
  result: SessionResult | null;
}

const iso = (ms: number) =>
  new Date(Math.round(ms / 1000) * 1000).toISOString().replace(".000", "");

export function exportType(kind: SessionKind, result: SessionResult | null): ExportSession["type"] {
  if (kind === "break") return "pause";
  if (kind === "long_break") return "rest";
  if (result === "partialFocus") return "partialFocus";
  if (result === "endEarly" || result === "abandoned") return "endEarly";
  return "fullFocus";
}

export function toExport(s: StoredSession, categories: CategoryDto[]): ExportSession {
  const cat = categories.find((c) => c.id === s.categoryId);
  return {
    id: s.id,
    title: s.intent,
    category: cat
      ? {
          id: cat.id,
          title: cat.title,
          status: cat.archived ? "archived" : "active",
          color: cat.hexColor,
        }
      : null,
    type: exportType(s.kind, s.result),
    duration: s.focusSec,
    pauseDuration: s.pauseSec,
    startDate: iso(s.startedAt),
    endDate: iso(s.endedAt),
    notes: s.notesMd,
    pauses: s.pauses.map((p) => ({ startDate: iso(p.startedAt), endDate: iso(p.endedAt) })),
    mood: s.mood,
    plannedDuration: s.plannedSec,
    kind: s.kind,
    result: s.result,
  };
}

export interface ParsedSession {
  session: Omit<StoredSession, "categoryId">;
  category: ExportCategory | null;
}

/** Parses a Momentum JSON export. Throws on anything else. */
export function parseExportJson(content: string): { rows: ParsedSession[]; issues: string[] } {
  const data: unknown = JSON.parse(content);
  const list = Array.isArray(data) ? data : (data as { sessions?: unknown[] })?.sessions;
  if (!Array.isArray(list))
    throw new Error("unexpected JSON structure: expected an array of sessions");
  const rows: ParsedSession[] = [];
  const issues: string[] = [];
  list.forEach((raw, i) => {
    const r = raw as Partial<ExportSession>;
    const startedAt = Date.parse(r.startDate ?? "");
    const endedAt = Date.parse(r.endDate ?? "");
    if (!Number.isFinite(startedAt) || !Number.isFinite(endedAt) || endedAt <= startedAt) {
      issues.push(`row ${i + 1}: missing or invalid start/end`);
      return;
    }
    const type = r.type ?? "fullFocus";
    const kind: SessionKind =
      r.kind ?? (type === "pause" ? "break" : type === "rest" ? "long_break" : "focus");
    const pauses = (r.pauses ?? [])
      .map((p) => ({ startedAt: Date.parse(p.startDate), endedAt: Date.parse(p.endDate) }))
      .filter((p) => p.endedAt > p.startedAt);
    const pauseSec = r.pauseDuration ?? 0;
    const focusSec = r.duration ?? Math.round((endedAt - startedAt) / 1000) - pauseSec;
    rows.push({
      session: {
        id: r.id || crypto.randomUUID(),
        kind,
        result: r.result ?? (kind === "focus" ? (type as SessionResult) : "fullFocus"),
        intent: r.title ?? "",
        plannedSec: r.plannedDuration ?? focusSec,
        startedAt,
        endedAt,
        focusSec,
        pauseSec,
        overtimeSec: Math.max(0, focusSec - (r.plannedDuration ?? focusSec)),
        mood: r.mood ?? null,
        notesMd: r.notes ?? "",
        pauses,
      },
      category: r.category ?? null,
    });
  });
  if (rows.length === 0 && issues.length === 0) throw new Error("the file contains no sessions");
  return { rows, issues };
}
