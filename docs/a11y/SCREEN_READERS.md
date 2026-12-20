# Screen-reader check

A five-minute pass to run by ear on the installed app, with each screen reader in turn:

- **Windows:** Narrator (Ctrl+Win+Enter), or NVDA.
- **macOS:** VoiceOver (Cmd+F5).
- **Linux:** Orca (Super+Alt+S).

The automated checks (`pnpm a11y`, and the UI Automation pass in [`AUDIT.md`](AUDIT.md)) cover
names, roles and contrast. This pass covers what only a listener can judge: what is said, in what
order, and whether anything is said twice or spelled out.

Use the keyboard only. Write the result for each step in the table at the end.

## Steps

1. **Launch.** Expect the window title, then the focus in the intention field: "Intention, edit".
2. **Landmarks.** Move by landmark (NVDA: D; VoiceOver: rotor › Landmarks; Narrator: scan mode
   then D). Expect: main, "Timer" region, footer with "Toolbar" navigation, "Day calendar" region.
3. **Start.** Type an intention, Tab to the start button. Expect "Start session, button" in plain
   words, not spelled out. Press Enter.
4. **Breathing.** Expect the "Skip" button with no "Space" in its name. Let the breath end.
5. **Announcements.** Without moving the focus, expect "Session started: <intention>,
   25 minutes." Press Space: "Paused." Press Space again: "Resumed." The countdown must not be
   read every second.
6. **Finish.** Open the stop menu (Tab to "Stop working", Enter) and pick "Finish session". Expect
   "Session complete." and the reflection's three moods: "Distracted", "Neutral", "Focused", each
   a radio button, without the arrows or the 1–3 key hints.
7. **Calendar.** Tab into the week. Expect "Sun 20, Sunday, December 20, 2026, tab" (no "S U N").
   Arrow to a day with sessions, then Tab into the timeline. A block reads as
   "<title> 25m, 11:18 AM – 11:43 AM", followed by ", has notes" when it has notes.
8. **Day summary.** Read the line under the date. Expect one sentence: "4 focused, 3 neutral,
   1 distracted, 4h 55m of focus", with no arrows or dots.
9. **Settings.** Ctrl+, then Tab to a switch with a description (General › "Keep running when
   the window is closed"). Expect its name, "switch", its state, then the description.
10. **Mini player.** Open it from the toolbar. Expect a heading "Mini player" and the timer.

## Results

| Step | Narrator | NVDA | VoiceOver | Orca |
| ---- | -------- | ---- | --------- | ---- |
| 1    |          |      |           |      |
| 2    |          |      |           |      |
| 3    |          |      |           |      |
| 4    |          |      |           |      |
| 5    |          |      |           |      |
| 6    |          |      |           |      |
| 7    |          |      |           |      |
| 8    |          |      |           |      |
| 9    |          |      |           |      |
| 10   |          |      |           |      |
