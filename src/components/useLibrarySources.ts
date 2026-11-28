import { useEffect, useState } from "react";
import { api, type MotionGraphicTemplate, type StockOverlay } from "../services/api";

/**
 * Load the library's backend-provided sources.
 *
 * Split out of `TitlesLibrary` so that component only renders and dispatches:
 * a backend failure here leaves a section empty rather than breaking the panel.
 */
export function useLibrarySources(): {
  motionGraphics: MotionGraphicTemplate[];
  stockOverlays: StockOverlay[];
} {
  const [motionGraphics, setMotionGraphics] = useState<MotionGraphicTemplate[]>([]);
  const [stockOverlays, setStockOverlays] = useState<StockOverlay[]>([]);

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

  useEffect(() => {
    let cancelled = false;
    void api
      .listStockOverlays()
      .then((overlays) => {
        if (!cancelled) setStockOverlays(Array.isArray(overlays) ? overlays : []);
      })
      .catch(() => {
        if (!cancelled) setStockOverlays([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return { motionGraphics, stockOverlays };
}
