#!/usr/bin/env bash
# Captures the real app (a debug build, see src-tauri/src/showcase.rs) on the current OS for the
# README's per-OS captures (ADR-059): loads the demo history, starts a session with the real CLI,
# records the CLI's output and captures the main window.
#
#   scripts/screenshots/native/run.sh <windows|macos|linux> <out-dir>
#
# Expects `pnpm tauri build --debug --no-bundle` to have run. On Linux, run it under Xvfb
# (xvfb-run) with ImageMagick installed. Writes <out-dir>/window.png and <out-dir>/cli.txt.
set -euo pipefail

os="$1"
out="$(mkdir -p "$2" && cd "$2" && pwd)"
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
exe="$root/target/debug/momentum"
native_path() { if [ "$os" = windows ]; then cygpath -w "$1"; else echo "$1"; fi; }
if [ "$os" = windows ]; then exe="$exe.exe"; fi

# Runners live in UTC: move the clock to mid-afternoon so "today" has sessions to show.
offset=$((15 - 10#$(date -u +%H)))
if [ $offset -gt 14 ]; then offset=$((offset - 24)); fi
if [ $offset -lt -12 ]; then offset=$((offset + 24)); fi
case "$os" in
  windows)
    zones=("Dateline Standard Time" "UTC-11" "Hawaiian Standard Time" "UTC-09" "UTC-08"
      "US Mountain Standard Time" "Central America Standard Time" "SA Pacific Standard Time"
      "SA Western Standard Time" "SA Eastern Standard Time" "UTC-02" "Cape Verde Standard Time"
      "UTC" "W. Central Africa Standard Time" "South Africa Standard Time" "Arab Standard Time"
      "Arabian Standard Time" "West Asia Standard Time" "Bangladesh Standard Time"
      "SE Asia Standard Time" "Singapore Standard Time" "Tokyo Standard Time"
      "West Pacific Standard Time" "Central Pacific Standard Time" "UTC+12" "UTC+13"
      "Line Islands Standard Time")
    tzutil //s "${zones[$((offset + 12))]}"
    ;;
  *)
    # Etc/GMT signs are inverted: Etc/GMT-3 is UTC+3.
    if [ $offset -ge 0 ]; then zone="Etc/GMT-$offset"; else zone="Etc/GMT+$((-offset))"; fi
    if [ "$os" = macos ]; then sudo ln -sf "/usr/share/zoneinfo/$zone" /etc/localtime; fi
    export TZ="$zone"
    ;;
esac
echo "UTC$( [ $offset -ge 0 ] && echo + )$offset, local time $(date +%H:%M)"

node "$root/scripts/screenshots/demo-data.mjs" "$out/demo.json"
MOMENTUM_SHOWCASE_IMPORT="$(native_path "$out/demo.json")"
MOMENTUM_SHOWCASE_GEOMETRY="$(native_path "$out/geometry.json")"
export MOMENTUM_SHOWCASE_IMPORT MOMENTUM_SHOWCASE_GEOMETRY

"$exe" >"$out/app.log" 2>&1 &
app_pid=$!
for _ in $(seq 90); do
  [ -s "$out/geometry.json" ] && break
  sleep 1
done
if [ ! -s "$out/geometry.json" ]; then
  echo "The app did not report its window." >&2
  cat "$out/app.log" >&2
  exit 1
fi
cat "$out/geometry.json"
echo

# A short, real terminal session (the transcript becomes docs/assets/terminal.png).
: >"$out/cli.txt"
cli() {
  local shown="$1"
  shift
  printf '$ momentum %s\n' "$shown" >>"$out/cli.txt"
  "$exe" "$@" >>"$out/cli.txt" 2>&1 || true
}
cli 'start "Write the launch post" -d 45m -c Writing' \
  start "Write the launch post" -d 45m -c Writing
"$exe" resume >/dev/null 2>&1 || true # skip the breathing intro
sleep 6
cli 'status' status
"$exe" open >/dev/null 2>&1 || true
sleep 3

case "$os" in
  windows)
    powershell -NoProfile -ExecutionPolicy Bypass -File "$(native_path "$here/capture-window.ps1")" \
      -Out "$(native_path "$out/window.png")"
    ;;
  macos)
    id="$(swift "$here/window-id.swift" momentum)"
    echo "window id $id"
    screencapture -x -o -l"$id" "$out/window.png"
    ;;
  linux)
    read -r x y w h < <(python3 -c 'import json,sys; g=json.load(open(sys.argv[1])); print(g["x"], g["y"], g["width"], g["height"])' "$out/geometry.json")
    import -window root "$out/screen.png"
    convert "$out/screen.png" -crop "${w}x${h}+${x}+${y}" +repage "$out/window.png"
    rm "$out/screen.png"
    ;;
esac

cli 'pause' pause
cli 'status' status
cli 'resume' resume
"$exe" quit >/dev/null 2>&1 || true
sleep 2
kill "$app_pid" 2>/dev/null || true
rm -f "$out/demo.json"
echo "--- cli.txt"
cat "$out/cli.txt"
