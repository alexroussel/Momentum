# Architecture Decision Records

Format: context → options → decision → consequences. All ADRs below were accepted with the plan on 2026-11-26 unless marked otherwise.

---

## ADR-001 — Monorepo with a Tauri-free core crate
- **Context**: state machine, analytics and import/export must be heavily unit-tested and reused by the CLI and
  the demo-data generator.
- **Options**: (a) everything in `src-tauri`; (b) Cargo workspace with `momentum-core`, `momentum-store`,
  `momentum-ipc`, `momentum-cli` + thin Tauri app crate.
- **Decision**: (b). pnpm workspace for `apps/desktop` and `extension`.
- **Consequences**: fast `cargo test` without WebView deps; slightly more boilerplate.

## ADR-002 — Timer driven by absolute timestamps and deadline scheduling
- **Options**: (a) 1 Hz tick incrementing counters; (b) absolute timestamps + compute next deadline.
- **Decision**: (b). Persist the active timer on each transition; rehydrate on launch; re-evaluate on OS resume,
  clock change, and a 30 s safety check.
- **Consequences**: robust to sleep/DST/restart; UI animates locally with rAF from the snapshot.

## ADR-003 — SQLite with `rusqlite` (bundled) + `rusqlite_migration`
- **Options**: `sqlx` (async, compile-time checked queries needing a DB at build time), `rusqlite` (sync, simple,
  bundled SQLite incl. FTS5), `diesel`.
- **Decision**: `rusqlite` with `bundled` feature, one connection behind a dedicated worker thread, WAL mode.
- **Consequences**: identical SQLite version on all 6 targets (no system lib issues on ARM Linux); FTS5 available.

## ADR-004 — UUID v7 + soft delete for sync readiness
- **Decision**: all primary keys UUID v7 (`uuid` crate, `v7` feature) stored as TEXT; `created_at`, `updated_at`,
  `deleted_at` on syncable tables; timestamps stored as UTC RFC 3339 / unix ms.

## ADR-005 — Typed IPC with `tauri-specta`
- **Decision**: all commands and events declared in Rust and exported to `apps/desktop/src/bindings.ts` on debug
  builds; CI fails if bindings are stale.

## ADR-006 — Browser extension transport: local WebSocket + pairing token
- **Options**:
  - *Native Messaging*: no open port, but needs a host manifest installed per browser per OS (registry keys on
    Windows, different paths for each Chromium fork and Firefox), launches a separate host process, and breaks
    silently when the app moves/updates.
  - *Local WebSocket*: one server on `127.0.0.1:<fixed port>` (default 47821, configurable), works identically in
    every browser, survives app updates.
- **Decision**: WebSocket bound to loopback only, with a pairing token shown in the app (6-digit code exchanged
  for a long random token stored in extension storage), `Origin` check (`chrome-extension://` /
  `moz-extension://` IDs allowed after pairing), versioned protocol in `momentum-ipc`, heartbeat + reconnect.
- **Consequences**: port collision possible → configurable port + fallback range; no admin rights needed.

## ADR-007 — CLI as a sidecar binary over a local socket
- **Context**: Windows GUI-subsystem executables can't write to the console, so the main binary can't double as
  a CLI.
- **Decision**: separate `momentum` CLI (`clap`) bundled via `externalBin`, talking to the running app through
  `interprocess` local sockets (named pipe `\\.\pipe\momentum-<user>`, UDS in the runtime dir). If the app isn't
  running, the CLI launches it and retries. URL-scheme calls go through `tauri-plugin-single-instance`.

## ADR-008 — Audio in Rust (`rodio`)
- **Options**: Web Audio in the WebView vs native audio.
- **Decision**: `rodio` in Rust: plays while windows are hidden or destroyed, keeps the timer → sound path in one
  process, procedural white/pink/brown noise generators, embedded CC0 samples (`include_bytes!`), crossfades.
- **Consequences**: Linux build needs `libasound2-dev`; small binary size increase.

## ADR-009 — Charts with visx
- **Options**: Recharts (fast to start, opinionated look), visx (primitives, full control).
- **Decision**: visx + hand-made SVG for the 24 h barcode and sparklines; all colors from tokens.

## ADR-010 — Tray icon rendered at runtime
- **Decision**: draw the ring/dial icon with `tiny-skia` into RGBA at 1x/2x, in the category color; template
  (monochrome) variant for the macOS menu bar with the remaining time as tray title. Re-render ≤ every 10 s or on
  state change.

## ADR-011 — Window chrome per OS
- **Decision**: macOS `titleBarStyle: "Overlay"` + hidden title (native traffic lights, left); Windows/Linux
  `decorations: false` with custom controls on the right and `data-tauri-drag-region`; Windows 11 Mica and macOS
  vibrancy via Tauri `windowEffects`, solid fill elsewhere (and when "reduce transparency" is on).

## ADR-012 — Shared locale files for Rust and TS
- **Decision**: `locales/<lang>/*.json` (i18next format) are the single source; Rust embeds them and resolves keys
  for tray menus and notifications with a minimal interpolation helper. English is the reference locale; a CI
  check fails on missing keys in other locales.

