# Progress

## Phase 8 — Finishing touches & v1.0.0 (done)

### Done
- **Onboarding** (DESIGN §4.9, ADR-055): four skippable screens — name + daily goal, 2–3 categories
  (existing ones and suggestions preselected, unpicked ones archived), durations (25/5, 45/15, 50/10 or
  custom, with "there is no perfect setting"), optional notifications / global shortcuts / site blocker.
  It ends on the timer with the cursor in the intention field. Existing users (with sessions) skip it.
- **Settings**: new sections with deep links — `profile` (name, daily goal), `timer` (all durations,
  long break rhythm, auto-break, breathing, auto-validation), `sounds` (sounds, volume, dial ticks,
  previews, presence chime, pre-end warning, "went too long"), `categories` (rename, color, reorder,
  archive, delete), `appearance` (alias `display`: theme), `language`, `data` (export, import, backups and
  restore). Sections follow the DESIGN §4.8 order; 21 sections in total.
- **Auto-update** (ADR-053): `tauri-plugin-updater` with the committed minisign public key and the
  `latest.json` of the latest GitHub Release; background check 1 min after launch then every 6 h (opt-out),
  a "Momentum x.y.z is available — Restart to update" banner, and Check now / Restart in Settings › About.
  Nothing installs without the user's click.
- **Accessibility** (ADR-054): text tokens raised to WCAG AA (≥ 4.5:1) on the app, panel and card
  surfaces in both themes (also in the extension pages); every framer-motion animation follows the OS
  "reduce motion" setting (`MotionConfig reducedMotion="user"`) on top of the existing CSS rule; the
  onboarding uses radio groups, spin buttons and labelled checkboxes, category rows have labelled
  controls and keyboard reordering.
- **README** (DESIGN §11): showcase header, hero GIF, download buttons per OS/arch (stable file names
  added to each release, ADR-056), features grid, light theme, installation, shortcuts, automation,
  import from Session, build, contributing.
- **Captures** (ADR-057): `pnpm screenshots` drives the mocked frontend (`?showcase`) with Playwright at 2x
  and a fixed clock, writes 12 PNGs and `hero.gif` (900 px, 15 fps, 4.0 MB) + MP4/WebM to
  `docs/assets`; the *Screenshots* workflow (`workflow_dispatch`) regenerates them and opens a PR.
- Version 1.0.0, `CHANGELOG.md`.

### Measured locally (Windows 11 x64, release build)
- Startup: `momentum --smoke-test` (launch → frontend ready → exit) takes 0.64 s wall time.
- Idle, window visible: the Rust process uses 16.6 MB private memory; with WebView2's six processes the
  total private memory is ~243 MB (working set 415 MB). **The DESIGN target of < 120 MB idle RAM is met
  by the app process but not when WebView2 is counted**; WebView2's footprint is mostly outside our
  control (shared runtime, GPU process).
- Hidden window: 0.000 s CPU in the Rust process and 0.17 s for all WebView2 processes over 20 s
  (≈ 0.9 % of one core, renderer ≈ 0.2 %).

### Verified locally
- Rust: fmt, clippy `-D warnings`, tests and the bindings check: green.
- Frontend: Vitest 75 tests (new: the full onboarding flow, skip, timer/profile/categories/appearance/
  language/updates sections), ESLint, typecheck, locale parity, Prettier: green.
- Browser preview: the four onboarding screens, focus landing in the intention field, the new Settings
  sections; all README captures reviewed.

### Verified in CI (runs 46925089680 / 46925089570)
- Lint/test/bindings check green; all 5 build jobs green with smoke test (macOS universal, Windows
  x64/ARM64, Linux x64/ARM64), so the updater plugin (native-tls) compiles everywhere.

### Accessibility audit (after 1.0.1)
- `pnpm a11y` runs axe-core on 32 views in both themes plus a keyboard focus pass; findings and
  fixes by priority in `docs/a11y/AUDIT.md` (backlog item in PLAN). Main issues: `ring-2` draws no
  ring (color named `2`), no focus on the dial, white text on category colors, no `main` landmark
  and no announcements of timer state changes.
