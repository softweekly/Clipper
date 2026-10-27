import { create } from "zustand";
import { HOTKEYS, combosFor, findComboConflicts, hasHotkey } from "../lib/hotkeys";

const STORAGE_KEY = "clipper-hotkeys";

/** Load user overrides, dropping entries for actions that no longer exist. */
function loadOverrides(): Record<string, string> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};

    const clean: Record<string, string> = {};
    for (const [id, combo] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof combo === "string" && combo.length > 0 && hasHotkey(id)) {
        clean[id] = combo;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function persist(overrides: Record<string, string>): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides));
  } catch {
    // Storage can be full or blocked; shortcuts still work for this session.
  }
}

export interface SetHotkeyResult {
  ok: boolean;
  error?: string;
  conflicts?: string[];
}

interface HotkeyStore {
  overrides: Record<string, string>;
  /** Bind an action to a combo. Rejects conflicting bindings. */
  setHotkey: (id: string, combo: string) => SetHotkeyResult;
  /** Clear one override, restoring the default. */
  resetHotkey: (id: string) => void;
  /** Clear every override. */
  resetAll: () => void;
  /** Primary combo for an action (override or default). */
  comboFor: (id: string) => string;
  /** Primary plus aliases. */
  combosFor: (id: string) => string[];
  /** True when the action has been rebound by the user. */
  isCustomized: (id: string) => boolean;
}

export const useHotkeyStore = create<HotkeyStore>((set, get) => ({
  overrides: loadOverrides(),

  setHotkey: (id, combo) => {
    if (!hasHotkey(id)) {
      return { ok: false, error: `Unknown shortcut '${id}'.` };
    }

    const conflicts = findComboConflicts(combo, get().overrides, id);
    if (conflicts.length > 0) {
      return {
        ok: false,
        error: `${combo} is already used by ${conflicts.map((c) => c.label).join(", ")}.`,
        conflicts: conflicts.map((c) => c.id),
      };
    }

    const overrides = { ...get().overrides, [id]: combo };
    persist(overrides);
    set({ overrides });
    return { ok: true };
  },

  resetHotkey: (id) => {
    const overrides = { ...get().overrides };
    delete overrides[id];
    persist(overrides);
    set({ overrides });
  },

  resetAll: () => {
    persist({});
    set({ overrides: {} });
  },

  comboFor: (id) => combosFor(id, get().overrides).primary,

  combosFor: (id) => combosFor(id, get().overrides).all,

  isCustomized: (id) => id in get().overrides,
}));

/** Every action with its currently bound combos (used by the dialog). */
export function hotkeyBindings(): { id: string; primary: string; all: string[] }[] {
  const { overrides } = useHotkeyStore.getState();
  return HOTKEYS.map((hotkey) => {
    const { primary, all } = combosFor(hotkey.id, overrides);
    return { id: hotkey.id, primary, all };
  });
}