## ADR-013 — App blocker strategy per OS
| OS | Detection | Action |
|---|---|---|
| Windows | `SetWinEventHook(EVENT_SYSTEM_FOREGROUND)` → PID → exe path | minimize (`ShowWindow SW_MINIMIZE`) or graceful close (`WM_CLOSE`), overlay window |
| macOS | `NSWorkspace.didActivateApplicationNotification` (`objc2`) | `hide()` or `terminate()` (never `forceTerminate`), overlay |
| Linux X11 | `_NET_ACTIVE_WINDOW` via `x11rb` | iconify (`_NET_WM_STATE_HIDDEN` / `XIconifyWindow`) or `_NET_CLOSE_WINDOW` |
| Linux Wayland | no portable API; process polling (`sysinfo`) | "quit" mode only (SIGTERM to user-owned processes); KWin script backend as stretch goal |
- Hard deny-list of system processes (explorer.exe, Finder, Dock, loginwindow, gnome-shell, plasmashell, kwin…),
  and only processes owned by the current user are ever touched.

## ADR-014 — Windows ARM64 installers: NSIS only
- **Context**: the Tauri bundler's MSI (WiX) target doesn't support ARM64.
- **Decision**: x64 → MSI + NSIS; ARM64 → NSIS. Updater uses NSIS on both.

## ADR-015 — Unsigned builds must still launch
- **Decision**: macOS ad-hoc signature (`signingIdentity: "-"`) so Apple Silicon launches unsigned builds after
  the Gatekeeper prompt; release workflow conditionally signs/notarizes when `APPLE_*` secrets exist and
  Authenticode-signs when `WINDOWS_CERTIFICATE*` exist. Updater artifacts always signed with the Tauri key.

## ADR-016 — OAuth for Google / Microsoft / Slack
- **Decision**: Authorization Code + PKCE with a loopback redirect (`http://127.0.0.1:<random>/callback`) for
  Google ("Desktop app" client) and Microsoft (public client, `common` tenant). Slack requires HTTPS redirects and
  a client secret for the token exchange, which a local-only app cannot keep secret. **v1 ships "bring your own
  Slack app"**: the user creates a Slack app from a manifest we provide and pastes the user token. A one-click
  flow would need a tiny hosted token-exchange function (out of scope unless you want it). Tokens stored with `keyring`. All providers support "bring your own client ID".

## ADR-017 — Do Not Disturb as automation templates
- **Decision**: no reliable public API on Windows (Focus Assist) or macOS (Focus). Ship templates: macOS
  `shortcuts run "Momentum Focus On/Off"` (user installs provided shortcuts), Linux GNOME `gsettings set
  org.gnome.desktop.notifications show-banners false`, KDE D-Bus `org.freedesktop.Notifications.Inhibit`,
  Windows: best effort (documented limitations), opens Focus settings otherwise.

## ADR-018 — Mood emoji assets
- **Decision**: bundle Fluent Emoji (MIT) SVGs for the 3 moods so they render identically on every OS.

## ADR-019 — CI smoke test
- **Decision**: the app accepts `--smoke-test`: boots, runs migrations against a temp DB, creates the main window,
  waits for the frontend "ready" event, exits 0. Run on every build job (Linux under `xvfb-run`).

## ADR-020 — Updater signing key custody
- **Decision**: the minisign key pair was generated on the owner's machine (2026-11-26). The **public** key is
  committed at `apps/desktop/src-tauri/updater.key.pub` and will be embedded in the updater plugin config
  (phase 8). The private key and its password never enter the repository; they are stored as the GitHub secrets
  `TAURI_SIGNING_PRIVATE_KEY` / `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` plus an offline backup.
- Release builds enable `createUpdaterArtifacts` through `src-tauri/tauri.release.conf.json` only, so PR builds
  don't need the secret.

## ADR-021 — Linux builds on Ubuntu 22.04 runners
- **Context**: the prompt suggested `ubuntu-24.04-arm`. Binaries linked on a newer glibc don't run on older
  distributions.
- **Decision**: build both Linux targets on `ubuntu-22.04` / `ubuntu-22.04-arm` (glibc 2.35) for wider
  compatibility; tests can still run on newer images.

## ADR-022 — Tailwind CSS v4 and TypeScript 6.0
- Tailwind v4 is configured CSS-first (`@theme inline` in `src/styles/index.css` mapping our CSS variables), so
  there is no `tailwind.config.ts`.
- TypeScript is pinned to 6.0 because `typescript-eslint` 8 does not support TypeScript 7 yet.

## ADR-023 — Windows test executables embed the app manifest
- `tauri-build` only embeds the Common Controls v6 manifest into binaries; test executables then crash with
  `STATUS_ENTRYPOINT_NOT_FOUND`. `build.rs` disables the default manifest and embeds
  `windows-app-manifest.xml` into every link target.

## ADR-024 — macOS runner image
- `macos-14` is no longer available on GitHub-hosted runners (job rejected: "configuration not supported").
  Builds use `macos-15` (Apple Silicon); the universal binary is still cross-built for x86_64.

## ADR-025 — Synthesized sounds, played by Rust
- **Decision**: chimes are synthesized at runtime (decaying sine partials) and played with `rodio` from a
  dedicated audio thread. No third-party audio assets to license, tiny binary impact, and sounds still play when
  the webview is throttled in the background. Linux builds need `libasound2-dev`.

## ADR-026 — 64-bit timestamps typed as `number` in TypeScript
- `specta` refuses to export `i64` (and maps `f64` to `number | null`). Millisecond timestamps stay `i64` in Rust
  and are overridden with `#[specta(type = i32)]`, which exports a plain `number`. JS numbers are exact up to
  2^53, far beyond any Unix-millisecond timestamp, so nothing is lost at runtime.

## ADR-027 — Browser mock backend
- `src/lib/mockBackend.ts` implements the IPC surface in memory when the page is not running inside Tauri. It
  powers the Vite preview, the component tests (incl. the keyboard flow test) and, later, store screenshots. The
  Rust state machine stays the source of truth in the app; the mock only approximates it.

