# Changelog

All notable changes to Momentum. The format follows [Keep a Changelog](https://keepachangelog.com/) and the
project uses [Semantic Versioning](https://semver.org/).

## [1.0.1] — 2026-12-16

### Added

- Search in Settings (Ctrl+F): finds a setting by its name or description, ignoring case and accents, and
  opens its section on the setting, highlighted.
- An on/off switch for the breathing intro in Settings › Timer.

### Changed

- The day calendar zooms to the day's sessions: short sessions keep their title readable, and the first to
  the last session fit the view when they can.
- On Windows and Linux the tray icon looks like the app icon, its dial showing the time left.
- The language is chosen in Settings › Language only; the sound toggle moved to the right of the timer
  footer.
- Thin scrollbars, session durations aligned with their titles, and spacing fixes across the calendar.

### Fixed

- Hiding the calendar no longer hides the button that brings it back.
- The "now" time tag of the calendar is no longer clipped.

## [1.0.0] — 2026-12-02

First public release, for Windows (x64, ARM64), macOS (universal) and Linux (x64, ARM64).

### Timer

- Focus sessions named by an intention, with a category, set on a dial (drag, scroll, keyboard or typed
  durations such as `45`, `1h30`, `-10` for a break).
- Optional breathing intro, pause, overtime instead of an alarm, "went too long" alert, presence chime and
  pre-end warning.
- Reflection after each session (distracted / neutral / focused, notes), breaks and long breaks, daily goal.
- Intention suggestions from history and from Todoist, Linear, GitHub, a Markdown file or Things 3.

### Calendar and journal

- Day calendar next to the timer: sessions, external calendar events (ICS, Google, Outlook), manual entries,
  drag to adjust.
- Journal with day / week / month analytics, moods, streaks, most productive hour, full-text search.
- Export (CSV, JSON, ICS), import (including Session exports), daily automatic backups and restore.

### Focus tools

- Site blocker (browser extension for Chromium browsers and Firefox) and app blocker, block or allow lists,
  five-minute emergency unblock.
- Mini player, menu bar / tray timer, global shortcuts, Do Not Disturb, Slack status, ambient sounds.
- `momentum://` URL scheme, command-line client, scripts and webhooks on every timer event, window tracker.

### App

- First-run onboarding, full settings with deep links, dark and light themes, English and French.
- Signed automatic updates, installed when you restart.
- Local-first: no account, no cloud, no telemetry.

[1.0.1]: https://github.com/alexroussel/momentum/releases/tag/v1.0.1
[1.0.0]: https://github.com/alexroussel/momentum/releases/tag/v1.0.0
