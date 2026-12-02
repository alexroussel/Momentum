/**
 * Global shortcut accelerators in `tauri-plugin-global-shortcut` syntax
 * (`CommandOrControl+Alt+P`), recorded from keyboard events and formatted for display.
 */

const MODIFIER_CODES = new Set([
  "ControlLeft",
  "ControlRight",
  "ShiftLeft",
  "ShiftRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
  "OSLeft",
  "OSRight",
]);

/** Keys that work alone as a global shortcut (anything else needs a modifier). */
const STANDALONE = /^F([1-9]|1[0-9]|2[0-4])$/;

/** Physical key name: `KeyP` → `P`, `Digit4` → `4`, others as-is (`F5`, `Space`, `ArrowUp`). */
function keyName(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return code;
  if (STANDALONE.test(code)) return code;
  const allowed = [
    "Space",
    "Enter",
    "Tab",
    "Backspace",
    "Delete",
    "Insert",
    "Home",
    "End",
    "PageUp",
    "PageDown",
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    "Minus",
    "Equal",
    "BracketLeft",
    "BracketRight",
    "Backslash",
    "Semicolon",
    "Quote",
    "Backquote",
    "Comma",
    "Period",
    "Slash",
  ];
  return allowed.includes(code) ? code : null;
}

export type RecordResult =
  | { kind: "pending" } // only modifiers so far
  | { kind: "invalid" } // a key that cannot be a global shortcut on its own
  | { kind: "done"; accelerator: string };

/**
 * Turns a keydown into an accelerator. Uses `code` (the physical key) so shortcuts stay the
 * same across layouts (AZERTY, Dvorak), like the OS registration does.
 */
export function acceleratorFromEvent(
  e: Pick<KeyboardEvent, "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
  isMac: boolean,
): RecordResult {
  if (MODIFIER_CODES.has(e.code)) return { kind: "pending" };
  const key = keyName(e.code);
  if (!key) return { kind: "invalid" };
  const mods: string[] = [];
  // The primary modifier is ⌘ on macOS and Ctrl elsewhere; the other one stays explicit.
  if (isMac ? e.metaKey : e.ctrlKey) mods.push("CommandOrControl");
  if (isMac && e.ctrlKey) mods.push("Control");
  if (!isMac && e.metaKey) mods.push("Super");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  if (mods.length === 0 && !STANDALONE.test(key)) return { kind: "invalid" };
  // Shift alone with a printable key would steal ordinary typing.
  if (mods.length === 1 && mods[0] === "Shift" && !STANDALONE.test(key)) {
    return { kind: "invalid" };
  }
  return { kind: "done", accelerator: [...mods, key].join("+") };
}

const MAC_SYMBOLS: Record<string, string> = {
  CommandOrControl: "⌘",
  Control: "⌃",
  Alt: "⌥",
  Shift: "⇧",
  Super: "⌘",
};

const KEY_LABELS: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  Comma: ",",
  Period: ".",
  Slash: "/",
};

/** `CommandOrControl+Alt+P` → `⌘⌥P` on macOS, `Ctrl+Alt+P` elsewhere. */
export function formatAccelerator(accelerator: string, isMac: boolean): string {
  const parts = accelerator.split("+").map((p) => {
    if (isMac && MAC_SYMBOLS[p]) return MAC_SYMBOLS[p];
    if (p === "CommandOrControl" || p === "Control") return "Ctrl";
    if (p === "Super") return "Super";
    return KEY_LABELS[p] ?? p;
  });
  return parts.join(isMac ? "" : "+");
}