## ADR-028 — Session result classification
- A finished focus session is `fullFocus` when focused time ≥ planned, `partialFocus` when ≥ 50 % of planned,
  otherwise `endEarly`. `abandoned` sessions are recorded but excluded from goals and stats.
- Reflection gets a keyboard toggle (`B`) for "start break", so focus → reflection → break works without the mouse
  even when auto-break is off.

## ADR-029 — Window size and position via tauri-plugin-window-state
- The official plugin restores size, position and maximized state per window; no custom code to keep in sync
  with three platforms. It is disabled in `--smoke-test` runs so CI never reads or writes a saved state.
- Collapsing the calendar is an app preference (`window.calendarCollapsed`); the frontend resizes the window to
  ~480 px wide when collapsing and back to 1120 px when expanding (never while maximized).

## ADR-030 — Editing recorded sessions from the calendar
- **Move** (start and end shifted by the same amount) carries the pause intervals along. **Resize** clips pauses
  to the new span (soft-deleting the empty ones). Focus, pause and overtime durations are recomputed, and the
  result of a non-abandoned focus session is re-classified against its planned time (ADR-028).
- A session cannot end more than a minute in the future (records, not plans) nor last more than 24 h.
- Moves snap the *offset* to 15 minutes (exact times are kept), resizes snap the edge to the quarter hour;
  Alt switches to 1-minute precision. Unchanged time fields in the detail sheet keep their exact seconds.
- Deleting is a soft delete with a 5-second undo; sync-ready columns stay intact.

## ADR-031 — `momentum-store` exports its own TypeScript types
- The store crate gets an optional `specta` feature (like `momentum-core`), so calendar types (`StoredSession`,
  `SessionEdit`, `ManualSession`) are returned by commands as-is instead of being mirrored by DTOs.

## ADR-032 — Journal analytics are computed in TypeScript
- Deviation from PLAN.md ("analytics in Rust"): KPIs, histograms, heatmap, barcode and streaks are pure
  functions in `features/journal/analytics.ts`, computed from the raw sessions of the last ~400 days.
- Why: the numbers depend on the *local* calendar (DST days, locale first weekday, wall-clock hours) which the
  webview already knows; one implementation serves both the Tauri app and the browser mock; filters and the
  period selection recompute instantly without IPC round trips. A year of heavy use is a few thousand rows.
- Rust keeps what needs the database: full-text search (FTS5), export/import, backups. If analytics ever need
  to run headless (CLI, widgets), the functions port 1:1.

## ADR-033 — Export/import format
- One JSON/CSV schema (`momentum-core::interchange`), a superset of Session's documented export fields
  (title, category {id, title, status, color}, type `fullFocus|partialFocus|endEarly|pause|rest`, duration and
  pause duration in seconds, start, end, notes, pause details) plus `mood`, `plannedDuration`, `kind`,
  `result`, so a Momentum export round-trips losslessly. CSV stores pauses as a JSON column.
- Import is tolerant (case-insensitive key aliases, ISO 8601 or epoch seconds/ms, derived durations) and
  idempotent: duplicates are detected by id, else by start/end/kind/intention. Categories are matched by id,
  then by title (case-insensitive), else created with the next palette color. Unreadable rows are reported
  (row + reason), never fatal.
- The demo-data generator produces this JSON and goes through `import_sessions_text`, so it exercises the real
  import path instead of a test-only insert.

## ADR-034 — Backups
- `backups/` next to the database. A daily automatic copy is made at launch (if the last one is ≥ 20 h old)
  with `VACUUM INTO` (consistent, compact, no lock on the live DB); the 7 newest automatic copies are kept.
  Manual copies are never rotated.
- Restore only accepts a file name from that folder, validates it is a Momentum database, makes a manual
  safety copy of the current data first, then copies it in with SQLite's online backup API and re-runs
  migrations (older backups upgrade in place). Disabled in `--smoke-test` runs.

## ADR-035 — The journal is a view of the main window
- The journal replaces the timer + calendar panels in the same window (toolbar icon, `Ctrl/⌘+J`, `Esc` back)
  rather than opening a second window: no window-state or IPC duplication, the timer keeps running underneath
  (its panel stays mounted, hidden), and a narrow (timer-only) window is widened when the journal opens.

## ADR-036 — Chart rules and the category palette
- Charts are hand-rolled SVG/HTML (no chart library): color follows the category entity, bars ≤ 24 px with
  4 px rounded data ends, 2 px surface gaps between stacked segments and donut slices, 1 px recessive
  gridlines, a legend for ≥ 2 series, text in text tokens (never in the series color), a hover tooltip on
  every mark, a table view for the histogram, `role="img"` + descriptive labels. Single-series marks
  (sparklines, heatmap, calendar shading, streak) use the active accent `--cat` as a one-hue ramp.
- The default category palette was run through the dataviz palette validator. Light (surface `#FBFAF7`):
  all checks pass; contrast < 3:1 for teal/amber/green/orange → relieved by labels, legends and the table
  view. Dark (surface `#2A2A2D`): CVD and normal-vision separation pass; teal/amber/green/orange sit above
  the dark lightness band and violet `#7C3AED` is at 2.5:1 contrast. Category colors are user-chosen identity
  colors, so they are not re-stepped per theme; identity is never carried by color alone (names next to
  swatches, legends, tooltips, table view).
- Deltas use reserved status tokens `--good` / `--bad`, always with an arrow and a signed percentage; break
  time deltas are neutral (more breaks is neither good nor bad).

