import type { Trigger } from "./types";

type Modifiers = Pick<Trigger, "ctrl" | "alt" | "shift" | "meta">;

export const NO_MODIFIERS: Modifiers = { ctrl: false, alt: false, shift: false, meta: false };

export function modifiersOf(e: KeyboardEvent): Modifiers {
  return { ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey };
}

export function isModifierKey(e: KeyboardEvent): boolean {
  return ["Control", "Alt", "Shift", "Meta", "CapsLock", "Fn"].includes(e.key);
}

/** Why a key combination can't be a global shortcut, or null if it can. The
    backend enforces the same rule; this just says so while still recording. */
export function keyProblem(mods: Modifiers, code: string): string | null {
  if (mods.ctrl || mods.alt || mods.meta || /^F\d+$/.test(code)) return null;
  return "Add Ctrl, Option or Cmd, or it would fire while you type.";
}

const KEY_NAMES: Record<string, string> = {
  ArrowLeft: "Left arrow",
  ArrowRight: "Right arrow",
  ArrowUp: "Up arrow",
  ArrowDown: "Down arrow",
  Enter: "Return",
  Backspace: "Delete",
  Delete: "Forward delete",
  Escape: "Esc",
  PageUp: "Page up",
  PageDown: "Page down",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
};

/** `code` is a physical key ("KeyA", "Digit1"); show what's printed on it. */
function keyName(code: string): string {
  return (
    KEY_NAMES[code] ??
    code
      .replace(/^(Key|Digit)(?=.$)/, "")
      .replace(/^Numpad(.+)$/, "Num $1")
  );
}

const BUTTON_NAMES = ["Left click", "Right click", "Middle click"];

export function modifierNames(mods: Modifiers): string[] {
  return [
    mods.ctrl && "Ctrl",
    mods.alt && "Option",
    mods.shift && "Shift",
    mods.meta && "Cmd",
  ].filter((n): n is string => !!n);
}

/** One label per keycap, e.g. ["Ctrl", "Shift", "Left arrow"]. */
export function triggerNames(trigger: Trigger): string[] {
  const last =
    trigger.kind === "key"
      ? keyName(trigger.code)
      : (BUTTON_NAMES[trigger.button] ?? `Mouse button ${trigger.button + 1}`);
  return [...modifierNames(trigger), last];
}
