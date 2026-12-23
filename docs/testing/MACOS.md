# Brief: full test of Momentum on macOS (report only)

You are testing **Momentum**, a focus timer (Tauri 2, React), as installed with Homebrew on a real Mac.
Your only deliverable is one report file. Someone else reads it on another machine and fixes the code,
so every finding must be reproducible from the text alone.

Fixed after 1.0.1, so report them only if the version under test is newer: `momentum start` with the app
closed runs it from Homebrew's link instead of `/Applications` (C2, C5), and the accessibility changes in
`docs/a11y/AUDIT.md` (A1, A2).

Source and expected behavior: <https://github.com/alexroussel/Momentum> (`README.md`, `docs/DESIGN.md`,
`docs/DECISIONS.md`). Read it; do not build it.

## Rules

1. **Change nothing.** No source edits, commits, pushes, issues or pull requests. No fixes, no
   workarounds left in place. When something fails, record it and move on.
2. **Leave the Mac as you found it.** Back up Momentum's data first, restore it at the end, and undo
   every setting you toggle. Never touch other apps' data. Use only TextEdit and Calculator as targets
   for the app blocker, with no unsaved document open.
3. **Ask the user before** anything that needs their password, a macOS permission (Accessibility, Screen
   Recording, Notifications, Automation), or "Open Anyway". They click; you don't work around it.
4. **No real accounts.** Do not connect Google, Microsoft, Slack, Todoist or the like. Check only that
   those screens open and explain themselves.
5. **Do not update the app**, even if it offers to, and do not submit anything to a third party.
6. **Report what you saw.** Never mark PASS from reading code or from a similar test. If you could not run
   a test, mark it BLOCKED (and why) or NOT RUN.
7. **Keep private data out of the report**: replace the user name with `USER`, and leave out window titles,
   app lists, tokens (`control.json` holds one) and the pairing code. Look at each screenshot before you
   keep it.

Drive the app with whatever you have: the `momentum` command, `momentum://` links (`open "momentum://…"`),
computer use, or `osascript` with System Events. Where only a human can tell (sound, menu bar, animation,
a permission dialog), ask the user one short question at a time and mark the answer "user-observed".

## 0. Prepare

```sh
mkdir -p ~/momentum-test/shots
D="$HOME/Library/Application Support/app.momentum.desktop"
ls -la "$D" ~/Library/LaunchAgents/Momentum.plist /Applications/Momentum.app 2>&1
sw_vers; uname -m; sysctl -n machdep.cpu.brand_string; brew --version; defaults read -g AppleLocale
```

- If Momentum is already installed or has data, tell the user, quit it (`momentum quit` or its menu), then
  copy: `cp -Rp "$D" ~/momentum-test/data-backup`. Do not start until the copy is checked (`diff -r`).
- If `/Applications/Momentum.app` exists and was not installed by Homebrew, stop and ask the user.
- Record the displays (count, Retina or not), the appearance (light, dark), and "Reduce motion".

## 1. Install (Homebrew)

| ID | Do | Expect |
| --- | --- | --- |
| I1 | `brew tap alexroussel/momentum https://github.com/alexroussel/Momentum` | Taps without error |
| I2 | `brew trust --cask alexroussel/momentum/momentum` (Homebrew 7 and later), then `brew install --cask alexroussel/momentum/momentum` | Installs `/Applications/Momentum.app`, links `momentum`, prints the Gatekeeper note |
| I3 | `brew info --cask alexroussel/momentum/momentum`; compare with the latest GitHub release and with Settings › About | Same version in all three |
| I4 | `codesign -dv --verbose=2`, `codesign --verify --deep --strict`, `lipo -archs …/MacOS/momentum` | Ad-hoc signature, valid; `x86_64 arm64` |
| I5 | First launch from Finder | macOS blocks it (not notarized). Record the exact dialog. "Damaged" instead of "could not verify" is a finding |
| I6 | The user allows it in System Settings › Privacy & Security | Opens, and opens directly the next time |

## 2. First run and windows