## ADR-037 — One action layer for everything outside the window
- The tray menu, global shortcuts, the `momentum://` URL scheme, the CLI and the mini player all go through
  one `Action` enum (`momentum_core::automation`, pure and unit-tested parsing) executed by
  `control::perform` in the app. Semantics are therefore identical everywhere: "toggle pause" starts the
  previous session when idle, skips breathing, pauses or resumes; "finish" ends a break during a break;
  "break" validates the reflection or records the focus session first.
- `start` resolves the category by id, then by title (case-insensitive; created with the next palette color
  if missing), then falls back to the first active category. `notes` are held in memory for that run and
  prefill the reflection once (`take_pending_notes`).
- Links are untrusted (any web page can open one, usually after a browser prompt): `momentum://` cannot
  `quit` or `status`, a link's `categoryName` only matches an existing category (no creation — the CLI can
  create one), and intention / category / notes are capped at 200 / 64 / 10 000 characters. `abandon`
  stays available as the spec requires; it can be undone for 5 s.
- Actions that need the window (`open` a view, the reflection) show the main window and emit a `navigate`
  event; the frontend maps it to its views (`main`, `analytics` = journal, `calendar`, `settings/<section>`).

## ADR-038 — The tray icon is drawn at runtime
- The tray / menu bar icon is a small RGBA ring rasterized in Rust (4×4 supersampling, no image crate or
  tiny-skia dependency): the ring empties in the category color as time passes, a dot when running, two bars
  when paused, a full ring in overtime, the bare track when idle. It is redrawn only when the 1/60 step,
  color or style changes; a ticker refreshes the tooltip every second while a session runs (10 s otherwise).
- macOS shows the remaining time as menu bar text (option, on by default) and opens the menu on left click;
  Windows/Linux open the menu on right click and toggle the main window on left click. Linux uses the
  AppIndicator backend of Tauri's tray.
- Tray strings are translated on the Rust side from the same locale files; the menu is relabelled when the UI
  language changes.

## ADR-039 — Window presence options
- The main window is created hidden and shown by the app at startup, except when launched at login with
  "start in the background" (default on); `tauri-plugin-window-state` restores size/position but never
  visibility.
- "Keep running when the window is closed" (default on, only when a tray exists): closing hides the window,
  quitting is explicit (tray, CLI `quit`). Single instance: launching again shows the existing window (or
  forwards the `momentum://` URL).
- "Hide from Dock / taskbar": `ActivationPolicy::Accessory` on macOS, `skip_taskbar` elsewhere; only applied
  while a tray icon exists so the app can never become unreachable.
- "Not in Alt-Tab during focus" is implemented as hiding the main window during focus until the reflection
  (a hidden window is out of the taskbar and Alt-Tab on every OS); the mini player and tray stay available.
- The mini player is a second webview window (`mini`, 272×64, frameless, transparent, always on top, no
  taskbar entry) rendering the same bundle with a `MiniPlayer` root; it can open automatically when a focus
  session starts and closes itself at the reflection if it was opened that way.

## ADR-040 — The CLI is the app binary in client mode
- `momentum <command>` (start, start-previous, pause, resume, toggle, break, finish, abandon, open views,
  mini, status [--json], quit) is handled by the same executable before Tauri starts: no sidecar to build
  per target triple, nothing extra to sign or ship, and the CLI version always matches the app.
- Transport: the running app listens on `127.0.0.1:<random port>` and writes `control.json`
  (`{port, token, pid}`, user-only permissions on Unix) to its data folder; each request is one JSON line
  with the token (compared in constant time), size- and time-limited. Loopback TCP works the same on all
  three OSes (named pipes / Unix sockets would need two implementations). If the app is not running, the CLI
  starts it and waits up to 15 s (except for `status` and `quit`).
- On Windows the GUI-subsystem binary attaches to the parent console to print output.

## ADR-041 — Do Not Disturb is a best-effort template
- No OS offers a public, reliable "Do Not Disturb" toggle for apps (PLAN R7), so it is an opt-in template,
  never a promise: macOS runs two user-chosen Shortcuts (`shortcuts run "<name>"`) at focus start/end (e.g.
  ones that toggle a Focus), GNOME sets `org.gnome.desktop.notifications show-banners`, and Windows has no
  supported API — the setting is disabled there with a button to the system notification settings.
- Commands run in a background thread and only log failures; they never block or fail the timer.

## ADR-042 — Settings live in the main window
- Settings are an in-window view like the journal (toolbar icon, `Ctrl/⌘+,`, `Esc`), one section per deep
  link slug (`momentum://settings/<section>`); slugs of sections that do not exist yet fall back to General.
  Phase 5 ships General, Keyboard shortcuts, Menu bar & Dock, Window, Automations (Do Not Disturb, URL and
  CLI reference), Developer (URL tester) and About.
- System settings are one JSON value (`system.settings`) read tolerantly (missing fields take defaults) and
  applied to the OS on launch and on each change; the OS answer (shortcut conflicts, autostart refusal) is
  returned and shown next to the setting instead of pretending it worked.
- Global shortcuts are recorded from the physical key (`KeyboardEvent.code`) so they survive layout changes;
  a modifier is required except for F-keys.

## ADR-043 — Block lists, matching and blocker settings
- One table (`blocklist_entry`) holds sites and apps, each in the **focus** or **break** list. Site lists
  work either as a block list or as an allow list (everything else is blocked), chosen per list; entries
  remember the mode they were added in, so switching modes never mixes the two sets. Apps only support block
  lists: an allow list of apps would push away the user's own tools (terminals, editors, the OS shell).
