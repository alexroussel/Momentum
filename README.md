<div align="center">

<img src="assets/icon/momentum.svg" width="96" alt="Momentum app icon: a coral dial sector on a graphite square" />

# Momentum

**Focus in sessions. Block distractions. See your progress.**

A local-first focus timer for Windows, macOS and Linux — native on x64 and ARM64. Free and open source.

[![Latest release](https://img.shields.io/github/v/release/alexroussel/momentum?color=E5484D)](https://github.com/alexroussel/momentum/releases/latest)
[![CI](https://github.com/alexroussel/momentum/actions/workflows/ci.yml/badge.svg)](https://github.com/alexroussel/momentum/actions/workflows/ci.yml)
[![Build](https://github.com/alexroussel/momentum/actions/workflows/build.yml/badge.svg)](https://github.com/alexroussel/momentum/actions/workflows/build.yml)
[![Downloads](https://img.shields.io/github/downloads/alexroussel/momentum/total?color=E5484D)](https://github.com/alexroussel/momentum/releases)
[![Platforms](https://img.shields.io/badge/platforms-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-2b2b2f)](#on-every-desktop)
[![License: MIT](https://img.shields.io/badge/license-MIT-E5484D.svg)](LICENSE)

<img src="docs/assets/hero.webp" width="900" alt="Typing the intention “Write the launch post”, turning the dial to 45 minutes and starting the session: the dial fills with the category color and counts down." />

### Download

[![Windows x64](https://img.shields.io/badge/Windows-x64-2b2b2f?style=for-the-badge&logo=windows)](https://github.com/alexroussel/momentum/releases/latest/download/Momentum-windows-x64-setup.exe)
[![Windows ARM64](https://img.shields.io/badge/Windows-ARM64-2b2b2f?style=for-the-badge&logo=windows)](https://github.com/alexroussel/momentum/releases/latest/download/Momentum-windows-arm64-setup.exe)
[![macOS](https://img.shields.io/badge/macOS-Apple%20silicon%20%2B%20Intel-2b2b2f?style=for-the-badge&logo=apple)](https://github.com/alexroussel/momentum/releases/latest/download/Momentum-macos-universal.dmg)
<br />
[![Linux x64 AppImage](https://img.shields.io/badge/Linux-x64%20AppImage-2b2b2f?style=for-the-badge&logo=linux)](https://github.com/alexroussel/momentum/releases/latest/download/Momentum-linux-x86_64.AppImage)
[![Linux ARM64 AppImage](https://img.shields.io/badge/Linux-ARM64%20AppImage-2b2b2f?style=for-the-badge&logo=linux)](https://github.com/alexroussel/momentum/releases/latest/download/Momentum-linux-arm64.AppImage)

`.msi`, `.deb` and `.rpm` packages are on the [download page](https://alexroussel.github.io/Momentum/) and the
[releases page](https://github.com/alexroussel/momentum/releases/latest).
Momentum updates itself (signed updates, installed when you restart).

</div>

## Why Momentum

Name what you are about to do, turn the dial, focus. When the time is up, Momentum asks how it went,
then suggests a break. Everything stays on your computer: no account, no cloud, no telemetry.

## Features

<table>
<tr>
<td width="50%">
<img src="docs/assets/dial.webp" alt="Turning the dial with the arrow keys: up to a 45-minute focus session in the category color, then down past zero into a 10-minute break in a calmer color." />
<b>A dial, not a form.</b> Drag, scroll or type a duration (<code>45</code>, <code>1h30</code>, <code>-10</code> for a break).
The dial and the window take the color of the category.
</td>
<td width="50%">
<img src="docs/assets/suggestions.png" alt="The intention field open with suggestions: recent intentions with their category, and tasks from a Markdown file and GitHub issues." />
<b>Intentions you already had.</b> Recent intentions, with their category, and open tasks from
Todoist, Linear, GitHub, a Markdown file or Things.
</td>
</tr>
<tr>
<td>
<img src="docs/assets/overtime.webp" alt="The last seconds of a 25-minute session: the countdown reaches zero, the timer panel takes the category color and starts counting overtime, with a Start break button." />
<b>Overtime, not an alarm.</b> When the planned time is up the timer keeps counting, so you can finish the thought.
</td>
<td>
<img src="docs/assets/reflection.png" alt="The reflection screen: “What did you learn during this session?”, three moods (distracted, neutral, focused), notes and Validate session." />
<b>A ten-second reflection.</b> Distracted, neutral or focused, plus a note. It becomes your history.
</td>
</tr>
<tr>
<td>
<img src="docs/assets/analytics.png" alt="The journal in month view: total focus, average per day, most productive hour, moods and the daily goal streak." />
<b>Analytics that answer questions.</b> Your most productive hour, your most distracted moments, streaks,
moods and focus by category — by day, week or month, with full-text search.
</td>
<td>
<img src="docs/assets/blocked.png" alt="The page shown instead of a blocked site: “Focused on Write the launch post”, a countdown dial at 27:36 and a five-minute emergency unblock." />
<b>Blocks what distracts you.</b> Sites (browser extension) and apps, allow- or block-list, with an honest
five-minute emergency exit.
</td>
</tr>
<tr>
<td>
<img src="docs/assets/mini.webp" alt="The mini player: the intention, the time left and a progress ring; pausing and resuming from its buttons." />
<b>Always within reach.</b> A floating mini player, a menu bar / tray timer and global shortcuts.
</td>
<td>
<img src="docs/assets/automation.png" alt="Settings › Automations: Do Not Disturb, the momentum:// URL scheme and command-line examples." />
<b>Scriptable.</b> <code>momentum://</code> links, a CLI, scripts and webhooks on every timer event,
calendars (Google, Outlook, ICS), Slack status and Do Not Disturb.
</td>
</tr>
</table>

<details>
<summary><b>Light theme</b></summary>

<img src="docs/assets/main-light.png" alt="The main window in the light theme: the idle timer and the day calendar." />
<img src="docs/assets/session-light.png" alt="A running session in the light theme." />

</details>

<details>
<summary><b>A running session, still</b></summary>

<img src="docs/assets/session-dark.png" alt="A running 45-minute session: the intention as a title, the dial filled in the category color, 27:35 left, and the day's sessions in the calendar on the right." />

</details>

<details>
<summary><b>First launch</b></summary>

<img src="docs/assets/onboarding.png" alt="Onboarding step 2 of 4: pick two or three categories among suggestions." />

Four short, skippable screens: your name and daily goal, a few categories, your preferred durations
(25/5, 45/15, 50/10 or your own) and optional notifications, shortcuts and site blocking.

</details>

## On every desktop

The same app, built and captured on each system by CI: here with a session started from the command line.

<table>
<tr>
<td width="33%"><img src="docs/assets/os-macos.png" alt="Momentum on macOS: a running session “Write the launch post”, 44:39 left, and the day's sessions in the calendar, in a native macOS window." /></td>
<td width="33%"><img src="docs/assets/os-windows.png" alt="Momentum on Windows 11: the same running session and day calendar, with Windows caption buttons." /></td>
<td width="33%"><img src="docs/assets/os-linux.png" alt="Momentum on Linux: the same running session and day calendar." /></td>
</tr>
<tr>
<td align="center">macOS</td>
<td align="center">Windows 11</td>
<td align="center">Linux</td>
</tr>
</table>

## Installation

Download the installer for your system above.

- **Windows**: run the `-setup.exe`. Windows SmartScreen may warn about an unknown publisher until the app
  is code-signed: choose _More info → Run anyway_.
- **macOS**: open the `.dmg` and drag Momentum to Applications, or install it with
  [Homebrew](https://brew.sh), which also adds the `momentum` command:

  ```sh
  brew tap alexroussel/momentum https://github.com/alexroussel/Momentum
  brew trust --cask alexroussel/momentum/momentum # Homebrew 7 and later
  brew install --cask alexroussel/momentum/momentum
  ```

  The app is not notarized yet, so macOS blocks the first launch:
  - macOS 15 Sequoia and later: open Momentum, click _Done_, then go to _System Settings → Privacy &
    Security_, scroll to _Security_ and click _Open Anyway_ next to Momentum, and confirm.
  - macOS 14 and earlier: right-click Momentum in Applications and choose _Open_.
  - Or, in Terminal: `xattr -dr com.apple.quarantine /Applications/Momentum.app`.

  This is needed once; after that Momentum opens normally.

- **Linux**: make the AppImage executable (`chmod +x Momentum-linux-*.AppImage`) and run it, or install the
  `.deb` / `.rpm` from the releases page.

### Browser extension (site blocker)

The site blocker is a browser extension in [`extension/`](extension/) that only talks to the app on this
computer. Until it is published in the stores, build and load it yourself:

```sh
pnpm --filter @momentum/extension build
```

- Chrome, Edge, Brave, Opera, Vivaldi: open the extensions page, enable developer mode, _Load unpacked_ and
  pick `extension/dist/chromium`.
- Firefox: `about:debugging` → _This Firefox_ → _Load Temporary Add-on…_ → `extension/dist/firefox/manifest.json`.

Then open the extension from the toolbar and type the pairing code shown in Momentum › Settings › Site blocker.

## Keyboard shortcuts

| In the app                                 |                                     |
| ------------------------------------------ | ----------------------------------- |
| <kbd>Enter</kbd>                           | Start the session / finish it       |
| <kbd>Space</kbd>                           | Pause / resume (skip the breathing) |
| <kbd>B</kbd>                               | Take a break                        |
| <kbd>↑</kbd> <kbd>↓</kbd> on the dial      | ± 1 minute (<kbd>Shift</kbd>: ± 5)  |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>K</kbd>  | Choose the category                 |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>Z</kbd>  | Undo an abandoned session           |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>J</kbd>  | Journal and analytics               |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>,</kbd>  | Settings                            |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>\\</kbd> | Show / hide the calendar            |
| <kbd>Esc</kbd>                             | Back to the timer                   |

| Anywhere (global, editable in Settings)                  |                                  |
| -------------------------------------------------------- | -------------------------------- |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>Alt</kbd> <kbd>P</kbd> | Pause / resume                   |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>Alt</kbd> <kbd>F</kbd> | Finish                           |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>Alt</kbd> <kbd>B</kbd> | Take a break                     |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>Alt</kbd> <kbd>R</kbd> | Start the previous session again |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>Alt</kbd> <kbd>O</kbd> | Show / hide the window           |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>Alt</kbd> <kbd>M</kbd> | Mini player                      |

## Automation

```sh
# URL scheme (launchers, Shortcuts, Stream Deck…)
momentum://start?intent=Write%20report&duration=45&categoryName=Work
momentum://pause · resume · toggle · break · finish · abandon
momentum://settings/shortcuts

# Command line (talks to the running app)
momentum start --intent "Write report" --duration 45
momentum status --json
```

<img src="docs/assets/terminal.png" width="760" alt="A terminal: momentum start “Write the launch post” for 45 minutes in Writing, then status, pause, status and resume, each printing the phase, time left, intention, category and sessions today." />

Scripts named after an event (`session_start.sh`, `break_end.ps1`, …) run with `MOMENTUM_*` environment
variables, and webhooks receive the same data as JSON. See Settings › Automations.

## Import from Session

Momentum reads the CSV and JSON exports of the Session app (and its own exports): Journal › Data ›
_Import CSV / JSON…_, or Settings › Data. Duplicates are skipped and categories are matched by name, so
importing twice is safe.

## Build from source

Prerequisites: Rust (stable), Node.js ≥ 22, pnpm, and the
[Tauri 2 system dependencies](https://v2.tauri.app/start/prerequisites/) for your OS.

```sh
pnpm install
pnpm dev          # run the desktop app in development mode
pnpm build        # build installers for the current platform
```

Checks:

```sh
pnpm lint && pnpm typecheck && pnpm test
cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace
```

README captures are generated from the app's browser preview with demo data
(`pnpm screenshots`, needs ffmpeg) or by the _Screenshots_ workflow.

## Contributing

Issues and pull requests are welcome. Please read [docs/DESIGN.md](docs/DESIGN.md) and
[docs/DECISIONS.md](docs/DECISIONS.md) first; translations live in [`locales/`](locales/). Everything in
the repository is in English, except the translation files themselves.

## License

[MIT](LICENSE). Fonts: Inter and JetBrains Mono (SIL Open Font License).
