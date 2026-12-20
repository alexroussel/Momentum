# Accessibility audit — 2026-12-16 (v1.0.1)

> **Status (2026-12-18): every finding below is fixed** (ADR-063). Re-run after the fixes: no axe
> violation on the 32 views in either theme, and no Tab stop without a visible focus. The findings
> are kept as recorded on v1.0.1.

Scope: the desktop frontend with the mocked backend (`?showcase` data), 1120×720, both themes.
Tools: axe-core 4 (`@axe-core/playwright`, WCAG 2.0/2.1/2.2 A + AA and best practices) on 32
views × 2 themes, a keyboard pass that tabs through each view and checks that every stop changes
its look, and contrast computed for the 12 category colors (axe only sees the default red).
Re-run with `pnpm a11y`; raw results in [`axe.json`](axe.json).

Not covered: real screen readers (Narrator, VoiceOver, Orca), the native windows (tray menu,
overlay, prompt), the browser extension, 200 % zoom and forced colors.

## Summary

| Area                 | State                                                                                                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Visible focus        | **Broken on the calendar blocks and the dial** (17 stops in the timer view have no indicator); fine elsewhere (global `:focus-visible` outline). The ring itself is too faint. |
| Screen-reader panels | Calendar is a named region; **the timer panel isn't**, there is no `main`, and nothing announces session state changes.                                                     |
| AA contrast          | Text tokens pass (ADR-054). **Text on category colors fails**: the primary button, calendar blocks and the "now" tag.                                                       |

axe results, per rule (unique elements across views):

| Rule                          | Impact   | Views | Elements | WCAG          |
| ----------------------------- | -------- | ----: | -------: | ------------- |
| label-content-name-mismatch   | serious  |     7 |       39 | 2.5.3 (A)     |
| color-contrast                | serious  |     7 |       35 | 1.4.3 (AA)    |
| region                        | moderate |     7 |       30 | best practice |
| target-size                   | serious  |     5 |        5 | 2.5.8 (AA)    |
| aria-allowed-attr             | critical |     3 |        2 | 4.1.2 (A)     |
| aria-input-field-name         | serious  |     2 |        1 | 4.1.2 (A)     |
| scrollable-region-focusable   | serious  |     1 |        1 | 2.1.1 (A)     |
| landmark-one-main             | moderate |    31 |        1 | best practice |
| aria-allowed-role             | minor    |     1 |        1 | best practice |
| page-has-heading-one          | moderate |     1 |        1 | best practice |

Settings (21 sections), the journal (day, week, month) and the onboarding only fail
`landmark-one-main`; nearly everything else is in the timer view and the calendar.

## Findings, by priority

### P1 — Focus

1. **`ring-2` draws nothing, app-wide.** The theme defines a color named `2` (`--color-2`, for
   `text-2`), so Tailwind reads `ring-2` as a ring _color_ and never sets a width. Affected: the
   focus ring and the "selected" ring of calendar blocks (`Timeline.tsx`), the highlighted row of
   the category picker (`CategoryPicker.tsx`). They also set `outline-none`, so a focused block
   shows nothing. Fix: `ring-[2px]` (and avoid `-1/-2/-3` width utilities while those colors exist).
2. **The dial has no focus indicator**: `outline-none` on the `<svg role="slider">` with nothing in
   its place. Fix: drop `outline-none`, add `rounded-full` so the global outline follows the dial.
3. **The focus ring fails non-text contrast (1.4.11, 3:1)**: `--focus-ring` is the category color
   at 70 % opacity. Against the panel it reaches 1.8–4.3:1 in dark and 1.6–3.2:1 in light
   depending on the category (red: 2.4 / 2.6). On a block of the same category it is invisible.
   Fix: an opaque two-tone ring (e.g. `--text-1` outline with a `--bg-app` offset) that doesn't
   depend on the category.

### P1 — Contrast (1.4.3)

4. **White text on the category color.** `.btn-primary` hard-codes `#fff`: 3.9:1 on the default
   red, 2.0–2.8:1 on teal, amber, green, cyan, lime, orange. Only violet and indigo pass. DESIGN.md
   promises a `--text-on-cat` token picked for contrast; it was never implemented. Fix: implement
   it (white or `#141416`, whichever is higher; dark text passes on 10 of 12 presets) and use it on
   every filled surface (primary and pause buttons, calendar blocks).