- Site patterns are normalized (no scheme, no `www.`, lower case, no query or trailing slash) and match the
  host and its subdomains, an optional path prefix (`youtube.com/shorts`) and `*` wildcards. Non-web URLs
  (`chrome://`, `about:`, extension pages, `file://`) are never blocked so the browser stays usable. The
  matcher exists twice (Rust for the app, TypeScript in the extension) and both run the same cases from
  `extension/src/match.cases.json`.
- Nothing is blocked by default: new users get one-click suggestions (YouTube, Reddit, X…), not a list.
- Breathing counts as focus; a paused focus session keeps blocking (pausing is not a way around it).
- Blocker settings are one JSON value (`blocker.settings`) read tolerantly, like the system settings.

## ADR-044 — Browser extension talks to the app over a local WebSocket
- **Choice:** a WebSocket server on `127.0.0.1:47390` (fixed port) inside the app, instead of Native
  Messaging. Native Messaging needs a host manifest installed per browser and per OS (registry keys on
  Windows, a different folder for each of Chrome, Edge, Brave, Opera, Vivaldi, Firefox, Flatpak/Snap
  browsers…) and launches a new process per connection; a loopback socket works identically everywhere and
  lets the extension notice when the app starts or quits. Cost: a fixed port that may be taken (the error is
  shown in Settings › Site blocker).
- **Who may connect:** only loopback, only browser-extension origins (`chrome-extension://`,
  `moz-extension://`, `safari-web-extension://`) — web pages are refused at the handshake (HTTP 403) since
  any site could otherwise open `ws://127.0.0.1`.
- **Pairing:** the app shows an 8-character code (`ABCD-EFGH`, unambiguous alphabet) that the user types
  once in the extension popup. It is single-use (rotated after a success) and rotates after 5 wrong attempts.
  The extension receives a random 256-bit token; the app stores only its SHA-256. Unauthenticated sockets
  are closed after 10 s; forgetting a browser in Settings disconnects it within 5 s.
- **Protocol:** JSON messages. The app pushes a `state` (is blocking active, list, mode, patterns,
  intention, category color, planned/remaining time and server clock, emergency availability) on every
  change; the extension computes the countdown locally and sends `ping` every 30 s (`alarms`) to keep MV3
  service workers alive and to reconnect.
- **Offline behaviour:** if the app disappears mid-session the extension keeps blocking until the session's
  planned end (+ a grace period), then restores tabs, so quitting the app is not a bypass and a crash never
  blocks forever.
- **Tabs:** a blocked tab is navigated to the extension's own page with the original URL in the query; when
  blocking stops (end of session, emergency, list change) every such tab is sent back to its URL. Same code
  for all browsers, built twice (`dist/chromium` with a service worker, `dist/firefox` with an event page and
  a gecko id).

## ADR-045 — App blocker: polling the foreground app per OS
- A background thread checks the foreground app every 600 ms during focus (no event hooks: they differ per
  OS, need a message loop or run loop on a specific thread, and 600 ms is fast enough to push an app away
  before it is used).
  - Windows: `GetForegroundWindow` → process image name; **hide** = `ShowWindow(SW_MINIMIZE)`,
    **quit** = `WM_CLOSE` to the window (the app can still ask to save).
  - macOS: `NSWorkspace.frontmostApplication` (objc2); hide / terminate through `NSRunningApplication`
    (the polite terminate, not force).
  - Linux X11: `_NET_ACTIVE_WINDOW` + `_NET_WM_PID` (x11rb); hide = `WM_CHANGE_STATE` iconic, quit =
    `_NET_CLOSE_WINDOW`.
  - Linux **Wayland**: no protocol lets an app see or act on another app's windows. Momentum degrades to a
    process fallback: with the *Quit* action, listed processes (from `/proc`) get `SIGTERM` during focus;
    *Hide* and the overlay are unavailable, and Settings says so.
- **Never touches system processes:** a protected list (Explorer, dwm, winlogon, Finder, Dock, loginwindow,
  SystemUIServer, gnome-shell, plasmashell, Xorg, Xwayland, systemd…) and Momentum itself are skipped even if
  listed, and they cannot be added.
- Apps are identified by executable name (or bundle id on macOS) and display name; the picker lists apps
  that currently have a window. Icons are not shown in this phase (each OS needs its own icon extraction);
  names and executables are.
- When an app is pushed away, an optional "Focused on: <intention>" pill appears for 2.5 s at the top of the
  primary screen (`overlay` window: always on top, no focus, no taskbar entry).

## ADR-046 — Emergency unblock counts as distracted
- The blocked page offers "Unblock for N min" (1–30, default 5, can be turned off). It lifts site *and* app
  blocking for that time, then blocking resumes by itself.
- Using it is recorded for the run; when the session is saved without a mood, it is saved as *distracted*,
  and the reflection preselects *distracted* (the user can still change it). Honest data beats a clean
  streak, and it keeps the button from being free.
- Only during focus: breaks have nothing to protect.

## ADR-047 — Calendars: our own ICS reader, read-through cache, one event per session
- **Reading:** ICS feeds (`https://` or `webcal://`, no account) and Google / Outlook calendars. ICS is parsed
  by a small reader in `momentum-core::ical` (unfolding, escapes, `TZID` with IANA and Windows zone names,
  all-day dates, `DURATION`, `RRULE` daily/weekly/monthly/yearly with `INTERVAL`, `COUNT`, `UNTIL`, `BYDAY`
  incl. ordinals, `BYMONTHDAY`, `EXDATE`, `RECURRENCE-ID` overrides, cancelled events; bounded expansion).
  Existing crates either pull a large dependency tree or skip recurrence and time zones, which are what
  real feeds use.
