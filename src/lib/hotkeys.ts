/**
 * Keyboard shortcut definitions, parsing, matching, and formatting.
 *
 * A "combo" is a canonical string such as `Ctrl+Shift+Z`, `Space`, `Delete`, or
 * `ArrowLeft`. Modifiers are always emitted in the order Ctrl, Alt, Shift, and
 * letter keys are upper-cased so bindings compare reliably.
 *
 * Matching deliberately treats Cmd (metaKey) as Ctrl so the same defaults work
 * on macOS without a second set of bindings.
 */

export type HotkeyCategory = "Playback" | "Editing" | "Timeline" | "Project" | "Panels";

export interface HotkeyDefinition {
  id: string;
  label: string;
  description: string;
  category: HotkeyCategory;
  /** Primary combo, shown first. */
  defaultCombo: string;
  /** Extra combos that also trigger the action but are not editable. */
  aliases?: string[];
}

export const HOTKEYS: HotkeyDefinition[] = [
  {
    id: "playPause",
    label: "Play / pause",
    description: "Toggle timeline playback.",
    category: "Playback",
    defaultCombo: "Space",
  },
  {
    id: "stepBack",
    label: "Step back one frame",
    description: "Move the playhead back by a single frame.",
    category: "Playback",
    defaultCombo: "ArrowLeft",
  },
  {
    id: "stepForward",
    label: "Step forward one frame",
    description: "Move the playhead forward by a single frame.",
    category: "Playback",
    defaultCombo: "ArrowRight",
  },
  {
    id: "toggleLoop",
    label: "Toggle loop",
    description: "Loop playback between the start and end of the timeline.",
    category: "Playback",
    defaultCombo: "Ctrl+L",
  },
  {
    id: "split",
    label: "Split clip at playhead",
    description: "Split the clip under the playhead into two clips.",
    category: "Editing",
    defaultCombo: "Ctrl+B",
  },
  {
    id: "delete",
    label: "Delete clip",
    description: "Remove the selected clip(s), or the clip under the playhead.",
    category: "Editing",
    defaultCombo: "Delete",
    aliases: ["Backspace"],
  },
  {
    id: "undo",
    label: "Undo",
    description: "Step back through the edit history.",
    category: "Editing",
    defaultCombo: "Ctrl+Z",
  },
  {
    id: "redo",
    label: "Redo",
    description: "Step forward through the edit history.",
    category: "Editing",
    defaultCombo: "Ctrl+Shift+Z",
    aliases: ["Ctrl+Y"],
  },
  {
    id: "zoomIn",
    label: "Zoom timeline in",
    description: "Increase the timeline zoom level.",
    category: "Timeline",
    defaultCombo: "Ctrl+=",
  },
  {
    id: "zoomOut",
    label: "Zoom timeline out",
    description: "Decrease the timeline zoom level.",
    category: "Timeline",
    defaultCombo: "Ctrl+-",
  },
  {
    id: "toggleSnap",
    label: "Toggle snapping",
    description: "Turn magnetic snapping on or off.",
    category: "Timeline",
    defaultCombo: "Ctrl+G",
  },
  {
    id: "save",
    label: "Save project",
    description: "Save the current project to a .clipper file.",
    category: "Project",
    defaultCombo: "Ctrl+S",
  },
  {
    id: "export",
    label: "Export timeline",
    description: "Open the export dialog for the current timeline.",
    category: "Project",
    defaultCombo: "Ctrl+E",
  },
  {
    id: "toggleMixer",
    label: "Toggle audio mixer",
    description: "Show or hide the audio mixer panel.",
    category: "Panels",
    defaultCombo: "Ctrl+M",
  },
  {
    id: "toggleAi",
    label: "Toggle AI Director",
    description: "Show or hide the AI Director chat panel.",
    category: "Panels",
    defaultCombo: "Ctrl+I",
  },
  {
    id: "toggleViewer",
    label: "Toggle single / dual viewer",
    description: "Switch between single and dual preview modes.",
    category: "Panels",
    defaultCombo: "Ctrl+D",
  },
  {
    id: "showHotkeys",
    label: "Show keyboard shortcuts",
    description: "Open (or close) this shortcuts dialog.",
    category: "Panels",
    defaultCombo: "Ctrl+/",
  },
];

export const HOTKEY_CATEGORIES: HotkeyCategory[] = [
  "Playback",
  "Editing",
  "Timeline",
  "Project",
  "Panels",
];

/** True when `id` is a known shortcut action. */
export function hasHotkey(id: string): boolean {
  return HOTKEYS.some((hotkey) => hotkey.id === id);
}

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta", "CapsLock", "OS"]);

/** Keys whose name should be preserved rather than upper-cased. */
const NAMED_KEYS = new Set([
  "Space",
  "Enter",
  "Escape",
  "Tab",
  "Backspace",
  "Delete",
  "Insert",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
]);

function normalizeKey(key: string): string {
  if (key === " ") return "Space";
  if (key === "Esc") return "Escape";
  if (key === "Del") return "Delete";
  if (NAMED_KEYS.has(key)) return key;
  // `+` arrives as "=" with shift on most layouts; keep a stable token.
  if (key === "+" || key === "=") return "=";
  if (key === "-" || key === "_") return "-";
  if (key.length === 1) return key.toUpperCase();
  return key;
}

