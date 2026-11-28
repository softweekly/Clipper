import type React from "react";
import { useMemo, useState } from "react";
import { Type } from "lucide-react";
import { useProjectStore } from "../store/projectStore";
import { TITLE_TEMPLATES } from "../lib/titlesCatalog";
import { LibraryPanel, type LibraryCategory } from "./LibraryPanel";
import { MotionGraphicDialog } from "./MotionGraphicDialog";
import type { MotionGraphicTemplate, StockOverlay } from "../services/api";
import { executeTool } from "../services/toolRegistry";
import { placeStockOverlay } from "../services/stockOverlays";
import { useLibrarySources } from "./useLibrarySources";

/**
 * Group motion-graphic templates for the library picker.
 *
 * Built-in graphics share one group; imported Resolve templates keep the
 * category folder they came from so ~150 entries stay navigable.
 */
export function motionGraphicCategories(
  templates: MotionGraphicTemplate[],
): LibraryCategory[] {
  const groups = new Map<string, MotionGraphicTemplate[]>();
  for (const template of templates) {
    const builtIn = template.category === "motion" || template.category === "overlay";
    const key = builtIn ? "Motion Graphics (HyperFrames)" : template.category;
    const bucket = groups.get(key);
    if (bucket) bucket.push(template);
    else groups.set(key, [template]);
  }

  return Array.from(groups, ([label, items]) => ({
    id: `mg:${label}`,
    label,
    items: items.map((template) => ({
      id: `mg:${template.id}`,
      label: template.label,
      description: `${template.description} · ${template.defaultDuration}s`,
      thumbnail: template.preview ?? undefined,
    })),
  }));
}

/**
 * Group bundled stock overlays for the picker.
 *
 * They are rendered by Blender and shipped as VP9 WebM with alpha, so they land
 * on an overlay track with a blend mode instead of a chroma key.
 */
export function stockOverlayCategories(overlays: StockOverlay[]): LibraryCategory[] {
  const groups = new Map<string, StockOverlay[]>();
  for (const overlay of overlays) {
    const bucket = groups.get(overlay.category);
    if (bucket) bucket.push(overlay);
    else groups.set(overlay.category, [overlay]);
  }

  return Array.from(groups, ([label, items]) => ({
    id: `stock:${label}`,
    label: `Stock — ${label}`,
    items: items.map((overlay) => ({
      id: `stock:${overlay.id}`,
      label: overlay.label,
      description: `${overlay.description} · ${overlay.duration}s`,
    })),
  }));
}

export const TitlesLibrary: React.FC = () => {
  const { playheadPosition, addAsset, addClipToTrack, timeline } = useProjectStore();
  const { motionGraphics, stockOverlays } = useLibrarySources();
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogTemplate, setDialogTemplate] = useState<MotionGraphicTemplate | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);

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
      list.push(...motionGraphicCategories(motionGraphics));
    }
    if (stockOverlays.length > 0) {
      list.push(...stockOverlayCategories(stockOverlays));
    }
    return list;
  }, [motionGraphics, stockOverlays]);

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

  const renderMotionGraphic = async (
    template: MotionGraphicTemplate,
    variables: Record<string, string>,
  ): Promise<boolean> => {
    setBusy(true);
    setDialogError(null);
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
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus(`Render failed: ${message}`);
      setDialogError(message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const addStockOverlay = async (overlay: StockOverlay) => {
    setBusy(true);
    setStatus(`Adding “${overlay.label}”…`);
    try {
      await placeStockOverlay(overlay, playheadPosition);
      setStatus(`Added “${overlay.label}” at ${playheadPosition.toFixed(2)}s.`);
    } catch (error) {
      setStatus(
        `Could not add overlay: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      setBusy(false);
    }
  };

  const handleItemClick = (item: { id: string; label: string }) => {
    if (busy) return;
    if (item.id.startsWith("stock:")) {
      const overlay = stockOverlays.find((entry) => `stock:${entry.id}` === item.id);
      if (overlay) void addStockOverlay(overlay);
      return;
    }
    if (item.id.startsWith("mg:")) {
      // Opening the dialog replaces the old single prompt so every variable the
      // template exposes can be set before rendering.
      const template = motionGraphics.find((entry) => entry.id === item.id.slice(3));
      if (!template) return;
      setDialogError(null);
      setDialogTemplate(template);
      return;
    }
    addTextTitle(item.id);
  };

  return (
    <>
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
      <MotionGraphicDialog
        isOpen={dialogTemplate !== null}
        template={dialogTemplate}
        busy={busy}
        error={dialogError}
        onClose={() => {
          if (busy) return;
          setDialogTemplate(null);
          setDialogError(null);
        }}
        onSubmit={(values) => {
          if (!dialogTemplate) return;
          void renderMotionGraphic(dialogTemplate, values).then((ok) => {
            if (ok) {
              setDialogTemplate(null);
              setDialogError(null);
            }
          });
        }}
      />
    </>
  );
};