- Events are fetched for the visible week only, cached per source for a few minutes, and drawn muted in
  the timeline (dashed border, calendar color at low opacity); all-day events are a strip above it. Errors
  stay per source in Settings, never in the timeline.
- Clicking an event offers "Start a session on this slot": a focus session titled like the event, planned
  until its end (max 4 h), only when idle and the slot is not over.
- **Writing** (opt-in per Google / Outlook calendar, optionally for one category): one event per finished
  focus session (not abandoned), created off the engine thread after the session is stored. **Export**
  writes all focus sessions as an `.ics` file (UTC, stable `UID`s so a re-import updates instead of
  duplicating).

## ADR-048 — OAuth: loopback + PKCE, tokens in the OS keychain, bring your own client ID
- Google and Microsoft sign-in use the system browser, a one-shot `127.0.0.1` / `localhost` loopback
  redirect on a random port and PKCE (RFC 8252); no embedded web view (both providers block them, and it
  would see the password).
- Access and refresh tokens are stored in the OS keychain (`keyring`: Keychain, Credential Manager, Secret
  Service) under the service `app.momentum.desktop`, never in SQLite or backups; the database only keeps
  the account id, kind and label. Disconnecting deletes the secret, the account's calendars and the cached
  tasks.
- **Client IDs:** Momentum has no verified OAuth apps yet (Google requires a security review for calendar
  write scopes, which needs a published app and domain). Until then users paste their own "Desktop app"
  client (Google: id + non-confidential secret) and a public client (Microsoft Entra) in Settings ›
  Calendars › OAuth clients. Shipping official client IDs later only fills the defaults.
- HTTP uses `ureq` with the platform's TLS (`native-tls`): no `ring` / `aws-lc` build on Windows ARM64, and
  the OS certificate store is used.

## ADR-049 — Slack: a pasted user token, status restored after focus
- Slack OAuth requires an `https` redirect and a client secret, which a desktop app cannot keep. The user
  creates a Slack app with the user scopes `users.profile:read`, `users.profile:write`, `dnd:write`,
  installs it in each workspace and pastes the `xoxp-` token (checked with `auth.test` before saving; kept
  in the keychain). Several workspaces are supported.
- When focus starts (after breathing): the current status is saved (in the database, so a crash cannot
  lose it), then set to "<emoji> Focusing until 16:27" (+ the intention if the user opted in), expiring at
  the planned end; notifications are snoozed until then if enabled. When the run leaves focus (pause,
  break, reflection, abandon) the saved status is put back and the snooze ended. Calls run on a thread,
  never under the engine lock; at launch a leftover status is restored.

## ADR-050 — Tasks and automations
- **Tasks:** Todoist (API v1), Linear (GraphQL, assigned and not completed), GitHub (open issues assigned
  to the user), a Markdown file (`- [ ]` lines) and Things 3 "Today" (macOS, JXA). Personal tokens, kept in
  the keychain. Tasks are cached 2 minutes and refreshed in the background so typing never waits on the
  network; they appear in the intention suggestions with their source, and picking one stores
  `source:account:id` in `session.source_task_ref`. Optionally the task is completed when its session ends
  with full or partial focus (Markdown: the line is ticked only if its text still matches).
- **Scripts:** one optional script per event, named after it (`session_start.ps1`, `break_end.sh`…:
  `.ps1`, `.bat`, `.cmd` on Windows; `.sh`, `.scpt`, `.applescript` on macOS; `.sh` on Linux) in a scripts
  folder (default `<app data>/scripts`). Off by default; they run with the user's rights, without a console
  window, with the `MOMENTUM_*` variables, a timeout (default 30 s, then killed) and their output (4 000
  chars) kept in a 200-entry run log shown in Settings.
- **Webhooks:** per event, a JSON `POST` of the same context (10 s timeout); the status code is logged.
- **Templates** (quit / open an app, Spotify URI, Do Not Disturb) write a commented script into the
  folder, never over an existing one, so what runs is always a file the user can read. "Test" runs an
  event's script and webhooks with sample values (`MOMENTUM_TEST=1`).

## ADR-051 — Window tracker prompt is a small window of our own
- While idle and enabled, the foreground window's title and app name are checked every 4 s against the
  user's keywords (case-insensitive substring). A match shows "Start a session on “report”?" with Start /
  Not now, at most once per keyword per cooldown (5 min – 8 h, default 30), and never over Momentum itself.
- System notifications cannot carry an action button on every OS (Windows needs a registered COM
  activator, Linux depends on the daemon), so the prompt is a 360×96 always-on-top window (`prompt`) that
  does not take focus and closes itself after 20 s. Start uses the keyword as the intention and the rule's
  category.
- Window titles never leave the machine and are not stored.

## ADR-052 — Ambient sounds are generated, not shipped
- Built-in ambiences (white, pink, brown noise, rain, café, forest, waves) are synthesized in real time
  (filtered noise, envelopes, random drops, chirps and clinks): no audio files to license or download, a
  few KB of code. Users can import their own MP3 / WAV / FLAC / Ogg files (decoded, resampled to 44.1 kHz
  stereo, looped, max 10 min) into `<app data>/sounds`.
- One track per phase (focus, focus overtime, break, break overtime) with its own volume, a master volume
  and a crossfade (default 3 s); pauses and the reflection fade to silence. The output stream only exists
  while something plays, so the audio device is released when silent.

## ADR-053 — Auto-update from GitHub Releases, installed only on the user's click
- `tauri-plugin-updater` (native-tls, like ADR-048) reads
  `https://github.com/alexroussel/momentum/releases/latest/download/latest.json`, produced by the release
  workflow, and checks the minisign signature against the public key of ADR-020 embedded in
  `tauri.conf.json`.
