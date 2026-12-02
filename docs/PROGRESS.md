# Progress

## Current phase: 5 — System presence

### Done
- Everything is controllable without the main window, through one action layer (ADR-037) shared by:
  - **Tray / menu bar** (ADR-038): a runtime-drawn ring that empties in the category color (dot when running,
    bars when paused, full in overtime), tooltip with intention + time left, remaining time as menu bar text
    on macOS (option); menu with status, Start/Pause/Resume, Finish (or End break), Take a break, Start
    previous session, Open, Mini player, Settings, Quit — with the global shortcuts shown as accelerators.
  - **Global shortcuts** (configurable, conflicts reported): start/pause/resume, finish, break, start
    previous, show/hide window, mini player. Defaults `Ctrl/⌘+Alt+P/F/B/R/O/M`.
  - **URL scheme** `momentum://`: `start?intent=&duration=&categoryId=&categoryName=&notes=`, `start-previous`,
    `pause`, `break`, `finish`, `abandon`, and `main`, `analytics`, `calendar`, `settings/<section>`.
    Registered at runtime on Windows/Linux (dev builds too) and through the bundle on macOS; single instance
    forwards URLs and re-launches to the running app.
  - **CLI** (ADR-040): `momentum start --intent "…" --duration 45`, `status [--json]`, `pause`, `resume`,
    `break`, `finish`, `abandon`, `settings <section>`, `mini`, `quit`… — the app binary in client mode over
    an authenticated loopback socket; launches the app if needed.
  - **Mini player**: 260×56 always-on-top, draggable pill (dot, intention, time left, progress ring,
    pause/resume, finish); double-click opens the main window; opacity 40–100 %; optional auto-open at focus.
- Window presence (ADR-039): launch at login (autostart), start in the background at login, keep running
  when the window is closed, hide the Dock icon / taskbar button, hide the window during focus (out of the
  taskbar and Alt-Tab until the reflection).
- Do Not Disturb templates (ADR-041): macOS Shortcuts at focus start/end, GNOME notification banners;
  Windows explains it has no API and opens the system notification settings.
- Settings view (ADR-042, `Ctrl/⌘+,`, deep links `momentum://settings/<section>`): General, Keyboard
  shortcuts (recorder), Menu bar & Dock, Window, Automations (DND + URL/CLI reference), Developer (URL
  tester), About.

### Verified locally (Windows 11 x64)
- Rust: 54 tests (URL / CLI / duration parsing, link restrictions, settings defaults, tray rendering, CLI round trip), clippy
  `-D warnings`, fmt: green.
- Frontend: 58 Vitest tests (accelerator recording, settings flow and deep links, URL-started session, mini
  player), ESLint, typecheck, locale check, Prettier: green.
- Browser preview: settings sections, shortcut recorder, mini player (`?mini`) idle / breathing / running /
  paused.
- Production build: smoke test ok. Real launch: `control.json` written; CLI `status [--json]`, `start -i … -d …
  -n …`, `pause` (also during breathing), `resume`, `finish`, `quit` and unknown-command errors;
  `momentum://pause|toggle|finish|break|settings/…` forwarded by the single instance; `momentum://` registered
  under `HKCU\Software\Classes`. Found and fixed on the way: a main-thread deadlock (tray refresh re-reading
  the engine inside its lock) and `status` reporting the reflection as running.

### Verified in CI (runs 46813274355 / 46813274359)
- Lint/test/bindings check green; all 5 build jobs green with smoke test (macOS universal, Windows x64/ARM64,
  Linux x64/ARM64).

### Not yet verified
- The tray icon, its menu and global shortcuts were exercised through the same action layer but not
  clicked by hand on any OS yet.
- macOS menu bar text, Dock hiding and Shortcuts-based DND; Linux AppIndicator menu and GNOME DND; URL
  scheme registration from an installed bundle on macOS/Linux (checked on Windows only).

### Next — Phase 6
- Blockers: browser extension (Chromium + Firefox) with pairing, blocked page and tab restore; app blocker
  per OS; focus / break lists.

## Phase 4 — Journal & analytics (done)

#### Done
- Journal view (toolbar chart icon or `Ctrl/⌘+J`, `Esc` goes back): Day / Week / Month tabs, a periods column
  (sparkline of daily focus + mono line `84 ↑ · 0 → · 0 ↓ · 24H42M FOCUS`), a days column with a Timeline mode
  (24 h barcode per day — one bar per 15 minutes in the dominant category's color, opacity = focused share —
  stats and a notes preview) and a Calendar mode (month grid shaded by focus).
