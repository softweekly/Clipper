import React, { useEffect, useState } from "react";
import { Wand2, X, Cpu, Sparkles } from "lucide-react";
import { api, type UpscaleEngine } from "../services/api";
import type { MediaAsset } from "../types/project";
import { maxUpscaleFactor, upscaleOutputPath } from "../lib/upscale";

interface UpscaleDialogProps {
  isOpen: boolean;
  asset: MediaAsset | null;
  /** Whether fal.ai is configured; the neural path needs it. */
  falEnabled: boolean;
  /** Free-text fal model id; blank means the documented Topaz default. */
  upscaleModel?: string;
  onClose: () => void;
  /** Called after a successful upscale so the caller can import the file. */
  onUpscaled: (outputPath: string, engine: UpscaleEngine) => void;
}

/** Local Lanczos stops at 4×; Topaz accepts up to 8×. */

export const UpscaleDialog: React.FC<UpscaleDialogProps> = ({
  isOpen,
  asset,
  falEnabled,
  upscaleModel,
  onClose,
  onUpscaled,
}) => {
  const [engine, setEngine] = useState<UpscaleEngine>("local");
  const [factor, setFactor] = useState(2);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset each time the dialog opens on a new asset.
  useEffect(() => {
    if (!isOpen) return;
    setEngine("local");
    setFactor(2);
    setBusy(false);
    setError(null);
  }, [isOpen, asset?.id]);

  if (!isOpen || !asset?.path) return null;

  const maxFactor = maxUpscaleFactor(engine);
  const effectiveFactor = Math.min(factor, maxFactor);
  const targetWidth = asset.resolution
    ? Math.round(asset.resolution.width * effectiveFactor)
    : null;
  const targetHeight = asset.resolution
    ? Math.round(asset.resolution.height * effectiveFactor)
    : null;
  const outputPath = upscaleOutputPath(asset.path, engine);

  const run = async () => {
    if (!asset.path || busy) return;
    setBusy(true);
    setError(null);
    try {
      const used = await api.upscaleMedia(asset.path, outputPath, effectiveFactor, {
        engine,
        model: engine === "neural" ? upscaleModel : undefined,
      });
      onUpscaled(outputPath, used);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const isStill = asset.type === "image";
  const neuralAvailable = falEnabled && !isStill;

  const engineCard = (
    value: UpscaleEngine,
    Icon: React.ElementType,
    title: string,
    detail: string,
    disabled: boolean,
  ) => (
    <button
      type="button"
      key={value}
      aria-pressed={engine === value}
      disabled={disabled || busy}
      onClick={() => setEngine(value)}
      className={`flex-1 text-left rounded border p-2.5 transition ${
        engine === value
          ? "border-[#1a7a4a] bg-[#16241c]"
          : "border-[#2a2a2a] bg-[#1a1a1a] hover:border-[#3a3a3a]"
      } disabled:opacity-40 disabled:cursor-not-allowed`}
    >
      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#ddd]">
        <Icon size={12} />
        {title}
      </div>
      <p className="mt-1 text-[9px] leading-snug text-[#888]">{detail}</p>
    </button>
  );

  return (
    <div
      data-testid="upscale-dialog"
      data-hotkeys-disabled
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className="w-[440px] max-w-[92vw] bg-[#161616] border border-[#2a2a2a] rounded-lg shadow-2xl text-white overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#2a2a2a]">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#ddd]">
            <Wand2 size={16} className="text-[#1a7a4a]" />
            Upscale clip
          </div>
          <button
            onClick={onClose}
            aria-label="Close upscale dialog"
            disabled={busy}
            className="text-[#888] hover:text-white transition disabled:opacity-40"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="text-[11px] text-[#aaa]">
            <div className="truncate font-mono text-[#ccc]">{asset.name}</div>
            <div className="text-[10px] text-[#777]">
              {asset.resolution
                ? `${asset.resolution.width}×${asset.resolution.height}`
                : "unknown size"}
              {asset.duration ? ` · ${asset.duration.toFixed(2)}s` : ""}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-[#aaa]">Engine</div>
            <div className="flex gap-2">
              {engineCard(
                "local",
                Cpu,
                "Local (Lanczos)",
                "Offline, free. Resamples with sharpening — no new detail.",
                false,
              )}
              {engineCard(
                "neural",
                Sparkles,
                "Neural (fal.ai)",
                isStill
                  ? "Video only — stills upscale through the local path."
                  : falEnabled
                    ? `Detail recovery via ${upscaleModel?.trim() || "fal-ai/topaz/upscale/video"}. Uses credits.`
                    : "Add a fal.ai API key in Settings to enable.",
                !neuralAvailable,
              )}
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-[#aaa]">Scale</span>
              <span className="font-mono text-[#ccc]">{effectiveFactor.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min={1.05}
              max={maxFactor}
              step={0.05}
              value={effectiveFactor}
              aria-label="Upscale factor"
              disabled={busy}
              onChange={(event) => setFactor(parseFloat(event.target.value))}
              className="w-full h-1 bg-[#333] rounded-lg appearance-none cursor-pointer accent-blue-500"
            />
            <div className="flex justify-between text-[9px] text-[#666]">
              <span>1.05×</span>
              {targetWidth && targetHeight ? (
                <span className="text-[#888]">
                  → {targetWidth}×{targetHeight}
                </span>
              ) : null}
              <span>{maxFactor}×</span>
            </div>
          </div>

          <div className="text-[9px] text-[#666] break-all">
            Output: <span className="font-mono">{outputPath}</span>
          </div>

          {error ? (
            <div
              data-testid="upscale-error"
              className="text-[10px] text-[#f87171] bg-[#2a1616] border border-[#4a2222] rounded p-2 break-words"
            >
              {error}
            </div>
          ) : null}

          {engine === "neural" && falEnabled ? (
            <div className="text-[9px] text-[#8a7a3a] bg-[#241f10] border border-[#3d3418] rounded p-2">
              Neural upscales are billed by fal.ai and run while the app must stay open.
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[#2a2a2a]">
          <button
            onClick={onClose}
            disabled={busy}
            className="px-3 py-1.5 rounded text-[11px] text-[#aaa] hover:bg-[#222] disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            data-testid="upscale-start"
            onClick={() => void run()}
            disabled={busy}
            className="px-3 py-1.5 rounded text-[11px] font-semibold bg-[#1a7a4a] hover:bg-[#1f8f59] text-white disabled:opacity-50"
          >
            {busy ? "Upscaling…" : "Upscale"}
          </button>
        </div>
      </div>
    </div>
  );
};