- Release builds check 1 minute after launch, then every 6 hours; Settings › About can turn this off and
  has "Check now". An available update shows a banner; download and install happen only on "Restart to
  update" (Windows: passive installer). Dev builds never check.

## ADR-054 — Text contrast and motion
- Measured WCAG contrast of the text tokens on every surface: the tertiary grey failed AA everywhere
  (2.1–3.4:1). New values: dark `--text-2 #b1b1b9`, `--text-3 #9c9ca4`; light `--text-3 #666670`,
  `--good #166534`, `--bad #b23a0a`. All text tokens now reach ≥ 4.5:1 on the app, panel and card
  surfaces (hover backgrounds are transient and may dip slightly below).
- "Display" offers the theme only: the accent color is the active category's color (identity of the
  timer, edited in Categories) and a density setting was not worth a second layout to maintain.
- framer-motion follows the OS "reduce motion" setting globally (`MotionConfig reducedMotion="user"`).

## ADR-055 — Onboarding
- Shown once, when `general.onboarded` is unset and there is no recorded focus session: people upgrading
  from a pre-1.0 build are not asked again. Skipping marks it done and keeps the defaults.
- Category picks create missing categories and archive unpicked ones (history kept); the first pick
  becomes the preselected category. Turning global shortcuts off clears them all (re-enable in Settings).
- "Block distracting sites" opens Settings › Site blocker at the end instead of the timer, because the
  extension must be installed and paired there.

## ADR-056 — Stable download names
- tauri-action names installers with the version (`Momentum_1.0.0_x64-setup.exe`), which cannot be
  linked from the README through `releases/latest/download/`. A last release job copies each installer
  under a version-less name (`Momentum-windows-x64-setup.exe`, `Momentum-macos-universal.dmg`,
  `Momentum-linux-x86_64.AppImage`, …) into the same release.
- The release workflow creates the draft once (`create-release`, notes taken from `CHANGELOG.md`) and
  passes its id to every tauri-action job; parallel jobs creating it themselves produced one draft each.

## ADR-057 — README captures from the mocked frontend
- Captures come from the browser preview (in-memory backend + three months of generated demo sessions,
  `?showcase`) rather than the real app: same React UI, reproducible, runnable in CI on Linux without a
  display server or personal data. The clock starts on a fixed Thursday (26 November 2026, 15:10) so the
  calendar and analytics look the same on every run; time then flows normally so animations finish.
- Window chrome (title bar, tray, menu bar) is not part of the captures; the mini player and the
  extension's blocked page (stubbed `chrome` API) are captured on their own.
- Every capture, still or animated, sits on the same stage (`scripts/screenshots/frame.mjs`): the
  window with 12 px corners and a drop shadow on a soft graphite-and-coral gradient. Animations are
  framed with ffmpeg (a pre-rendered stage and a rounded alpha mask), so they match the stills.

## ADR-058 — Static download page on GitHub Pages
- One hand-written HTML file (`site/index.html`), no framework or build step: the workflow `pages.yml`
  copies it with the README captures and the icon, writes the latest release's version into it, and
  deploys it to GitHub Pages (`https://alexroussel.github.io/Momentum/`). It redeploys when the page or
  captures change and when a release is published.
- No external requests: system fonts (Inter when installed), no analytics, no CDN. The visitor's OS and
  architecture (User-Agent Client Hints when available) only pick the highlighted installer; every link
  points at `releases/latest/download/` (ADR-056), so the page never needs editing for a new version.
- The hero video stays paused when the OS asks for reduced motion.

## ADR-059 — Captures of the real app on each OS
- The README shows the real app on macOS, Windows and Linux (DESIGN §11). The Screenshots workflow
  builds a debug app on each OS and runs `scripts/screenshots/native/run.sh`: the demo history is
  imported, a session is started with the real CLI, and the window is captured with the OS's own
  tool (`screencapture -l`, `PrintWindow`, ImageMagick under Xvfb). The CLI's output becomes the
  terminal capture, so it is never written by hand.
- The hooks (`MOMENTUM_SHOWCASE_IMPORT`, `MOMENTUM_SHOWCASE_GEOMETRY`, `src-tauri/src/showcase.rs`)
  exist only in debug builds: a release build has no way to import data or move its window from
  the environment.
- Runners are on UTC; the script moves the runner's clock to mid-afternoon so the day calendar has
  sessions. Each OS keeps its own window chrome and theme defaults; only the stage is shared.

## ADR-060 — Tray icon in the app icon's style; small UI changes after 1.0.0
- On Windows and Linux the tray shows the app icon (the taskbar one) while no session runs, and
  during a session the same tile whose dial sector shows the time left in the category color
  (dimmed when paused, full in overtime). It supersedes the bare ring of ADR-038 there; the macOS
  menu bar keeps the ring, as menu bar icons are glyphs rather than app tiles.
- The language is chosen in Settings › Language only; the timer footer keeps theme, sounds and the
  toolbar.
- The breathing intro has an on/off switch in Settings › Timer; its length (cycles) shows while it is
  on, and turning it back on restores the last length. Off is stored as 0 cycles, as before.
- Settings search (Ctrl+F in Settings): matches every word, ignoring case and accents, against
  the section titles and the locale strings of each section (`settings/search.ts` maps sections to
  locale subtrees, so a new setting is searchable once its strings are in the right subtree). A
  result opens the section, scrolls to the setting and flashes it. A setting is listed once, by its label,
  even when the words are in its description (`<key>Hint`).
