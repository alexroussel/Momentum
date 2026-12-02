import { describe, expect, it } from "vitest";
import { acceleratorFromEvent, formatAccelerator } from "./accelerator";

const key = (
  code: string,
  mods: Partial<Record<"ctrl" | "meta" | "alt" | "shift", boolean>> = {},
) => ({
  code,
  ctrlKey: !!mods.ctrl,
  metaKey: !!mods.meta,
  altKey: !!mods.alt,
  shiftKey: !!mods.shift,
});

describe("acceleratorFromEvent", () => {
  it("maps the primary modifier per platform and uses physical keys", () => {
    expect(acceleratorFromEvent(key("KeyP", { ctrl: true, alt: true }), false)).toEqual({
      kind: "done",
      accelerator: "CommandOrControl+Alt+P",
    });
    expect(acceleratorFromEvent(key("KeyP", { meta: true, shift: true }), true)).toEqual({
      kind: "done",
      accelerator: "CommandOrControl+Shift+P",
    });
    expect(acceleratorFromEvent(key("Digit4", { ctrl: true }), true)).toEqual({
      kind: "done",
      accelerator: "Control+4",
    });
    expect(acceleratorFromEvent(key("KeyM", { meta: true }), false)).toEqual({
      kind: "done",
      accelerator: "Super+M",
    });
  });

  it("waits on modifiers and rejects keys that would steal typing", () => {
    expect(acceleratorFromEvent(key("AltLeft", { alt: true }), false).kind).toBe("pending");
    expect(acceleratorFromEvent(key("KeyA"), false).kind).toBe("invalid");
    expect(acceleratorFromEvent(key("KeyA", { shift: true }), false).kind).toBe("invalid");
    expect(acceleratorFromEvent(key("IntlRo", { ctrl: true }), false).kind).toBe("invalid");
    expect(acceleratorFromEvent(key("F8"), false)).toEqual({ kind: "done", accelerator: "F8" });
  });
});

describe("formatAccelerator", () => {
  it("uses symbols on macOS and names elsewhere", () => {
    expect(formatAccelerator("CommandOrControl+Alt+P", true)).toBe("⌘⌥P");
    expect(formatAccelerator("CommandOrControl+Shift+ArrowUp", false)).toBe("Ctrl+Shift+↑");
  });
});