5. **Calendar blocks**: white titles and `white/80` durations on `cat 85 %` — as low as 1.7:1 (light
   theme, amber). Break blocks: `text-3` durations at 10 px reach 3.65:1. Same fix as 4, plus
   `text-2` for break durations.
6. **"Now" red** (`--now-line #ff4d4f`): today's weekday and date in the day strip (3.9:1 on the card)
   and white time in the now tag (3.3:1). Fix: a darker now red for text, or dark text in the tag.
7. **Category name in the intention suggestions** on the hover row: `text-3` at 4.14:1 — the
   "hover may dip" exception of ADR-054 doesn't hold here, since the row is highlighted by the
   keyboard too. Fix: `text-2` on highlighted rows.

### P2 — Screen-reader structure

8. **No `main` landmark and an unnamed timer panel.** The timer `<section>` has no label (so it is
   not a region), and the calendar sits next to it at the same level. Fix: wrap the two panels in
   `<main>`, label the timer section ("Timer"), make the toolbar label translatable (`aria-label="toolbar"`
   is hard-coded English).
9. **Nothing announces state changes.** The countdown is `aria-live="off"` (right: it ticks), but
   starting, pausing, the end of a session, overtime and the switch to a break are silent. Fix: one
   polite `role="status"` region in the timer panel with short messages ("Focus session started,
   45 minutes", "Session complete", "Overtime").
10. **Names that don't match what is shown (2.5.3)**: day tabs are labelled "Sunday, November 22,
    2026" while they show "SUN 22"; calendar blocks are labelled "title, range, duration" while the
    duration is shown next to the title. Voice-control users say what they see. Fix: start each
    name with the visible text ("Sun 22, Sunday, November 22, 2026"; "Expense report 15m, 2:49 PM –
    3:04 PM").
11. **Intention combobox**: the textarea has `aria-expanded`/`aria-autocomplete` without
    `role="combobox"`, and the suggestion `listbox` has no name. Fix: `role="combobox"` on the
    textarea, `aria-label` on the listbox.
12. **Session sheet**: `<aside role="dialog">` — use a `<div role="dialog">` (an aside can't take
    that role). The journal's day detail pane scrolls without being focusable
    (`scrollable-region-focusable`): give it `tabIndex={0}` and a label.

### P3

13. **Target size (2.5.8)**: short break blocks are 19 px tall. Keep a 24 px minimum hit area
    (the drawn block can stay thinner).
14. **Mini player** has no `h1` (best practice only; it is a separate window — give it a visually
    hidden heading or ignore).

## What passed

- All text tokens on app, panel and card surfaces in both themes (ADR-054), including the journal
  and all 21 settings sections: no contrast failure outside category-colored surfaces.
- Every control in Settings, the journal, the onboarding, the session sheet and the mini player is
  reachable with Tab and shows the global focus outline.
- Form controls are labelled; dialogs, radio groups, tabs and the slider expose their roles and
  values; reduced motion is honored.

## Windows UI Automation check (2026-12-20)

The native app (debug build, Windows 11, WebView2) was driven through UI Automation, the tree
Narrator reads, rather than by ear:

- Landmarks, the named timer and calendar regions, headings, tabs, the slider, switches and the
  radio groups come through with the same names and roles as in the browser.
- Session blocks read as their title, duration and times; their pressed state is exposed.
- The timer's live region announces "Session started: …", "Paused." and "Resumed." when the
  session is started, paused and resumed through UI Automation.

Fixed after this check:

- Keyboard hints (`Space`, `1`–`3`, `B`, the stop menu's keys) were part of control names ("Skip
  SPACE"). They are now hidden from assistive technology and declared with `aria-keyshortcuts`.
- Setting hints and errors were not tied to their control: switches, number fields, the app
  blocker action and the tracker cooldown now point to them with `aria-describedby`.
- The day summary ("2 ↑ · 3 → · 1 ↓ · 4H 5M FOCUS") was read as its sentence and then piece by
  piece, arrows included: the pieces are now hidden behind the sentence.
- "Has notes" sat between a block's title and duration: it now comes after the times.
- Uppercase styles reached names ("START SESSION", "SUN"), which some screen readers spell out.
  Text in `label-mono` and `btn-primary` goes through `<Caps>`, which gives assistive technology
  the words as written and draws the caps from a pseudo-element.

Not covered: listening with Narrator, NVDA, VoiceOver or Orca (steps in
[`SCREEN_READERS.md`](SCREEN_READERS.md)); the stop menu (it opens on pointer
or keyboard input, which UI Automation's Invoke doesn't send).
