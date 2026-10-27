import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  HOTKEYS,
  HOTKEY_CATEGORIES,
  comboFromEvent,
  findComboConflicts,
  formatCombo,
  validateCombo,
  type HotkeyDefinition,
} from "../lib/hotkeys";
import { useHotkeyStore } from "../store/hotkeyStore";
import { Keyboard, RotateCcw, Search, X } from "lucide-react";

interface HotkeysDialogProps {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * Shortcut reference and rebinding UI.
 *
 * Click "Edit" (or the combo) on a row, then press the new combination. Esc
 * cancels, conflicts are rejected with an explanation, and every binding is
 * persisted by the hotkey store.
 */
export const HotkeysDialog: React.FC<HotkeysDialogProps> = ({ isOpen, onClose }) => {
  const { overrides, setHotkey, resetHotkey, resetAll, isCustomized } = useHotkeyStore();
  const [search, setSearch] = useState("");
  const [capturing, setCapturing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  // Clear transient state whenever the dialog opens or closes.
  useEffect(() => {
    if (!isOpen) {
      setCapturing(null);
      setError(null);
      setSearch("");
    }
  }, [isOpen]);

  // Close on a click outside the panel.
  useEffect(() => {
    if (!isOpen) return;
    const handleClick = (event: MouseEvent) => {
      if (dialogRef.current && !dialogRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [isOpen, onClose]);

  // Escape (or the shortcut that opens this dialog) closes it. While a row is
  // capturing, that row's handler takes precedence.
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (capturing) return;
      const isToggleCombo = (event.ctrlKey || event.metaKey) && event.key === "/";
      if (event.key !== "Escape" && !isToggleCombo) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, capturing, onClose]);

  // Capture the next key combination while a row is in edit mode.
  useEffect(() => {
    if (!capturing) return;

    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();

      if (event.key === "Escape") {
        setCapturing(null);
        setError(null);
        return;
      }

      const combo = comboFromEvent(event);
      const validation = validateCombo(combo);
      if (!validation.ok) {
        // Modifier-only presses just wait for the real key.
        setError(validation.error);
        return;
      }

      const conflicts = findComboConflicts(combo as string, overrides, capturing);
      if (conflicts.length > 0) {
        setError(
          `${formatCombo(combo as string)} is already used by ${conflicts
            .map((conflict) => conflict.label)
            .join(", ")}.`,
        );
        return;
      }

      const outcome = setHotkey(capturing, combo as string);
      if (!outcome.ok) {
        setError(outcome.error ?? "Could not bind that combination.");
        return;
      }
      setCapturing(null);
      setError(null);
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [capturing, overrides, setHotkey]);

  const grouped = useMemo(() => {
    const term = search.trim().toLowerCase();
    return HOTKEY_CATEGORIES.map((category) => ({
      category,
      items: HOTKEYS.filter((hotkey) => {
        if (hotkey.category !== category) return false;
        if (!term) return true;
        return (
          hotkey.label.toLowerCase().includes(term) ||
          hotkey.description.toLowerCase().includes(term) ||
          formatCombo(hotkey.id in overrides ? overrides[hotkey.id] : hotkey.defaultCombo)
            .toLowerCase()
            .includes(term)
        );
      }),
    })).filter((group) => group.items.length > 0);
  }, [search, overrides]);

  if (!isOpen) return null;

  const renderRow = (hotkey: HotkeyDefinition) => {
    const capturingThis = capturing === hotkey.id;
    const combo = overrides[hotkey.id] ?? hotkey.defaultCombo;
    const aliases = hotkey.id in overrides ? [] : (hotkey.aliases ?? []);

    return (
      <div
        key={hotkey.id}
        data-testid={`hotkey-row-${hotkey.id}`}
        className="flex items-center justify-between gap-3 px-2 py-1.5 rounded hover:bg-[#1c1c1c]"
      >
        <div className="min-w-0">
          <div className="text-[11px] text-[#ddd] flex items-center gap-1.5">
            {hotkey.label}
            {isCustomized(hotkey.id) && (
              <span className="text-[8px] uppercase tracking-wide text-amber-400 bg-amber-950/60 border border-amber-900 rounded px-1">
                custom
              </span>
            )}
          </div>
          <div className="text-[9px] text-[#666] truncate">{hotkey.description}</div>
        </div>

        <div className="flex items-center gap-1 flex-shrink-0">
          {aliases.map((alias) => (
            <span
              key={alias}
              title="Also accepted"
              className="text-[9px] font-mono text-[#666] border border-[#2a2a2a] rounded px-1.5 py-0.5"
            >
              {formatCombo(alias)}
            </span>
          ))}

          <button
            type="button"
            data-testid={`hotkey-edit-${hotkey.id}`}
            onClick={() => {
              setCapturing(capturingThis ? null : hotkey.id);
              setError(null);
            }}
            className={`text-[10px] font-mono px-2 py-1 rounded border transition min-w-[92px] ${
              capturingThis
                ? "bg-[#1a3a5a] border-blue-500 text-blue-200 animate-pulse"
                : "bg-[#111] border-[#333] text-[#ccc] hover:border-[#555] hover:text-white"
            }`}
          >
            {capturingThis ? "Press keys…" : formatCombo(combo)}
          </button>

          <button
            type="button"
            data-testid={`hotkey-reset-${hotkey.id}`}
            onClick={() => resetHotkey(hotkey.id)}
            disabled={!isCustomized(hotkey.id)}
            title="Reset to default"
            className="p-1 rounded text-[#666] hover:text-white disabled:opacity-25 disabled:hover:text-[#666]"
          >
            <RotateCcw size={11} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
    >
      <div
        ref={dialogRef}
        data-testid="hotkeys-dialog"
        data-hotkeys-disabled
        className="w-[620px] max-h-[80vh] bg-[#121212] border border-[#2a2a2a] rounded-lg shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#222]">
          <div className="flex items-center gap-2">
            <Keyboard size={15} className="text-blue-400" />
            <h2 className="text-sm font-bold text-white">Keyboard Shortcuts</h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="hotkeys-reset-all"
              onClick={() => {
                resetAll();
                setError(null);
              }}
              className="text-[10px] text-[#888] hover:text-white px-2 py-1 rounded hover:bg-[#222] transition"
            >
              Reset all
            </button>
            <button
              type="button"
              data-testid="hotkeys-close"
              onClick={onClose}
              className="p-1 rounded text-[#888] hover:text-white hover:bg-[#222] transition"
              aria-label="Close"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="px-4 py-2 border-b border-[#1a1a1a]">
          <div className="relative">
            <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-[#666]" />
            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search shortcuts"
              className="w-full bg-[#0a0a0a] border border-[#2a2a2a] rounded pl-7 pr-2 py-1.5 text-[11px] text-white placeholder:text-[#555] focus:outline-none focus:border-[#3a7a9a]"
            />
          </div>
          <p className="text-[9px] text-[#666] mt-1.5">
            Shortcuts are ignored while typing in a text field. Click a binding, then press the new
            combination. Esc cancels.
          </p>
        </div>

        <div className="flex-1 overflow-y-auto px-2 py-2 space-y-3">
          {grouped.map((group) => (
            <section key={group.category}>
              <h3 className="text-[9px] font-semibold uppercase tracking-wide text-[#777] px-2 mb-1">
                {group.category}
              </h3>
              <div className="space-y-0.5">{group.items.map(renderRow)}</div>
            </section>
          ))}
          {grouped.length === 0 && (
            <p className="text-[11px] text-[#555] text-center py-6">
              No shortcuts match “{search}”.
            </p>
          )}
        </div>

        <div className="px-4 py-2 border-t border-[#222] min-h-[34px]">
          {error ? (
            <p data-testid="hotkey-error" role="alert" className="text-[10px] text-red-400">
              {error}
            </p>
          ) : (
            <p className="text-[10px] text-[#666]">
              {capturing
                ? "Listening for a key combination…"
                : "Tip: press Ctrl+/ anywhere to reopen this list."}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
