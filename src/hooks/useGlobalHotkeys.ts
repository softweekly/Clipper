import { useEffect, useRef } from "react";
import { combosFor } from "../lib/hotkeys";
import { isEditableTarget, isInteractiveTarget, matchesCombo, parseCombo } from "../lib/hotkeys";
import { useHotkeyStore } from "../store/hotkeyStore";

export type HotkeyHandlers = Record<string, ((event: KeyboardEvent) => void) | undefined>;

export interface UseGlobalHotkeysOptions {
  /** Set false to suspend every app shortcut (e.g. while capturing a new binding). */
  enabled?: boolean;
}

/**
 * Bind the app's global shortcuts.
 *
 * Two guards keep typing safe, which is the whole point of this hook:
 * 1. Events originating in an input, textarea, select, or contenteditable are
 *    ignored entirely, so the browser keeps its native editing behaviour.
 * 2. Space/Enter on a focused button or link is left to the element itself, so a
 *    focused control is not activated twice.
 *
 * Open modal dialogs can suspend shortcuts by rendering a
 * `[data-hotkeys-disabled]` element.
 */
export function useGlobalHotkeys(
  handlers: HotkeyHandlers,
  options: UseGlobalHotkeysOptions = {},
): void {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  const overrides = useHotkeyStore((state) => state.overrides);
  const enabled = options.enabled !== false;

  useEffect(() => {
    if (!enabled) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;

      // Typing in a field must never trigger an app shortcut.
      if (isEditableTarget(event.target)) return;

      // Let dialogs own the keyboard while they are open.
      if (document.querySelector("[data-hotkeys-disabled]")) return;

      const activeHandlers = handlersRef.current;

      for (const [id, handler] of Object.entries(activeHandlers)) {
        if (!handler) continue;

        const { all } = combosFor(id, overrides);
        const matched = all.some((combo) => matchesCombo(event, combo));
        if (!matched) continue;

        const parsed = parseCombo(all.find((combo) => matchesCombo(event, combo)) ?? "");

        // Space/Enter on a focused button should click that button, not toggle playback.
        if (!parsed.ctrl && !parsed.alt && !parsed.shift && isInteractiveTarget(event.target)) {
          return;
        }

        event.preventDefault();
        handler(event);
        return;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled, overrides]);
}