- Report panel: KPI cards with a delta vs the previous period (arrow + sign + color) — total focus, average per
  day, most productive hour, most focused weekday, total break, focus/break ratio, most distracted moment,
  focus sessions; mood counters; daily-goal streak (current, best, last 30 days); stacked daily histogram by
  category with legend, tooltips and a table view; category donut + list; weekday × hour heatmap.
- Day view: barcode and the list of sessions (`23:52 → 01:06 · 74m`, category, type, mood, pauses) with notes on
  the right.
- Filters: categories, moods, type (full / partial / ended early / break), "with notes", and full-text search
  over intentions and notes (SQLite FTS5, prefix matching).
- Data menu: export CSV / JSON (Session-compatible fields + Momentum extras), import CSV / JSON (tolerant: key
  aliases, ISO or epoch dates, derived durations; categories matched by id or title, duplicates skipped),
  back up now, restore a backup (a safety copy is made first), generate demo data (≈ 3 months, realistic, fed
  through the real JSON import).
- Daily automatic backup at launch (`backups/auto-*.sqlite3`, at most one per 20 h, 7 kept) via `VACUUM INTO`.

#### Verified locally (Windows 11 x64)
- Rust: 44 tests (interchange round trips and tolerant parsing, import/dedup/category matching, FTS search,
  backup/restore), clippy `-D warnings`, fmt: green.
- Frontend: 49 Vitest tests (periods, report, filters, barcode, streaks, demo data, journal flow, search),
  ESLint, typecheck, locale check, Prettier: green.
- Browser preview with generated demo data: month/week/day views, calendar mode, day drill-down, search,
  filters, tooltips, dark and light themes.
- Production build: smoke test ok; a normal launch writes `backups/auto-YYYYMMDD-HHMMSS.sqlite3`.

#### Verified in CI (runs 46807374349 / 46807374317)
- Lint/test/bindings check green; all 5 build jobs green with smoke test (macOS universal, Windows x64/ARM64,
  Linux x64/ARM64).

#### Not yet verified
- Native save/open dialogs and the restore confirmation on macOS/Linux (checked on Windows only).
- Importing a real export from Session (no sample available; the importer follows the documented field list).

## Phase 3 — Dual panel & day calendar (done)

