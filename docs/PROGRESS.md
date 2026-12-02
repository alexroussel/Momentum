# Progress

## Current phase: 2 — Core timer

### Done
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

### Verified locally (Windows 11 x64)
- Rust: 31 tests (incl. a proptest on timer invariants), clippy `-D warnings`, fmt: green.
- Frontend: 27 Vitest tests incl. an end-to-end keyboard flow (focus → reflection → break → focus without the
  mouse); ESLint, typecheck, locale check: green.
- Production build smoke test: ok in < 1 s.
- Keyboard flow and layout at 760×820 checked visually in the browser preview.

### Verified in CI (runs 46776148053 / 46776147891)
- Lint/test/bindings check green; all 5 build jobs green with smoke test (macOS universal, Windows x64/ARM64,
  Linux x64/ARM64).

### Not yet verified
- Restart/sleep survival is covered by store + engine tests (save/load + tick on launch), not by a manual
  sleep/resume on real hardware.
- Sound output and notifications on macOS/Linux (CI has no audio device).

### Next — Phase 3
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