| ID | Do | Expect |
| --- | --- | --- |
| W1 | First launch with no data | Four onboarding screens, each can be skipped; ends with the cursor in the intention field |
| W2 | Look at the window | Rounded corners, shadow, traffic lights placed right and working, no white flash, drag by the title bar |
| W3 | Resize to the minimum and to full screen; move to another display or Space | No overlap or clipped control; size and position restored after a relaunch |
| W4 | Close with the red button, then click the Dock icon | Hides, the timer goes on; the Dock icon brings it back |
| W5 | ⌘Q, ⌘W, ⌘H, ⌘M; ⌘C/⌘V/⌘A in the intention field | Standard macOS behavior; the application menu is present |
| W6 | Theme: Dark, Light, System; change the macOS appearance during System | Follows at once, readable everywhere |
| W7 | Language: Français, then English | Everything is translated, menu bar menu included; no raw key such as `timer.start` |
| W8 | Open every section of Settings (21) and search "breath" | No empty or broken section; the search finds it |

## 3. Timer

Use 1 or 2 minute sessions.

| ID | Do | Expect |
| --- | --- | --- |
| T1 | Turn the dial with the mouse, the trackpad and ↑/↓ (⇧ = 5 min); type `1h30`, `-10` | Follows smoothly; 90 min; a 10 min break |
| T2 | Intention + category (⌘K), Enter | Breathing intro, then focus; Space skips the intro |
| T3 | Space twice, waiting 10 s in between | Pauses and resumes; paused time is not counted as focus |
| T4 | Let it reach zero | Sound, notification, then overtime counting up |
| T5 | Enter; pick a mood, write notes, validate | The session appears in the calendar with the right duration, mood and notes |
| T6 | Break (B), let it end | Break screen, end sound and notification |
| T7 | Abandon, then ⌘Z within 5 s | The session is back, time intact |
| T8 | Quit while a session runs; reopen after 30 s | Same session, clock correct |
| T9 | `kill -9` while a session runs; reopen | Same, and no lost session |
| T10 | Sleep the Mac for 2 min during a session (the user does it) | Time correct after wake, no burst of sounds or notifications |

## 4. macOS integration

| ID | Do | Expect |
| --- | --- | --- |
| M1 | Menu bar icon: idle, focus, pause, break, in light and dark | A template icon, readable on both; the ring empties; the remaining time as text ticks without moving its neighbors |
| M2 | Every item of its menu | Does what it says; labels follow the state |
| M3 | Global shortcuts from another app: ⌘⌥P F B R O M | Each works. ⌘⌥M is also "Minimize All" and ⌘⌥F "Find" in some apps: record conflicts |
| M4 | Mini player | Above other windows, also over a full-screen app and on every Space; can be dragged; opacity setting works |
| M5 | Launch at login on, then off | `~/Library/LaunchAgents/Momentum.plist` appears, then goes. Record its `ProgramArguments`: the path must be valid. Do not log out |
| M6 | Hide the Dock icon, then show it | Goes and comes back; the window is still reachable from the menu bar |
| M7 | Notifications: allowed, then denied | Momentum's name and icon; when denied, no crash and Settings says so |
| M8 | Do Not Disturb with a Shortcut name that does not exist | A clear error, the session still starts |
| M9 | Sounds and ambient sounds: play, volume, change of output device (AirPods, speakers) | No crackle; the sound follows the new output; the user listens |
| M10 | Hide during focus; mini player on focus | Each does what it says, and the window returns for the reflection |

## 5. Command line and links

| ID | Do | Expect |
| --- | --- | --- |
| C1 | `which momentum`; `momentum help` | Homebrew's link; the help text |
| C2 | App quit: `momentum status --json`, then `momentum start "CLI test" -d 25m -c Testing` | "not running" first; then the app opens **as a normal app** (Dock icon, name, menu bar) and the session starts |
| C3 | `pause`, `status`, `resume`, `toggle`, `break`, `finish`, `abandon`, `mini`, `settings about`, `quit` | Each works, sensible exit codes |
| C4 | `momentum strat`; `momentum start -d abc` | A clear error, exit code 2 |
| C5 | Close the terminal that started the app in C2 | The app keeps running |
| C6 | `open "momentum://start?intent=Link%20test&duration=30"`, app running then quit | The session starts in both cases, with one instance |
| C7 | `open -n -a Momentum` | The running window comes forward; no second instance |

## 6. Calendar, journal, data

| ID | Do | Expect |
| --- | --- | --- |
| D1 | Create, move, resize and delete a session in the calendar | Follows the pointer; times correct; saved after a relaunch |
| D2 | Journal by day, week and month; search; filters | Totals match the calendar |
| D3 | Export CSV and JSON, then import the JSON | Native save and open panels; every row reported as a duplicate |
| D4 | Make a backup, then restore it | Data as at the backup |
| D5 | `sqlite3 -readonly "$D"/*.sqlite3 "pragma integrity_check"` | `ok` |