- The calendar toggle shows "panel open" while the calendar is visible and "panel closed" while it
  is hidden.

## ADR-061 — Calendar zoom follows the day's sessions; UI spacing pass
- The timeline's scale is no longer a fixed 48 px per hour. Per day it takes the larger of: the
  zoom where the shortest session (5 min at least) is 20 px tall (25 px since ADR-063), so its title shows; and the zoom
  where the first to the last session, with 30 min of margin each side, fits the view. Zooms snap
  to levels (48, 60, 72, 96, 120, 144, 180, 240 px/h) so a running session doesn't make the scale
  creep. Readability wins: when both can't hold, the view shows the current time today and the
  first session on other days.
  Opening a day frames its sessions (centered when they fit); a zoom change on the same day keeps
  the middle of the view in place. Half-hour lines show from 96 px/h.
- A session's duration sits on its title's first line (shared baseline) whatever the block's
  height, instead of the bottom-right corner of tall blocks.
- Spacing fixes: the hour gutter is wide enough for the "now" tag in 12 h format; the day dot of
  the week strip sits clear of the date; the add button keeps the same gap to the scrollbar as to
  the bottom; the sound toggle moved to the right of the timer footer, balancing the theme switch.
- Thin scrollbars without a track across the app (`scrollbar-width: thin`): the default Windows
  scrollbars (15 px with arrows) crowded every scrolling panel.

## ADR-062 — Sharper captures: 2x frames and animated WebP
- Animations are no longer recorded with Playwright's video recorder (1x, lossy VP8): the script
  takes 2x JPEG screenshots (quality 95) back to back, about 18 per second, stamps each one, and
  ffmpeg rebuilds the clip from their real timings. Chromium's screencast and CDP's
  `captureScreenshot` were tried and deliver 1x frames whatever the device scale.
- The README shows animated WebP (full color, up to 1600 px wide) instead of GIF, whose 256 colors
  banded the gradients and dithered the text; the download page keeps MP4/WebM for the hero.
- Reduced motion now disables transitions (`transition: none`) instead of shortening them to
  0.01 ms: on every property, such a transition still made layout reads return old sizes (the
  calendar framed the day against its previous height, in the captures and for users who reduce
  motion).
- The day view keeps framing the sessions as they load or the zoom changes until the user scrolls
  it; afterwards a zoom change keeps the middle of the view (ADR-061).

## ADR-063 — Accessibility fixes after the axe-core audit
- Audit and method in `docs/a11y/AUDIT.md` (`pnpm a11y`): every finding is fixed; axe-core reports
  no violation on the 32 views in either theme and every Tab stop shows a focus indicator.
- **Text on a category color** (`lib/onColor.ts`): white text is kept when darkening the fill by at
  most 0.08 OKLab lightness reaches 4.5:1 (red, blue, pink, indigo, grey); otherwise the fill keeps
  its color and the text turns `#141416` (teal, amber, green, orange, cyan, lime). Chosen over
  "always dark text" (the default red would lose its white label) and "always darken" (amber turns
  brown, green turns dark). The timer sets `--cat-fill` and `--on-cat` with `--cat`; calendar blocks
  compute theirs per category and are now opaque.
- **Focus ring**: the category's hue at a fixed lightness (0.8 dark, 0.5 light), opaque, ≥ 3:1 on
  every surface; it was the category color at 70 % opacity (1.6–4.3:1). Tailwind's `ring-2` drew
  nothing because the theme has a color named `2`: widths are written `ring-[2px]`.
- **"Now" red**: `--now-text` for text (today, errors) and `--now-fill` behind the now tag's white
  time; the line and dot keep `--now-line`.
- **Structure**: one `main`, a named timer panel, a translated toolbar name; a polite status region
  announces timer changes (started, paused, resumed, overtime, complete, break) while the countdown
  stays silent; names of day tabs, calendar blocks and shortcut recorders start with their visible
  text (WCAG 2.5.3).
- **Target size**: the calendar zoom keeps every block at least 24 px tall (a 300 px/h level was
  added for 5 min breaks).

## ADR-064 — Homebrew cask, with this repository as its tap
- The tap part is superseded by ADR-065; the notes on the cask itself still hold.
- `Casks/momentum.rb` lives here and users tap the repository by URL. A separate `homebrew-momentum`
  repository would shorten the command, but needs a token to be updated from here. The official
  `homebrew-cask` is not an option while the app is not notarized.
- `homebrew.yml` installs, runs and uninstalls the cask on a Mac when it changes. When a release is
  published, it first points the cask at it (version and SHA-256 of the DMG), then commits the result.
- The cask does not remove the quarantine flag itself: it explains how to allow the app, so skipping
  Gatekeeper stays the user's choice.
- Homebrew 7 refuses casks from taps the user has not trusted, hence the `brew trust` step.
- `momentum <command>` opens the app bundle when the app is not running: started through Homebrew's
  link, the app would run from `/opt/homebrew/bin` instead of its bundle.
- `auto_updates true`: the app updates itself, so `brew upgrade` leaves it alone unless `--greedy`.

## ADR-065 — One Homebrew tap for all the apps
- The cask moved to [alexroussel/homebrew-tap](https://github.com/alexroussel/homebrew-tap), shared with
  the author's other apps: users tap and trust once, and `brew tap alexroussel/tap` needs no URL.
- The tap looks for new releases every four hours and updates the cask itself, so no token is needed
  here and a release has nothing to do for Homebrew. The cost is up to a few hours of delay.
- `tap_migrations.json` stays in this repository: it sends installs made from the earlier tap to the
  new one.
