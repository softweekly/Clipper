import { fireEvent, render, screen } from "@testing-library/react";
import {
  HOTKEYS,
  comboFromEvent,
  combosFor,
  findComboConflicts,
  formatCombo,
  isEditableTarget,
  isInteractiveTarget,
  matchesCombo,
  parseCombo,
  validateCombo,
} from "../src/lib/hotkeys";
import { useHotkeyStore } from "../src/store/hotkeyStore";
import { useGlobalHotkeys } from "../src/hooks/useGlobalHotkeys";

function keyEvent(init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
}

describe("comboFromEvent", () => {
  it("normalizes common keys", () => {
    expect(comboFromEvent(keyEvent({ key: " " }))).toBe("Space");
    expect(comboFromEvent(keyEvent({ key: "z", ctrlKey: true }))).toBe("Ctrl+Z");
    expect(comboFromEvent(keyEvent({ key: "Z", ctrlKey: true, shiftKey: true }))).toBe(
      "Ctrl+Shift+Z",
    );
    expect(comboFromEvent(keyEvent({ key: "ArrowLeft" }))).toBe("ArrowLeft");
    expect(comboFromEvent(keyEvent({ key: "Delete" }))).toBe("Delete");
  });

  it("treats Cmd as Ctrl so one binding works on macOS", () => {
    expect(comboFromEvent(keyEvent({ key: "s", metaKey: true }))).toBe("Ctrl+S");
  });

  it("ignores modifier-only presses", () => {
    expect(comboFromEvent(keyEvent({ key: "Control", ctrlKey: true }))).toBeNull();
    expect(comboFromEvent(keyEvent({ key: "Shift", shiftKey: true }))).toBeNull();
  });
});

describe("matchesCombo", () => {
  it("matches modifiers and key exactly", () => {
    expect(matchesCombo(keyEvent({ key: "z", ctrlKey: true }), "Ctrl+Z")).toBe(true);
    expect(matchesCombo(keyEvent({ key: "z" }), "Ctrl+Z")).toBe(false);
    expect(matchesCombo(keyEvent({ key: "z", ctrlKey: true, shiftKey: true }), "Ctrl+Z")).toBe(
      false,
    );
  });

  it("accepts Cmd as Ctrl for stored bindings", () => {
    expect(matchesCombo(keyEvent({ key: "z", metaKey: true }), "Ctrl+Z")).toBe(true);
  });

  it("parses aliases and multi-modifier combos", () => {
    expect(parseCombo("Ctrl").key).toBe("");
    expect(parseCombo("Ctrl+Shift").key).toBe("");
    expect(parseCombo("Ctrl+Shift+Z")).toEqual({
      ctrl: true,
      alt: false,
      shift: true,
      key: "Z",
    });
    expect(matchesCombo(keyEvent({ key: "=", ctrlKey: true }), "Ctrl+=")).toBe(true);
    expect(matchesCombo(keyEvent({ key: "-", ctrlKey: true }), "Ctrl+-")).toBe(true);
  });
});

describe("isEditableTarget", () => {
  it("detects text entry elements", () => {
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const textboxRole = document.createElement("div");
    textboxRole.setAttribute("role", "textbox");

    expect(isEditableTarget(input)).toBe(true);
    expect(isEditableTarget(textarea)).toBe(true);
    expect(isEditableTarget(select)).toBe(true);
    expect(isEditableTarget(editable)).toBe(true);
    expect(isEditableTarget(textboxRole)).toBe(true);
  });

  it("detects elements nested inside a rich-text editor", () => {
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const child = document.createElement("span");
    editable.appendChild(child);

    expect(isEditableTarget(child)).toBe(true);
  });

  it("allows shortcuts on ordinary elements", () => {
    expect(isEditableTarget(document.createElement("div"))).toBe(false);
    expect(isEditableTarget(document.body)).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });
});

describe("isInteractiveTarget", () => {
  it("detects controls that handle Space themselves", () => {
    expect(isInteractiveTarget(document.createElement("button"))).toBe(true);
    const link = document.createElement("a");
    expect(isInteractiveTarget(link)).toBe(true);
    const roleButton = document.createElement("div");
    roleButton.setAttribute("role", "button");
    expect(isInteractiveTarget(roleButton)).toBe(true);
    expect(isInteractiveTarget(document.createElement("div"))).toBe(false);
  });
});

describe("validateCombo / formatCombo", () => {
  it("rejects empty and modifier-only combos", () => {
    expect(validateCombo(null).ok).toBe(false);
    expect(validateCombo("").ok).toBe(false);
    expect(validateCombo("Ctrl").ok).toBe(false);
    expect(validateCombo("Ctrl+Z").ok).toBe(true);
  });

  it("formats combos for display", () => {
    expect(formatCombo("Space")).toBe("Space");
    expect(formatCombo("ArrowLeft")).toBe("←");
    expect(formatCombo("Delete")).toBe("Del");
    expect(formatCombo("Ctrl+S")).toContain("S");
  });
});

