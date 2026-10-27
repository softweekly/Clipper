import type React from "react";
import { useMemo, useState } from "react";
import { Layers, Sparkles } from "lucide-react";
import { useProjectStore } from "../store/projectStore";
import {
  TEMPLATE_CATALOG,
  TEMPLATE_CATEGORIES,
  type TemplateSpec,
} from "../lib/templatesCatalog";
import { applyTemplate } from "../services/libraryActions";

export const TemplatesLibrary: React.FC = () => {
  const { timeline, playheadPosition, addAsset, addClipToTrack } = useProjectStore();
  const [category, setCategory] = useState<TemplateSpec["category"] | "all">("all");
  const [status, setStatus] = useState<string | null>(null);

  const templates = useMemo(
    () =>
      category === "all"
        ? TEMPLATE_CATALOG
        : TEMPLATE_CATALOG.filter((template) => template.category === category),
    [category],
  );

  const handleApply = (template: TemplateSpec) => {
    const texts: Record<string, string> = {};
    for (const layer of template.layers) {
      const input = window.prompt(`${template.label} — ${layer.label}`, layer.defaultText);
      if (input === null) {
        setStatus("Template cancelled.");
        return;
      }
      texts[layer.id] = input;
    }

    const result = applyTemplate(
      { timelineTracks: timeline.tracks, playheadPosition, addAsset, addClipToTrack },
      template,
      texts,
    );

    if ("error" in result) {
      setStatus(result.error);
      return;
    }
    if (result.added === 0) {
      setStatus("Nothing added — every layer text was blank.");
      return;
    }
    setStatus(
      `Applied “${template.label}” (${result.added} layer${result.added === 1 ? "" : "s"}) at ${result.startTime.toFixed(2)}s on ${result.trackId.toUpperCase()}.`,
    );
  };

  return (
    <div
      data-testid="templates-library"
      className="flex flex-col h-full bg-[#121212] text-white overflow-hidden"
    >
      <div className="p-3 border-b border-[#222] space-y-2">
        <div className="flex items-center gap-2">
          <span className="text-purple-400">
            <Layers size={14} />
          </span>
          <h2 className="text-sm font-bold text-[#ddd]">Templates</h2>
        </div>
        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            onClick={() => setCategory("all")}
            className={`px-2 py-0.5 rounded text-[10px] transition ${
              category === "all"
                ? "bg-[#1a3a5a] text-blue-300"
                : "bg-[#1a1a1a] text-[#999] hover:text-white"
            }`}
          >
            All
          </button>
          {TEMPLATE_CATEGORIES.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => setCategory(entry.id)}
              className={`px-2 py-0.5 rounded text-[10px] transition ${
                category === entry.id
                  ? "bg-[#1a3a5a] text-blue-300"
                  : "bg-[#1a1a1a] text-[#999] hover:text-white"
              }`}
            >
              {entry.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {templates.map((template) => (
          <button
            key={template.id}
            type="button"
            data-testid="template-item"
            data-template-id={template.id}
            onClick={() => handleApply(template)}
            title={`Apply ${template.label} at the playhead`}
            className="w-full text-left p-2 rounded border border-[#2a2a2a] bg-[#1a1a1a] hover:border-blue-500 hover:bg-[#252525] transition"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-[#ddd] flex items-center gap-1.5">
                <Sparkles size={11} className="text-purple-400" />
                {template.label}
              </span>
              <span className="text-[9px] font-mono text-[#666]">
                {template.layers.length} layer{template.layers.length === 1 ? "" : "s"} ·{" "}
                {template.duration}s
              </span>
            </div>
            <p className="text-[9px] text-[#777] mt-1 leading-tight">{template.description}</p>
          </button>
        ))}
        {templates.length === 0 && (
          <p className="text-[10px] text-[#555]">No templates in this category.</p>
        )}
      </div>

      <div className="p-3 border-t border-[#222] space-y-1">
        <p className="text-[10px] text-[#666]">
          Templates add editable text clips above your video at the playhead.
        </p>
        {status && (
          <p data-testid="template-status" className="text-[10px] text-emerald-400">
            {status}
          </p>
        )}
      </div>
    </div>
  );
};
