import React, { useEffect, useMemo, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { api, type AudioMixClip, type RenderSegment } from "../services/api.ts";
import { useRenderQueueStore } from "../store/renderQueueStore.ts";
import {
  useExportPresetsStore,
  type ResolutionPreset,
  type CodecPreset,
  type BitratePreset,
  type ExportPreset,
} from "../store/exportPresetsStore.ts";
import { X, FileVideo, Settings2, ListPlus, Save, Trash2 } from "lucide-react";

interface ExportDialogProps {
  isOpen: boolean;
  onClose: () => void;
  segments: RenderSegment[];
  /** Audio-track clips mixed on top of the render. */
  audioClips?: AudioMixClip[];
  captions: Array<{ startTime: number; endTime: number; text: string }>;
  resolution: { width: number; height: number; fps: number };
  defaultFilename?: string;
}

type CodecKey = CodecPreset;
type BitrateKey = BitratePreset;

const RESOLUTIONS: Record<
  ResolutionPreset,
  { width: number; height: number; label: string }
> = {
  source: { width: 0, height: 0, label: "Source" },
  "4k": { width: 3840, height: 2160, label: "4K (3840×2160)" },
  "1080p": { width: 1920, height: 1080, label: "1080p (1920×1080)" },
  "720p": { width: 1280, height: 720, label: "720p (1280×720)" },
  "540p": { width: 960, height: 540, label: "540p (960×540)" },
  "1080x1920": { width: 1080, height: 1920, label: "1080×1920" },
  "720x1280": { width: 720, height: 1280, label: "720×1280" },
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

type LoudnessKey = "none" | "youtube" | "podcast" | "broadcast";

const LOUDNESS_TARGETS: Record<
  LoudnessKey,
  { label: string; value: number | null }
> = {
  none: { label: "No normalization", value: null },
  youtube: { label: "YouTube / social (-14 LUFS)", value: -14 },
  podcast: { label: "Podcast (-16 LUFS)", value: -16 },
  broadcast: { label: "Broadcast (-23 LUFS)", value: -23 },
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
  audioClips = [],
  captions,
  resolution,
  defaultFilename = "export.mp4",
}) => {
  const [outputPath, setOutputPath] = useState<string>("");

  // Default the destination to Clipper's exports folder.
  useEffect(() => {
    if (!isOpen || outputPath) return;
    let cancelled = false;
    void api
      .getAppDirs()
      .then((dirs) => {
        if (cancelled || !dirs?.exports) return;
        // Build the path before the state updater: throwing inside an updater
        // would crash the dialog instead of being caught by the promise chain.
        const target = `${dirs.exports}/${defaultFilename ?? "export.mp4"}`;
        setOutputPath((current) => current || target);
      })
      .catch(() => {
        // Backend unavailable: the user can still pick a path manually.
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, outputPath, defaultFilename]);
  const [resolutionPreset, setResolutionPreset] = useState<ResolutionPreset>("source");
  const [codec, setCodec] = useState<CodecKey>("auto");
  const [bitrate, setBitrate] = useState<BitrateKey>("auto");
  const [loudness, setLoudness] = useState<LoudnessKey>("none");
  const [queuedJobId, setQueuedJobId] = useState<string | null>(null);
  const [presetName, setPresetName] = useState<string>("");
  const [showSavePreset, setShowSavePreset] = useState(false);

  const addJob = useRenderQueueStore((s) => s.addJob);
  const allPresets = useExportPresetsStore((s) => s.getAllPresets());
  const addCustomPreset = useExportPresetsStore((s) => s.addCustomPreset);
  const removeCustomPreset = useExportPresetsStore((s) => s.removeCustomPreset);

  const effectiveResolution = useMemo(() => {
    if (resolutionPreset === "source") return resolution;
    const target = RESOLUTIONS[resolutionPreset];
    return {
      ...keepAspectResolution(resolution, target.width, target.height),
      fps: resolution.fps,
    };
  }, [resolutionPreset, resolution]);

  useEffect(() => {
    if (!isOpen) {
      setOutputPath("");
      setResolutionPreset("source");
      setCodec("auto");
      setBitrate("auto");
      setLoudness("none");
      setQueuedJobId(null);
      setPresetName("");
      setShowSavePreset(false);
    }
  }, [isOpen]);

  const applyPreset = (preset: ExportPreset) => {
    setResolutionPreset(preset.resolution);
    setCodec(preset.codec);
    setBitrate(preset.bitrate);
  };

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

  const handleQueue = () => {
    if (!outputPath) return;
    if (segments.length === 0) return;

    const id = addJob({
      name: outputPath.split(/[\\/]/).pop() || outputPath,
      outputPath,
      segments,
      audioClips,
      captions,
      resolution: effectiveResolution,
      codec: CODECS[codec].ffmpeg || undefined,
      bitrate: bitrate === "auto" ? undefined : bitrate,
      loudnessTarget: LOUDNESS_TARGETS[loudness].value ?? undefined,
    });
    setQueuedJobId(id);
  };

  const handleSavePreset = () => {
    const name = presetName.trim();
    if (!name) return;
    addCustomPreset({
      name,
      resolution: resolutionPreset,
      codec,
      bitrate,
    });
    setPresetName("");
    setShowSavePreset(false);
  };

  if (!isOpen) return null;

  return (
    <div
      data-testid="export-dialog"
      data-hotkeys-disabled
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70"
    >
      <div className="w-[520px] max-w-[92vw] bg-[#161616] border border-[#2a2a2a] rounded-lg shadow-2xl text-white overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#2a2a2a]">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#ddd]">
            <FileVideo size={16} className="text-[#1a7a4a]" />
            Export Video
          </div>
          <button
            data-testid="export-dialog-close"
            onClick={onClose}
            className="text-[#888] hover:text-white transition"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {queuedJobId ? (
            <div className="space-y-3">
              <div className="p-3 bg-[#1a2e1f] border border-[#2a4a2a] rounded text-[#8fdf8f] text-xs">
                Export job queued and will render in the background.
              </div>
              <div className="text-[11px] text-[#666] font-mono">{queuedJobId}</div>
              <div className="text-[11px] text-[#aaa] break-all">{outputPath}</div>
              <button
                onClick={onClose}
                className="w-full bg-[#1a7a4a] hover:bg-[#1f8f59] text-white text-xs font-semibold py-2 rounded transition"
              >
                Done
              </button>
            </div>
          ) : (
            <>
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
                    className="bg-[#2a2a2a] hover:bg-[#333] text-white text-xs font-medium px-3 py-1.5 rounded transition"
                  >
                    Browse
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-medium text-[#aaa]">Presets</label>
                  <button
                    onClick={() => setShowSavePreset((s) => !s)}
                    className="text-[10px] text-blue-400 hover:text-blue-300 flex items-center gap-1"
                  >
                    <Save size={10} />
                    {showSavePreset ? "Cancel" : "Save current"}
                  </button>
                </div>

                {showSavePreset && (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={presetName}
                      onChange={(e) => setPresetName(e.target.value)}
                      placeholder="Preset name..."
                      className="flex-1 bg-[#0f0f0f] border border-[#2a2a2a] rounded px-2 py-1 text-xs text-white placeholder:text-[#555] focus:outline-none"
                    />
                    <button
                      onClick={handleSavePreset}
                      disabled={!presetName.trim()}
                      className="bg-[#1a7a4a] hover:bg-[#1f8f59] disabled:bg-[#1a3a2a] disabled:text-[#888] text-white text-xs font-medium px-3 py-1 rounded transition"
                    >
                      Save
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2">
                  {allPresets.map((preset) => {
                    const isCustom = preset.custom;
                    const isActive =
                      preset.resolution === resolutionPreset &&
                      preset.codec === codec &&
                      preset.bitrate === bitrate;
                    return (
                      <div key={preset.id} className="relative group">
                        <button
                          onClick={() => applyPreset(preset)}
                          className={`w-full text-left px-2 py-1.5 rounded border text-[10px] transition ${
                            isActive
                              ? "bg-[#1a3a2a] border-[#2a4a2a] text-green-400"
                              : "bg-[#1a1a1a] border-[#333] text-[#aaa] hover:border-[#555]"
                          }`}
                        >
                          {preset.name}
                        </button>
                        {isCustom && (
                          <button
                            onClick={() => removeCustomPreset(preset.id)}
                            className="absolute top-0.5 right-0.5 p-0.5 text-[#666] hover:text-red-400 opacity-0 group-hover:opacity-100 transition"
                            title="Delete preset"
                          >
                            <Trash2 size={10} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[#aaa]">Resolution</label>
                  <select
                    value={resolutionPreset}
                    onChange={(e) => setResolutionPreset(e.target.value as ResolutionPreset)}
                    className="w-full bg-[#0f0f0f] border border-[#2a2a2a] rounded px-2 py-1.5 text-xs text-white focus:outline-none"
                  >
                    {Object.entries(RESOLUTIONS).map(([key, p]) => (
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

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-[#aaa]">Audio loudness</label>
                <select
                  value={loudness}
                  onChange={(e) => setLoudness(e.target.value as LoudnessKey)}
                  className="w-full bg-[#0f0f0f] border border-[#2a2a2a] rounded px-2 py-1.5 text-xs text-white focus:outline-none"
                >
                  {Object.entries(LOUDNESS_TARGETS).map(([key, target]) => (
                    <option key={key} value={key}>
                      {target.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2 text-[10px] text-[#666]">
                <Settings2 size={12} />
                <span>
                  Output: {effectiveResolution.width}×{effectiveResolution.height} @{" "}
                  {effectiveResolution.fps}fps
                </span>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  onClick={onClose}
                  className="flex-1 bg-[#2a2a2a] hover:bg-[#333] text-white text-xs font-semibold py-2 rounded transition"
                >
                  Close
                </button>
                <button
                  onClick={handleQueue}
                  disabled={!outputPath || segments.length === 0}
                  className="flex-1 bg-[#1a7a4a] hover:bg-[#1f8f59] disabled:bg-[#1a3a2a] disabled:text-[#888] text-white text-xs font-semibold py-2 rounded transition flex items-center justify-center gap-1.5"
                >
                  <ListPlus size={14} />
                  Queue Export
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