describe("combosFor / findComboConflicts", () => {
  it("returns defaults plus aliases, and only the override once rebound", () => {
    expect(combosFor("redo", {}).all).toEqual(["Ctrl+Shift+Z", "Ctrl+Y"]);
    expect(combosFor("redo", { redo: "Ctrl+Alt+R" })).toEqual({
      primary: "Ctrl+Alt+R",
      all: ["Ctrl+Alt+R"],
    });
  });

  it("finds conflicts with primary bindings and aliases", () => {
    expect(findComboConflicts("Ctrl+Z", {})[0]?.id).toBe("undo");
    expect(findComboConflicts("Ctrl+Y", {})[0]?.id).toBe("redo");
    expect(findComboConflicts("Ctrl+Z", {}, "undo")).toEqual([]);
  });

  it("does not report the action being rebound", () => {
    expect(findComboConflicts("Ctrl+B", {}, "split")).toEqual([]);
  });

  it("has unique default bindings", () => {
    const seen = new Map<string, string>();
    for (const hotkey of HOTKEYS) {
      for (const combo of [hotkey.defaultCombo, ...(hotkey.aliases ?? [])]) {
        const existing = seen.get(combo);
        expect({ combo, conflict: existing ?? null }).toEqual({ combo, conflict: null });
        seen.set(combo, hotkey.id);
      }
    }
  });
});

describe("hotkey store", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("binds, persists, and resets a shortcut", async () => {
    localStorage.clear();
    const store = useHotkeyStore.getState();
    store.resetAll();

    const outcome = store.setHotkey("split", "Ctrl+Alt+B");
    expect(outcome.ok).toBe(true);
    expect(useHotkeyStore.getState().comboFor("split")).toBe("Ctrl+Alt+B");
    expect(JSON.parse(localStorage.getItem("clipper-hotkeys") ?? "{}")).toEqual({
      split: "Ctrl+Alt+B",
    });

    useHotkeyStore.getState().resetHotkey("split");
    expect(useHotkeyStore.getState().comboFor("split")).toBe("Ctrl+B");
    expect(JSON.parse(localStorage.getItem("clipper-hotkeys") ?? "{}")).toEqual({});
  });

  it("rejects a conflicting binding and explains why", async () => {
    useHotkeyStore.getState().resetAll();
    const outcome = useHotkeyStore.getState().setHotkey("split", "Ctrl+Z");
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain("Undo");
    // The original binding is untouched.
    expect(useHotkeyStore.getState().comboFor("split")).toBe("Ctrl+B");
  });

  it("rejects unknown actions", async () => {
    const outcome = useHotkeyStore.getState().setHotkey("not-an-action", "Ctrl+K");
    expect(outcome.ok).toBe(false);
  });

  it("loads persisted overrides on a fresh store", async () => {
    localStorage.setItem("clipper-hotkeys", JSON.stringify({ split: "Ctrl+Alt+B" }));
    jest.resetModules();

    const fresh = await import("../src/store/hotkeyStore");
    expect(fresh.useHotkeyStore.getState().overrides).toEqual({ split: "Ctrl+Alt+B" });
    expect(fresh.useHotkeyStore.getState().comboFor("split")).toBe("Ctrl+Alt+B");

    localStorage.clear();
    jest.resetModules();
    const reloaded = await import("../src/store/hotkeyStore");
    await reloaded.useHotkeyStore.getState().resetAll();
  });
});

describe("useGlobalHotkeys", () => {
  function Harness({ onFire }: { onFire: () => void }) {
    useGlobalHotkeys({ playPause: onFire });
    return (
      <div>
        <input data-testid="field" />
        <button data-testid="button">play</button>
        <div data-testid="plain">plain</div>
      </div>
    );
  }

  beforeEach(() => {
    useHotkeyStore.getState().resetAll();
  });

  it("fires for a plain target", () => {
    const onFire = jest.fn();
    render(<Harness onFire={onFire} />);

    fireEvent.keyDown(screen.getByTestId("plain"), { key: " " });
    expect(onFire).toHaveBeenCalledTimes(1);
  });

  it("never fires while typing in a text field", () => {
    const onFire = jest.fn();
    render(<Harness onFire={onFire} />);

    const field = screen.getByTestId("field") as HTMLInputElement;
    field.focus();
    fireEvent.keyDown(field, { key: " " });
    fireEvent.keyDown(field, { key: " " });

    expect(onFire).not.toHaveBeenCalled();
  });

  it("leaves Space on a focused button to the button", () => {
    const onFire = jest.fn();
    render(<Harness onFire={onFire} />);

    const button = screen.getByTestId("button");
    button.focus();
    fireEvent.keyDown(button, { key: " " });

    expect(onFire).not.toHaveBeenCalled();
  });

  it("is suspended while a modal dialog is open", () => {
    const onFire = jest.fn();
    const { container } = render(<Harness onFire={onFire} />);

    const blocker = document.createElement("div");
    blocker.setAttribute("data-hotkeys-disabled", "");
    container.appendChild(blocker);

    fireEvent.keyDown(screen.getByTestId("plain"), { key: " " });
    expect(onFire).not.toHaveBeenCalled();
  });

  it("uses the user's rebound combo", () => {
    useHotkeyStore.getState().setHotkey("playPause", "Ctrl+Alt+P");
    const onFire = jest.fn();
    render(<Harness onFire={onFire} />);

    fireEvent.keyDown(screen.getByTestId("plain"), { key: " " });
    expect(onFire).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByTestId("plain"), { key: "p", ctrlKey: true, altKey: true });
    expect(onFire).toHaveBeenCalledTimes(1);
  });
});
