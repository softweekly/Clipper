import React, { useEffect, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { api, type RenderSegment } from "../services/api";
import { X, FileVideo, Settings2 } from "lucide-react";

interface ExportDialogProps {
  isOpen: boolean;
  onClose: () => void;
  segments: RenderSegment[];
  captions: Array<{ startTime: number; endTime: number; text: string }>;
  resolution: { width: number; height: number; fps: number };
  defaultFilename?: string;
}

type PresetKey = "source" | "4k" | "1080p" | "720p" | "540p";
type CodecKey = "auto" | "h264" | "hevc" | "prores";
type BitrateKey = "auto" | "8M" | "12M" | "20M" | "40M" | "80M";

const PRESETS: Record<PresetKey, { width: number; height: number; label: string }> = {
  source: { width: 0, height: 0, label: "Source" },
  "4k": { width: 3840, height: 2160, label: "4K (3840×2160)" },
  "1080p": { width: 1920, height: 1080, label: "1080p (1920×1080)" },
  "720p": { width: 1280, height: 720, label: "720p (1280×720)" },
  "540p": { width: 960, height: 540, label: "540p (960×540)" },
};

const CODECS: Record<CodecKey, { label: string; ffmpeg: string }> = {
  auto: { label: "Auto (hardware if available)", ffmpeg: "" },
  h264: { label: "H.264", ffmpeg: "h264" },
  hevc: { label: "HEVC / H.265", ffmpeg: "hevc" },
  prores: { label: "ProRes", ffmpeg: "prores" },
};

const BITRATES: Record<BitrateKey, { label: string }> = {
  auto: { label: "Auto (quality preset)" },
  "8M": { label: "8 Mbps" },
  "12M": { label: "12 Mbps" },
  "20M": { label: "20 Mbps" },
  "40M": { label: "40 Mbps" },
  "80M": { label: "80 Mbps" },
};

function keepAspectResolution(
  source: { width: number; height: number },
  targetWidth: number,
  targetHeight: number,
): { width: number; height: number } {
  if (source.width === 0 || source.height === 0) {
    return { width: targetWidth, height: targetHeight };
  }
  const sourceAspect = source.width / source.height;
  const targetAspect = targetWidth / targetHeight;
  if (sourceAspect > targetAspect) {
    return { width: targetWidth, height: Math.round(targetWidth / sourceAspect) };
  }
  return { width: Math.round(targetHeight * sourceAspect), height: targetHeight };
}

export const ExportDialog: React.FC<ExportDialogProps> = ({
  isOpen,
  onClose,
  segments,
  captions,
  resolution,
  defaultFilename = "export.mp4",
}) => {
  const [outputPath, setOutputPath] = useState<string>("");
  const [preset, setPreset] = useState<PresetKey>("source");
  const [codec, setCodec] = useState<CodecKey>("auto");
  const [bitrate, setBitrate] = useState<BitrateKey>("auto");
  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successPath, setSuccessPath] = useState<string | null>(null);

  const effectiveResolution = React.useMemo(() => {
    if (preset === "source") return resolution;
    const target = PRESETS[preset];
    return {
      ...keepAspectResolution(resolution, target.width, target.height),
      fps: resolution.fps,
    };
  }, [preset, resolution]);

  useEffect(() => {
    if (!isOpen) {
      setOutputPath("");
      setPreset("source");
      setCodec("auto");
      setBitrate("auto");
      setIsExporting(false);
      setProgress(null);
      setError(null);
      setSuccessPath(null);
    }
  }, [isOpen]);

  useEffect(() => {
    let unlisten: UnlistenFn | undefined;
    if (isExporting) {
      void (async () => {
        unlisten = await listen<string>("export-progress", (event) => {
          try {
            const data = JSON.parse(event.payload) as {
              type: string;
              current: number;
              total: number;
            };
            if (data.type === "progress") {
              setProgress({ current: data.current, total: data.total });
            }
          } catch {
            // ignore malformed event
          }
        });
      })();
    }
    return () => {
      if (unlisten) void unlisten();
    };
  }, [isExporting]);

  const handleBrowse = async () => {
    try {
      const selected = await save({
        defaultPath: defaultFilename,
        filters: [
          { name: "MP4 video", extensions: ["mp4"] },
          { name: "All files", extensions: ["*"] },
        ],
      });
      if (selected && typeof selected === "string") {
        setOutputPath(selected);
      }
    } catch (e) {
      console.error("Save dialog failed", e);
    }
  };

  const handleExport = async () => {
    if (!outputPath) {
      setError("Please choose an output file.");
      return;
    }
    if (segments.length === 0) {
      setError("No timeline segments to export.");
      return;
    }

    setIsExporting(true);
    setError(null);
    setProgress({ current: 0, total: segments.length });

    try {
      await api.exportTimeline(segments, {
        outputPath,
        resolution: effectiveResolution,
        codec: CODECS[codec].ffmpeg || undefined,
        bitrate: bitrate === "auto" ? undefined : bitrate,
        captions,
      });
      setSuccessPath(outputPath);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message.includes("cancelled") ? "Export cancelled." : "Export failed: " + message);
    } finally {
      setIsExporting(false);
      setProgress(null);
    }
  };

  const handleCancel = async () => {
    try {
      await api.cancelExport();
    } catch (e) {
      console.error("Cancel export failed", e);
    }
  };

  const handleClose = () => {
    if (isExporting) return;
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70">
      <div className="w-[480px] max-w-[90vw] bg-[#161616] border border-[#2a2a2a] rounded-lg shadow-2xl text-white overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#2a2a2a]">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#ddd]">
            <FileVideo size={16} className="text-[#1a7a4a]" />
            Export Video
          </div>
          <button
            onClick={handleClose}
            disabled={isExporting}
            className="text-[#888] hover:text-white disabled:opacity-30 transition"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {successPath ? (
            <div className="space-y-3">
              <div className="p-3 bg-[#1a2e1f] border border-[#2a4a2a] rounded text-[#8fdf8f] text-xs">
                Export completed successfully.
              </div>
              <div className="text-[11px] text-[#aaa] break-all">{successPath}</div>
              <button
                onClick={handleClose}
                className="w-full bg-[#1a7a4a] hover:bg-[#1f8f59] text-white text-xs font-semibold py-2 rounded transition"
              >
                Done
              </button>
            </div>
          ) : (
            <>
              {/* Output path */}
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-[#aaa]">Output file</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    readOnly
                    value={outputPath}
                    placeholder="Choose output file..."
                    className="flex-1 bg-[#0f0f0f] border border-[#2a2a2a] rounded px-2 py-1.5 text-xs text-white placeholder:text-[#555] focus:outline-none"
                  />
                  <button
                    onClick={handleBrowse}
                    disabled={isExporting}
                    className="bg-[#2a2a2a] hover:bg-[#333] text-white text-xs font-medium px-3 py-1.5 rounded transition disabled:opacity-50"
                  >
                    Browse
                  </button>
                </div>
              </div>

              {/* Settings row */}
              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[#aaa]">Preset</label>
                  <select
                    value={preset}
                    onChange={(e) => setPreset(e.target.value as PresetKey)}
                    disabled={isExporting}
                    className="w-full bg-[#0f0f0f] border border-[#2a2a2a] rounded px-2 py-1.5 text-xs text-white focus:outline-none"
                  >
                    {Object.entries(PRESETS).map(([key, p]) => (
                      <option key={key} value={key}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[#aaa]">Codec</label>
                  <select
                    value={codec}
                    onChange={(e) => setCodec(e.target.value as CodecKey)}
                    disabled={isExporting}
                    className="w-full bg-[#0f0f0f] border border-[#2a2a2a] rounded px-2 py-1.5 text-xs text-white focus:outline-none"
                  >
                    {Object.entries(CODECS).map(([key, c]) => (
                      <option key={key} value={key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[#aaa]">Bitrate</label>
                  <select
                    value={bitrate}
                    onChange={(e) => setBitrate(e.target.value as BitrateKey)}
                    disabled={isExporting}
                    className="w-full bg-[#0f0f0f] border border-[#2a2a2a] rounded px-2 py-1.5 text-xs text-white focus:outline-none"
                  >
                    {Object.entries(BITRATES).map(([key, b]) => (
                      <option key={key} value={key}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Resolution summary */}
              <div className="flex items-center gap-2 text-[10px] text-[#666]">
                <Settings2 size={12} />
                <span>
                  Output: {effectiveResolution.width}×{effectiveResolution.height} @{" "}
                  {effectiveResolution.fps}fps
                </span>
              </div>

              {/* Progress */}
              {isExporting && progress && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] text-[#aaa]">
                    <span>
                      Rendering segment {progress.current} of {progress.total}
                    </span>
                    <span>
                      {Math.round((progress.current / Math.max(1, progress.total)) * 100)}%
                    </span>
                  </div>
                  <div className="h-1.5 bg-[#2a2a2a] rounded overflow-hidden">
                    <div
                      className="h-full bg-[#1a7a4a] transition-all duration-200"
                      style={{
                        width: `${(progress.current / Math.max(1, progress.total)) * 100}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {error && (
                <div className="p-2 bg-[#2a1a1a] border border-[#4a2a2a] rounded text-[11px] text-[#e68a8a]">
                  {error}
                </div>
              )}

              {/* Actions */}
              <div className="flex gap-2 pt-2">
                {isExporting ? (
                  <button
                    onClick={handleCancel}
                    className="flex-1 bg-[#cc3333] hover:bg-[#dd4444] text-white text-xs font-semibold py-2 rounded transition"
                  >
                    Cancel Render
                  </button>
                ) : (
                  <>
                    <button
                      onClick={handleClose}
                      className="flex-1 bg-[#2a2a2a] hover:bg-[#333] text-white text-xs font-semibold py-2 rounded transition"
                    >
                      Close
                    </button>
                    <button
                      onClick={handleExport}
                      disabled={!outputPath || segments.length === 0}
                      className="flex-1 bg-[#1a7a4a] hover:bg-[#1f8f59] disabled:bg-[#1a3a2a] disabled:text-[#888] text-white text-xs font-semibold py-2 rounded transition"
                    >
                      Export
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