/**
 * Canonical combo for a keyboard event, or `null` when the event only contains
 * modifiers (which should not be bound).
 */
export function comboFromEvent(event: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null;

  const parts: string[] = [];
  // Treat Cmd as Ctrl so one binding works on every platform.
  if (event.ctrlKey || event.metaKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  parts.push(normalizeKey(event.key));

  return parts.join("+");
}

const MODIFIER_TOKENS = new Set(["ctrl", "cmd", "meta", "control", "alt", "option", "shift"]);

/** Parse a combo string into modifiers plus the base key. */
export function parseCombo(combo: string): { ctrl: boolean; alt: boolean; shift: boolean; key: string } {
  const parts = combo.split("+").map((part) => part.trim()).filter(Boolean);
  const last = parts.at(-1) ?? "";
  // A combo made only of modifiers ("Ctrl", "Ctrl+Shift") has no base key.
  const key = MODIFIER_TOKENS.has(last.toLowerCase()) ? "" : normalizeKey(last);

  return {
    ctrl: parts.some((part) => ["Ctrl", "Cmd", "Meta", "Control"].includes(part)),
    alt: parts.some((part) => ["Alt", "Option"].includes(part)),
    shift: parts.includes("Shift"),
    key,
  };
}

/** True when a keyboard event triggers the given combo. */
export function matchesCombo(event: KeyboardEvent, combo: string): boolean {
  const parsed = parseCombo(combo);
  const ctrl = event.ctrlKey || event.metaKey;
  if (ctrl !== parsed.ctrl) return false;
  if (event.altKey !== parsed.alt) return false;
  if (event.shiftKey !== parsed.shift) return false;
  return normalizeKey(event.key) === parsed.key;
}

/** True when the element accepts text, so app shortcuts must stay out of the way. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const element = target as HTMLElement;
  if (typeof element.tagName !== "string") return false;

  const tag = element.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if (element.isContentEditable) return true;
  if (element.getAttribute?.("role") === "textbox") return true;

  // Anything inside a rich-text editor counts as editable too.
  return Boolean(element.closest?.('[contenteditable="true"], [role="textbox"]'));
}

/** True when the element is a control that handles Space/Enter itself. */
export function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const element = target as HTMLElement;
  if (typeof element.tagName !== "string") return false;

  const tag = element.tagName.toLowerCase();
  if (tag === "button" || tag === "a" || tag === "summary") return true;

  const role = element.getAttribute?.("role");
  return role === "button" || role === "switch" || role === "checkbox" || role === "menuitem";
}

/** True when app shortcuts should be suspended (open modal dialogs). */
export function hasHotkeyScopeBlocker(): boolean {
  return document.querySelector("[data-hotkeys-disabled]") !== null;
}

/** Human-readable label for a combo, e.g. `Ctrl + Shift + Z`. */
export function formatCombo(combo: string): string {
  const parsed = parseCombo(combo);
  const parts: string[] = [];
  if (parsed.ctrl) parts.push(isMac() ? "⌘" : "Ctrl");
  if (parsed.alt) parts.push(isMac() ? "⌥" : "Alt");
  if (parsed.shift) parts.push(isMac() ? "⇧" : "Shift");
  parts.push(displayKey(parsed.key));
  return parts.join(isMac() ? "" : " + ");
}

function displayKey(key: string): string {
  switch (key) {
    case "ArrowLeft":
      return "←";
    case "ArrowRight":
      return "→";
    case "ArrowUp":
      return "↑";
    case "ArrowDown":
      return "↓";
    case "Delete":
      return "Del";
    default:
      return key;
  }
}

function isMac(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad/.test(navigator.userAgent ?? "");
}

export type ComboValidation = { ok: true } | { ok: false; error: string };

/**
 * Reject combos that would be unusable or would fight the browser.
 *
 * Bare printable keys are allowed (many editors use them), but modifier-only
 * and OS-reserved combinations are refused.
 */
export function validateCombo(combo: string | null): ComboValidation {
  if (!combo) {
    return { ok: false, error: "Press a key combination (modifiers alone are not enough)." };
  }
  const parsed = parseCombo(combo);
  if (!parsed.key) {
    return { ok: false, error: "Press a key combination (modifiers alone are not enough)." };
  }
  return { ok: true };
}

/**
 * Resolve the combo for an action, falling back to the default.
 *
 * Aliases from the definition are kept unless the user has rebound the action.
 */
export function combosFor(
  id: string,
  overrides: Record<string, string>,
): { primary: string; all: string[] } {
  const definition = HOTKEYS.find((hotkey) => hotkey.id === id);
  if (!definition) return { primary: "", all: [] };
  const primary = overrides[id] ?? definition.defaultCombo;
  const aliases = overrides[id] ? [] : (definition.aliases ?? []);
  return { primary, all: [primary, ...aliases] };
}

/** Actions currently bound to `combo`, ignoring `exceptId`. */
export function findComboConflicts(
  combo: string,
  overrides: Record<string, string>,
  exceptId?: string,
): HotkeyDefinition[] {
  return HOTKEYS.filter((hotkey) => {
    if (hotkey.id === exceptId) return false;
    const { all } = combosFor(hotkey.id, overrides);
    return all.some((candidate) => candidate === combo);
  });
}
