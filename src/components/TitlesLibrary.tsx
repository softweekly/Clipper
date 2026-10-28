import type React from "react";
import { useEffect, useMemo, useState } from "react";
import { Type } from "lucide-react";
import { useProjectStore } from "../store/projectStore";
import { TITLE_TEMPLATES } from "../lib/titlesCatalog";
import { LibraryPanel, type LibraryCategory } from "./LibraryPanel";
import { api, type MotionGraphicTemplate } from "../services/api";
import { executeTool } from "../services/toolRegistry";

export const TitlesLibrary: React.FC = () => {
  const { playheadPosition, addAsset, addClipToTrack, timeline } = useProjectStore();
  const [motionGraphics, setMotionGraphics] = useState<MotionGraphicTemplate[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Motion-graphic templates come from the backend (HyperFrames); a failure just
  // means the section stays empty rather than breaking the panel.
  useEffect(() => {
    let cancelled = false;
    void api
      .listMotionGraphics()
      .then((templates) => {
        if (!cancelled) setMotionGraphics(Array.isArray(templates) ? templates : []);
      })
      .catch(() => {
        if (!cancelled) setMotionGraphics([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const categories = useMemo<LibraryCategory[]>(() => {
    const list: LibraryCategory[] = [
      {
        id: "titles",
        label: "Title Cards",
        items: TITLE_TEMPLATES.map((template) => ({
          id: template.id,
          label: template.label,
          description: `Add a ${template.label.toLowerCase()} to the timeline`,
        })),
      },
    ];

    if (motionGraphics.length > 0) {
      list.push({
        id: "motion-graphics",
        label: "Motion Graphics (HyperFrames)",
        items: motionGraphics.map((template) => ({
          id: `mg:${template.id}`,
          label: template.label,
          description: `${template.description} · ${template.defaultDuration}s`,
        })),
      });
    }
    return list;
  }, [motionGraphics]);

  const addTextTitle = (templateId: string) => {
    const template = TITLE_TEMPLATES.find((entry) => entry.id === templateId);
    if (!template) return;
    const text = window.prompt("Enter title text:", template.defaultText);
    if (!text) return;

    const assetId = `title-${Date.now()}`;
    addAsset({
      id: assetId,
      path: "",
      name: text,
      duration: template.duration,
      type: "text",
      resolution: { width: 1920, height: 1080 },
    });

    const firstVideoTrack = timeline.tracks.find((track) => track.type === "video")?.id ?? "v1";
    addClipToTrack(firstVideoTrack, {
      assetId,
      startTime: playheadPosition,
      duration: template.duration,
      offset: 0,
      layer: 1,
      effects: [
        {
          id: "text-overlay",
          type: "transform",
          params: { text, style: template.style },
          enabled: true,
        },
      ],
      opacity: 1,
      volume: 0,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
    setStatus(`Added “${text}” at ${playheadPosition.toFixed(2)}s.`);
  };

  const renderMotionGraphic = async (templateId: string) => {
    const template = motionGraphics.find((entry) => entry.id === templateId);
    if (!template) return;

    // Ask for the template's primary *text* variable so the click produces
    // something meaningful. Overlays (grain, vignette) have only numeric
    // settings, so they render straight away with their defaults.
    const primary = template.variables.find((variable) => variable.kind === "text");
    const variables: Record<string, string> = {};
    if (primary) {
      const value = window.prompt(`${template.label} — ${primary.label}`, primary.defaultValue);
      if (value === null) return;
      variables[primary.name] = value;
    }

    setBusy(true);
    setStatus(`Rendering “${template.label}”… (first run downloads the renderer)`);
    try {
      const outcome = await executeTool("render_motion_graphic", {
        template_id: template.id,
        variables,
        duration: template.defaultDuration,
        start_time: playheadPosition,
      });
      if (!outcome.ok) throw new Error(outcome.error);
      const result = outcome.result as Record<string, unknown>;
      setStatus(`Added “${template.label}” (${result.width}×${result.height}) to the overlay track.`);
    } catch (error) {
      setStatus(`Render failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleItemClick = (item: { id: string; label: string }) => {
    if (busy) return;
    if (item.id.startsWith("mg:")) {
      void renderMotionGraphic(item.id.slice(3));
      return;
    }
    addTextTitle(item.id);
  };

  return (
    <LibraryPanel
      title="Titles Library"
      icon={<Type size={14} />}
      categories={categories}
      onItemClick={handleItemClick}
      emptyMessage="No title templates available."
      footer={
        <div className="space-y-1">
          <div className="text-[10px] text-[#666]">
            Click a title to add a text clip at the playhead. Motion graphics render
            with HyperFrames (30–60 s on first use).
          </div>
          {status && (
            <p data-testid="titles-status" className="text-[10px] text-emerald-400">
              {status}
            </p>
          )}
        </div>
      }
    />
  );
};