#### Done
- Home window is now two panels: the timer on the left, the day calendar on the right. The calendar collapses
  to a timer-only window (button or `Ctrl/⌘+\`), which also shrinks/grows the window; the collapsed state is a
  preference and the window size/position are restored by `tauri-plugin-window-state`.
- Week strip (locale-aware first weekday, today highlighted, dot on days with focus, ←/→ weeks, "Today").
- Day header: full date, mono stats line (`↑ → ↓` mood counts + total focus, live session included) and a split
  bar of focus time by category.
- 24 h timeline: hour grid, session blocks in their category color (intent, duration, notes icon, pauses as
  lighter bands), break blocks, abandoned sessions dimmed, overlapping blocks side by side, live session as an
  animated hatched block, now-line with the time.
- Editing: drag to move (15-min steps, Alt = 1 min), drag edges to resize (snapped to the quarter hour), never
  past "now"; keyboard: Enter opens, ↑/↓ moves (Shift = 1 min), Delete deletes. Optimistic updates, reverted if
  the backend refuses.
- Detail sheet: intention, category, start/end, mood, notes, delete (undo toast + `Ctrl/⌘+Z`). The same sheet adds
  a session by hand from the "+" button (focus or break) or by double-clicking an empty slot.
- Store/commands: `list_sessions`, `update_session` (moves carry pauses, resizes clip them; durations, overtime
  and result recomputed), `add_session`, `set_session_deleted` (soft delete / restore).

#### Verified locally (Windows 11 x64)
- Rust: 36 tests, clippy `-D warnings`, fmt: green.
- Frontend: 36 Vitest tests (layout/stats unit tests, add → edit → delete → undo, collapse), ESLint, typecheck,
  locale check: green.
- Production build: smoke test ok; a normal launch writes the window state next to the database.
- Checked in the browser preview with demo data (`?demo`): dark and light themes, drag/resize, sheet, live block.

#### Verified in CI (runs 46802637927 / 46802637972)
- Lint/test/bindings check green; all 5 build jobs green with smoke test (macOS universal, Windows x64/ARM64,
  Linux x64/ARM64).

#### Not yet verified
- Drag and drop with a real mouse inside the Tauri window on macOS/Linux (checked in Chromium only).
- External calendar events in the timeline arrive with the integrations (phase 7).

## Phase 2 — Core timer (done)

#### Done
- `momentum-core::timer`: pure state machine (idle → breathing → focus ⇄ paused → overtime → reflection →
  break → overtime → idle) driven by commands and absolute timestamps; emits events (session/break start, pause,
  planned reached, too long, presence chime, pre-end warning, …) and session records. 5-second undo window.
  Result classification: full focus (≥ planned), partial (≥ 50 %), end early, abandoned.
- Persistence: the timer is saved to the `active_timer` singleton after every change and rehydrated on launch,
  then ticked, so a session survives restarts and sleep (wall-clock based, no drift).
- Engine (Tauri): a tokio loop sleeping until the next deadline (max 30 s) or a wake-up; commits persist, insert
  sessions, emit typed events, then play sounds and show notifications.
- Store: sessions + pause intervals, today's focus count, intention suggestions (history, LIKE-escaped).
- Dial: drag (with lap unwrapping), wheel, keyboard (arrows, Shift, PageUp/Down, Home/End), typing a duration
  ("45", "1h30", "1:30", "-10" for a break), 5-minute magnet, extra-lap arcs, live scrubbing during a session.
- Intention field with suggestions (Tab/↑/↓/Enter/Esc), category picker (search, create, rename, color, reorder,
  archive, delete), breathing screen, overtime state, reflection (moods 1/2/3, notes, edit intent/category,
  `B` toggles "start break", auto-validate countdown), short/long breaks, daily goal dots, undo toast.
- Sounds synthesized in Rust (rodio) with a volume setting and optional dial ticks; native notifications
  (suppressed while the window is focused, except "went too long").
- Browser mock backend so the UI runs (and is tested) without Tauri.

#### Verified locally (Windows 11 x64)
- Rust: 31 tests (incl. a proptest on timer invariants), clippy `-D warnings`, fmt: green.
- Frontend: 27 Vitest tests incl. an end-to-end keyboard flow (focus → reflection → break → focus without the
  mouse); ESLint, typecheck, locale check: green.
- Production build smoke test: ok in < 1 s.
- Keyboard flow and layout at 760×820 checked visually in the browser preview.

#### Verified in CI (runs 46776148053 / 46776147891)
- Lint/test/bindings check green; all 5 build jobs green with smoke test (macOS universal, Windows x64/ARM64,
  Linux x64/ARM64).

#### Not yet verified
- Restart/sleep survival is covered by store + engine tests (save/load + tick on launch), not by a manual
  sleep/resume on real hardware.
- Sound output and notifications on macOS/Linux (CI has no audio device).

#### Next (done in phase 3)
- Dual panel & day calendar: week strip, day stats, category split bar, vertical timeline with live block and
  now-line, drag/resize edit, detail panel, manual add, collapsible panel, window size/position memory.

## Phase 1 — Foundation (done)

#### Done
- Plan approved (2026-11-26); open questions resolved (see PLAN.md §6).
- Monorepo: Cargo workspace (`momentum-core`, `momentum-store`, Tauri app crate) + pnpm workspace.
- `momentum-core`: stable domain enums (session kind/result, mood, theme, category status), UUID v7 ids,
  category palette.
- `momentum-store`: SQLite (bundled, WAL), migration v1 with the full schema (incl. FTS5 search, active timer
  singleton, sync-ready columns), settings and categories repositories, default "Focus" category.
- Tauri 2 app: frameless window with custom controls (Windows/Linux), overlay title bar (macOS), Mica (Win 11) /
  vibrancy (macOS) with translucent background tokens, typed commands via `tauri-specta`, `--smoke-test` mode.
- Frontend: React 18 + TS + Vite 8 + Tailwind v4 wired to the design tokens (dark/light/system), bundled Inter and
  JetBrains Mono, i18n EN/FR sharing `locales/` with Rust, locale key check script, placeholder home screen.
- Tooling: rustfmt, clippy `-D warnings`, ESLint, Prettier, Vitest.
- CI: `ci.yml` (lint/test/bindings check), `build.yml` (5 jobs → 6 targets, smoke test, artifacts),
  `release.yml` (draft release, updater signatures, Apple/Authenticode slots).
- Updater key pair generated (private key outside the repo).

#### Verified locally
- `cargo test --workspace`, clippy, fmt: green. Vitest: green. ESLint/typecheck: green.
- Smoke test of a production-mode build: `smoke test: ok` in ~0.8 s.
- Dark/light themes and EN/FR switching checked visually in the browser preview.

#### Verified in CI (run 45791361195)
- All 5 build jobs green with smoke test passing: macOS universal, Windows x64, Windows ARM64, Linux x64,
  Linux ARM64. Artifacts: .dmg, .msi + .exe (x64), .exe (ARM64), .AppImage/.deb/.rpm (x64 + ARM64).

#### Not yet verified
- Real-hardware launch on macOS, Linux and ARM64 machines (CI smoke tests only).
- RAM/startup budgets (measured in phase 8).

#### Notes
- `pnpm dev` uses port 1420 (required by Tauri). Another local project may already hold it.