- All findings fixed (ADR-063): axe-core reports no violation on the 32 views in both themes and
  every Tab stop shows its focus. Text on category colors via `lib/onColor.ts`, opaque AA focus
  ring, AA "now" red, `main` + named timer panel, timer announcements (EN/FR), names that start
  with the visible text, 24 px minimum calendar blocks. Real screen readers not tried yet.
- Captures regenerated with these colors. Taller zoom side effect handled: today opens at the
  start of the session it would cut, and a tall block's title sticks to the top of the view.
- Native app checked through Windows UI Automation (what Narrator reads): names, roles and
  timer announcements come through. Keyboard hints left control names (`aria-keyshortcuts`) and
  setting hints now describe their control (`aria-describedby`). Day summaries read as one
  sentence, "has notes" comes after a block's times, and caps labels read as written (`<Caps>`).

### Captures (after 1.0.1)
- All README and download-page captures regenerated with the new UI; animations recorded from 2x
  frames and published as animated WebP (ADR-062). Reduced motion no longer delays layout reads.

### Homebrew (after 1.0.1)
- Cask in the shared tap [alexroussel/homebrew-tap](https://github.com/alexroussel/homebrew-tap)
  (ADR-065), which follows the releases by itself and tests each change on an Intel Mac runner:
  style, audit, install, launch, uninstall. First lived in this repository (ADR-064).
- Brief for a full test on a real Mac, report only: `docs/testing/MACOS.md`.

### Release v1.0.1 (run 49726528761)
- Search in Settings, breathing switch, tray icon like the app icon, calendar zoom and spacing pass,
  calendar toggle fix. All 6 targets built in one draft; published on 2026-12-16 as the latest
  release; `latest.json` (1.0.1, 17 platform keys) and the stable download links resolve (HTTP 200).
- The Pages deploy triggered by the release was refused (a tag may not deploy to `github-pages`);
  `pages.yml` now re-dispatches itself on main for releases. CI actions moved to their Node 24
  versions (upload-artifact v6, download-artifact v7, pnpm/action-setup v5, deploy-pages v5,
  upload-pages-artifact v5).

### Release v1.0.0 (run 46930034953)
- Draft release with installers for the 6 targets (macOS universal, Windows x64/ARM64, Linux x64/ARM64),
  their version-less copies, updater signatures and a `latest.json` covering every platform. A first run
  created one draft per job and failed on macOS (an empty `APPLE_SIGNING_IDENTITY` overrode the ad-hoc
  identity); fixed by creating the draft first and exporting Apple variables only with a certificate.
- Published on 2026-12-02 as the latest release; `latest.json` and every stable download link resolve
  (HTTP 200) from `releases/latest/download/`.
- Builds are not code-signed (Windows SmartScreen and macOS Gatekeeper warn, see README).

### Download page
- `site/index.html` deployed by `pages.yml` to https://alexroussel.github.io/Momentum/ (ADR-058): hero
  video, features, three promises, per-OS downloads with the visitor's system highlighted, install FAQ.
  Checked in the browser preview (desktop dark, mobile light, no horizontal scroll, no console error).

### Showcase README (DESIGN §11)
- Every capture is framed on one stage (rounded window, shadow, soft gradient; ADR-057). New animations
  with GIF, MP4 and WebM: the dial (focus, then down into a break), overtime and the mini player; all
  GIFs under 3 MB.
- The real app on macOS, Windows and Linux, captured by the Screenshots workflow from debug builds with
  a debug-only showcase hook (ADR-059); the terminal capture is the real CLI output from that run.
- Download and platform badges; descriptive alt text on every image. The download page uses the
  framed media.
- The workflow cannot open its pull request until "Allow GitHub Actions to create pull requests" is
  enabled; it then leaves the pushed branch and a link instead. The first captures were merged by hand.

### Fixes after 1.0.0
- Hiding the calendar shrank the window below the width where its toggle was shown, so the
  calendar could not be brought back (except with Ctrl+\\). The toggle is now always shown and
  reopens the calendar, widening the window, whenever the calendar is not on screen.
- Calendar toggle icons swapped; the language picker left the
  timer footer (Settings › Language only); a breathing on/off switch in Settings › Timer; the tray
  icon looks like the app icon on Windows and Linux, its dial showing the time left (ADR-060).
- A search field in Settings (Ctrl+F): results by setting, opening the section on the matching
  setting, highlighted (ADR-060).
- Calendar zoom adapts to the day: short sessions keep their title readable and the first to the
  last session fit the view when possible; durations aligned with titles; spacing pass (now tag,
  day dot, add button, sound toggle on the right, thin scrollbars) (ADR-061).

### Not yet verified
- An actual update from one signed release to the next: 1.0.0 → 1.0.1 is now possible, not yet observed
  on a real install.
- Screen readers (Narrator, VoiceOver, Orca) on the real app; 60 fps of the dial measured with a profiler.

## Phase 7 — Integrations (done)

### Done
- **Calendars** (ADR-047, ADR-048): ICS subscriptions (`https`/`webcal`, our own reader with recurrence,
  exceptions and time zones), Google and Outlook through browser sign-in (loopback + PKCE, tokens in the
  OS keychain, bring-your-own OAuth client for now). Events of the visible week appear muted in the
  timeline, all-day ones in a strip; clicking one offers "Start a session on this slot". Optional writing
  of finished focus sessions to Google / Outlook (per calendar, optionally one category). Export of all
  sessions as `.ics`.
- **Slack** (ADR-049): several workspaces with a pasted user token; "🎯 Focusing until 16:27"
  (+ intention if wanted) during focus, notifications snoozed until the end, previous status restored
  afterwards (also after a crash).
- **To-dos** (ADR-050): Todoist, Linear, GitHub assigned issues, a Markdown file, Things 3 (macOS). Tasks
  appear in the intention suggestions with their source; a session started from one keeps the reference;
  optional completion at the end.
- **Automations** (ADR-050): scripts folder with one script per event and the `MOMENTUM_*` variables,
  timeout, run log with output, webhooks per event (JSON), templates (quit/open an app, Spotify URI, Do
  Not Disturb), "Test" per event.
- **Window tracker** (ADR-051): keywords (+ category), a small "Start a session on …?" window,
  rate-limited.
- **Ambient sounds** (ADR-052): 7 generated ambiences + imported files, one track per phase with volumes,
  master volume and crossfade, preview in Settings.
- Settings sections with deep links: `calendars`, `slack`, `todo`, `automations` (extended),
  `window-tracker`, `ambient`. Every source has a Test button and shows its last error.

### Verified locally (Windows 11 x64)
- Rust: unit tests for the ICS reader (recurrence, exceptions, zones, export), automation contexts and
  script names, Markdown tasks, Slack status text, tracker matching, OAuth helpers (PKCE, redirect
  parsing), HTTP helpers, script templates and the ambient mixer (every ambience audible, bounded, no DC;
  a crossfade to silence ends the stream); clippy `-D warnings`, fmt: green.
- Frontend: Vitest flows for an ICS subscription with errors and Test, starting a session from a calendar
  event, task suggestions starting a linked session, webhooks + Test + log, tracker keyword + prompt
  window, ambient preview; ESLint, typecheck, locale check, Prettier: green.
- Browser preview of the new Settings sections and the prompt window (`?prompt`).
- Production build: smoke test ok (the keychain is replaced by an in-memory store in smoke mode).
- Live test against the real app: scripts enabled and a webhook added for `session_start`, a session
  started from the CLI → after breathing, `session_start.ps1` ran with all `MOMENTUM_*` variables and the
  local webhook received the JSON body (`application/json`, intent, category, color, duration, session id).

### Verified in CI (runs 46876936855 / 46876936702)
- Lint/test/bindings check green; all 5 build jobs green with smoke test (macOS universal, Windows
  x64/ARM64, Linux x64/ARM64), so `native-tls`, `keyring` and the per-OS window titles compile everywhere.

### Not yet verified
- Google / Outlook sign-in and event writing, Slack, Todoist, Linear and GitHub against the real services
  (they need the user's own client IDs and tokens); Things 3 (macOS only).
- Ambient sounds listened to on real speakers on macOS and Linux.


## Phase 6 — Blockers (done)

#### Done
- **Site blocker** — a browser extension in `extension/` (Manifest V3, TypeScript, esbuild), one code base
  built twice: `dist/chromium` (Chrome, Edge, Brave, Opera, Vivaldi) and `dist/firefox`.
  - Talks to the app over a local WebSocket on `127.0.0.1:47390` (ADR-044): extension origins only, pairing
  with a one-time code shown in Settings › Site blocker, hashed tokens, state pushed on every change.
  - Blocked tabs show the extension's page: "Focused on" + the intention in large type, a live dial with
  the time left (ticks turning, frozen while paused), "This tab will be restored at the end of your
  session", the blocked host and the emergency button. Every blocked tab goes back to its URL when blocking
  stops.
  - Block-list or allow-list mode, separate **focus** and **break** lists, subdomains, path prefixes and `*`
  wildcards (ADR-043); the same matching cases run in Rust and TypeScript.
  - Keeps blocking if the app disappears mid-session, until the planned end (+2 min), then restores tabs.
  - Toolbar popup: connection status, pairing form, what is blocked now. EN/FR (`_locales`).
- **Emergency unblock** (ADR-046): "Unblock for N min" (1–30, default 5) lifts site and app blocking, then
  blocking resumes; the session is saved as *distracted* unless another mood is picked, and the reflection
  preselects *distracted*.
- **App blocker** (ADR-045): during focus, a listed app that comes to the front is hidden (minimized) or
  asked to quit, with an optional "Focused on: <intention>" pill on top of the screen. Windows (Win32
  foreground window), macOS (NSWorkspace via objc2), Linux X11 (`_NET_ACTIVE_WINDOW`), Wayland process
  fallback (quit only, explained in Settings). System apps and Momentum are never touched and cannot be
  added.
- Settings › **Site blocker** (`momentum://settings/site-blocker`): on/off, pairing code + paired browsers
  (connected or not, forget), focus/break lists with mode, suggestions, emergency options; Settings › **App
  blocker** (`…/app-blocker`): on/off, hide/quit, overlay, list with a running-apps picker.

#### Verified locally (Windows 11 x64)
- Rust: 67 tests (matching cases shared with the extension, list/pairing storage, policy computation,
  pairing codes, origin check), clippy `-D warnings`, fmt: green.
- Frontend: 61 Vitest tests (site and app blocker settings flows); extension: 28 tests (matching, policy,
  restore URLs); ESLint, typecheck (both), locale check, Prettier: green. Extension builds for both targets.
- Browser preview: both settings sections and the overlay pill (`?overlay`).
- Production build: smoke test ok. Live test against the real app with a scripted extension client: web
  origin refused (403), wrong code refused, pairing with the code read from the Settings window, reconnect
  with the token, focus started from the CLI → policy pushed with the intention and `youtube.com`,
  emergency → blocking lifted with an end time, abandon → nothing blocked; Settings lists the paired browser.

#### Verified in CI (runs 46864825245 / 46864825242)
- Lint/test/bindings check green, extension built and uploaded as an artifact; all 5 build jobs green with
  smoke test (macOS universal, Windows x64/ARM64, Linux x64/ARM64), so the macOS (objc2) and Linux (x11rb)
  blocker code compiles.

#### Not yet verified
- The extension loaded in a real browser (blocked page, tab restore, popup) — exercised through the
  protocol only. To try: build it (`pnpm --filter @momentum/extension build`), then load `dist/chromium`
  as an unpacked extension (or `dist/firefox/manifest.json` as a temporary add-on).
- The app blocker acting on real windows on any OS (macOS and Linux code is compiled in CI only); app icons
  in the picker are not shown yet.

## Phase 5 — System presence (done)

#### Done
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

#### Verified locally (Windows 11 x64)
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

#### Verified in CI (runs 46813274355 / 46813274359)
- Lint/test/bindings check green; all 5 build jobs green with smoke test (macOS universal, Windows x64/ARM64,
  Linux x64/ARM64).

#### Not yet verified
- The tray icon, its menu and global shortcuts were exercised through the same action layer but not
  clicked by hand on any OS yet.
- macOS menu bar text, Dock hiding and Shortcuts-based DND; Linux AppIndicator menu and GNOME DND; URL
  scheme registration from an installed bundle on macOS/Linux (checked on Windows only).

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

