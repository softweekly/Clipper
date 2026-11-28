import type React from "react";
import { useEffect, useState } from "react";
import { Sparkles, X } from "lucide-react";
import type { MotionGraphicTemplate, MotionGraphicVariable } from "../services/api";

/** Seed the form with each variable's declared default. */
export function initialValues(template: MotionGraphicTemplate): Record<string, string> {
  const values: Record<string, string> = {};
  for (const variable of template.variables) {
    values[variable.name] = variable.defaultValue;
  }
  return values;
}

/**
 * The control a variable should render as.
 *
 * `background` is a 0/1 flag on imported Resolve templates, so it is presented
 * as the accent-bar toggle rather than a bare number field.
 */
export function controlKind(variable: MotionGraphicVariable): "text" | "color" | "toggle" | "number" {
  if (variable.kind === "color") return "color";
  if (variable.name === "background") return "toggle";
  if (variable.kind === "number") return "number";
  return "text";
}

interface VariableFieldProps {
  variable: MotionGraphicVariable;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}

/** One labelled control for a single template variable. */
const VariableField: React.FC<VariableFieldProps> = ({ variable, value, disabled, onChange }) => {
  const kind = controlKind(variable);
  const testId = `mg-var-${variable.name}`;

  if (kind === "toggle") {
    return (
      <label className="block space-y-1">
        <span className="flex items-center gap-2 text-[11px] text-[#aaa]">
          <input
            type="checkbox"
            data-testid={testId}
            checked={value !== "0" && value.toLowerCase() !== "false"}
            disabled={disabled}
            onChange={(event) => onChange(event.target.checked ? "1" : "0")}
            className="accent-purple-500"
          />
          {variable.label}
        </span>
      </label>
    );
  }

  if (kind === "color") {
    return (
      <label className="block space-y-1">
        <span className="text-[11px] font-medium text-[#aaa]">{variable.label}</span>
        <span className="flex items-center gap-2">
          <input
            type="color"
            data-testid={testId}
            value={value}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
            className="h-7 w-10 rounded border border-[#2a2a2a] bg-[#1a1a1a]"
          />
          <span className="font-mono text-[10px] text-[#888]">{value}</span>
        </span>
      </label>
    );
  }

  return (
    <label className="block space-y-1">
      <span className="text-[11px] font-medium text-[#aaa]">{variable.label}</span>
      <input
        type={kind === "number" ? "number" : "text"}
        data-testid={testId}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs text-white focus:outline-none focus:border-purple-500"
      />
    </label>
  );
};

interface MotionGraphicDialogProps {
  isOpen: boolean;
  template: MotionGraphicTemplate | null;
  busy: boolean;
  /** Validation/rendering error to show inside the dialog. */
  error?: string | null;
  onClose: () => void;
  onSubmit: (values: Record<string, string>) => void;
}

export const MotionGraphicDialog: React.FC<MotionGraphicDialogProps> = ({
  isOpen,
  template,
  busy,
  error,
  onClose,
  onSubmit,
}) => {
  const [values, setValues] = useState<Record<string, string>>({});

  // Re-seed whenever a different template opens.
  useEffect(() => {
    if (!isOpen || !template) return;
    setValues(initialValues(template));
  }, [isOpen, template?.id]);

  if (!isOpen || !template) return null;

  const set = (name: string, value: string) =>
    setValues((previous) => ({ ...previous, [name]: value }));

  return (
    <div
      data-testid="motion-graphic-dialog"
      data-hotkeys-disabled
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className="w-[420px] max-w-[92vw] bg-[#161616] border border-[#2a2a2a] rounded-lg shadow-2xl text-white overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#2a2a2a]">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#ddd]">
            <Sparkles size={15} className="text-purple-400" />
            {template.label}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close motion graphic dialog"
            disabled={busy}
            className="text-[#888] hover:text-white transition disabled:opacity-40"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <p className="text-[10px] text-[#777]">{template.description}</p>

          {template.variables.map((variable) => (
            <VariableField
              key={variable.name}
              variable={variable}
              value={values[variable.name] ?? variable.defaultValue}
              disabled={busy}
              onChange={(value) => set(variable.name, value)}
            />
          ))}

          {error ? (
            <div
              data-testid="mg-error"
              className="text-[10px] text-[#f87171] bg-[#2a1616] border border-[#4a2222] rounded p-2 break-words"
            >
              {error}
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[#2a2a2a]">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="px-3 py-1.5 rounded text-[11px] text-[#aaa] hover:bg-[#222] disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="mg-render"
            onClick={() => onSubmit(values)}
            disabled={busy}
            className="px-3 py-1.5 rounded text-[11px] font-semibold bg-purple-600 hover:bg-purple-500 text-white disabled:opacity-50"
          >
            {busy ? "Rendering…" : "Render"}
          </button>
        </div>
      </div>
    </div>
  );
};
