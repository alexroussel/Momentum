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