## 7. Blockers and automations

| ID | Do | Expect |
| --- | --- | --- |
| B1 | App blocker on Calculator, "hide", during a session | Hidden within about 1 s with the "Focused on" overlay; Calculator works again after the session |
| B2 | Same with "quit", on TextEdit with no document | Quits normally |
| B3 | Site blocker screen | A pairing code; `lsof -nP -iTCP -sTCP:LISTEN -a -c momentum` shows only `127.0.0.1` |
| B4 | If the user has Chrome and agrees: build the extension as in the README, load it, pair it, block `example.com` | Blocked during focus, open afterwards. Otherwise NOT RUN |
| B5 | Window tracker with the keyword "TextEdit" | A prompt offers a session when TextEdit is in front |
| B6 | Automations: one script on `session_start` that writes to `~/momentum-test/` | Runs with its `MOMENTUM_*` variables; listed under Recent runs |
| B7 | To-dos › Things, only if Things 3 is installed | macOS asks for Automation access, or a clear message. Do not import |

## 8. Accessibility

| ID | Do | Expect |
| --- | --- | --- |
| A1 | Tab through the timer, calendar, journal and settings | Everything reachable, focus always visible, no trap |
| A2 | VoiceOver, with the user listening: the steps of `docs/a11y/SCREEN_READERS.md` | As written there |
| A3 | Reduce motion on (the user sets it back) | No sliding or scaling animation |

## 9. Performance and stability

Measure with the window visible and idle, with it hidden, and during a session. Take 30 s samples.

```sh
P=$(pgrep -x momentum)
time /Applications/Momentum.app/Contents/MacOS/momentum --smoke-test   # app quit first
top -l 4 -s 10 -pid "$P" -stats pid,cpu,mem,idlew | tail -3
footprint "$P" | head -5
ls -t ~/Library/Logs/DiagnosticReports | grep -i momentum
log show --last 1h --style compact --predicate 'process == "momentum" AND messageType >= 16' | tail -50
```

WebKit runs in `com.apple.WebKit.WebContent`, `.GPU` and `.Networking` processes: include Momentum's own
(compare the list before and after launch). Record memory again after an hour if the session lasts that
long. Any crash report is a critical finding: quote its exception and the crashed thread's first 15 frames.

## 10. Uninstall and restore

1. Turn off launch at login and every setting you changed, then quit the app.
2. `brew uninstall --cask alexroussel/momentum/momentum`: the app and the `momentum` link are gone, the data
   is still there (U1). **Do not use `--zap`** unless there was no data before the test and the user agrees;
   if so, list what is left behind in `~/Library` (U2).
3. Reinstall if the user wants to keep the app, and check that it opens with its data (U3).
4. Restore the backup from step 0 with the app quit, and check it with `diff -r`. If there was no data
   before, ask the user whether to keep what the test created.
5. Tell the user which macOS permissions they gave, so they can remove them.

## The report

Write `~/momentum-test/REPORT.md`, in French, and nothing else outside that folder. Start it early and fill
it in as you go. Use this structure:

```md
# Rapport de test macOS — Momentum <version>
## Environnement
macOS, puce, Homebrew, écrans, langue, apparence, date, durée, moyens de pilotage utilisés
## Résumé
Nombre de PASS / FAIL / BLOCKED / NOT RUN, puis les problèmes par gravité, une ligne chacun
## Problèmes
### P1 — <titre> (critique | majeur | mineur | cosmétique) — tests : T8, …
- Étapes : numérotées, depuis un état connu
- Attendu / Obtenu : texte exact des messages
- Fréquence : 3/3, 1/3… (rejouer au moins 3 fois)
- Preuves : sortie de commande, journal, `shots/<id>.png` avec une description de ce qu'elle montre
- Piste : facultatif, marquée comme hypothèse
## Résultats détaillés
| ID | Résultat | Observé | Source (commande, vu à l'écran, utilisateur) |   — chaque ID, sans exception
## Mesures
Démarrage, CPU et mémoire par état, processus WebKit compris
## Remarques d'usage
Ce qui n'est pas un bug mais surprend sur un Mac
## Remise en état
Ce qui a été restauré, ce qui reste, les autorisations accordées
```

Critical: crash, lost data, cannot install or launch. Major: a feature does not work. Minor: works with a
flaw or a workaround. Describe screenshots in words, since the reader may only get the text.
Finish by giving the user the path of the report and the three most important findings.
