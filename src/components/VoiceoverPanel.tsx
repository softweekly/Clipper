import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AudioLines, Loader2, Settings, Sparkles, Trash2, UserPlus, Wand2 } from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import { api, type ElevenLabsVoice } from "../services/api";
import { importMediaPath } from "../services/mediaImport";
import { useProjectStore } from "../store/projectStore";

interface VoiceoverPanelProps {
  enabled: boolean;
  defaultVoice: string;
  defaultModel: string;
  stability: number;
  similarity: number;
  style: number;
  useAccountSettings: boolean;
  onOpenSettings: () => void;
  selectedClipId?: string | null;
}

const MODELS = [
  { id: "eleven_v4", name: "v4" },
  { id: "eleven_v4_turbo", name: "v4 Turbo" },
  { id: "eleven_v3", name: "v3" },
  { id: "eleven_multilingual_v2", name: "Multilingual v2" },
  { id: "eleven_turbo_v2_5", name: "Turbo v2.5" },
  { id: "eleven_flash_v2_5", name: "Flash v2.5" },
  { id: "eleven_monolingual_v1", name: "Monolingual v1" },
];

export const VoiceoverPanel: React.FC<VoiceoverPanelProps> = ({
  enabled,
  defaultVoice,
  defaultModel,
  stability,
  similarity,
  style,
  useAccountSettings,
  onOpenSettings,
  selectedClipId,
}) => {
  const {
    timeline,
    mediaBin,
    playheadPosition,
    addAsset,
    addClipToTrack,
    replaceClipVoice,
    restoreClipVoice,
  } = useProjectStore();
  const [text, setText] = useState("");
  const [voice, setVoice] = useState(defaultVoice);
  const [modelId, setModelId] = useState(defaultModel);
  const [voices, setVoices] = useState<ElevenLabsVoice[]>([]);
  const [loadingVoices, setLoadingVoices] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [addToTimeline, setAddToTimeline] = useState(true);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [cloneName, setCloneName] = useState("");
  const [cloneDescription, setCloneDescription] = useState("");
  const [samplePaths, setSamplePaths] = useState<string[]>([]);
  const [cloning, setCloning] = useState(false);
  const [cloneStatus, setCloneStatus] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [replaceStatus, setReplaceStatus] = useState<string | null>(null);
  const sampleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => setVoice(defaultVoice), [defaultVoice]);
  useEffect(() => setModelId(defaultModel), [defaultModel]);

  const loadVoices = useCallback(async (refresh = false) => {
    setLoadingVoices(true);
    setError(null);
    try {
      const list = await api.listElevenLabsVoices(refresh);
      setVoices(Array.isArray(list) ? list : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoadingVoices(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void api
      .getElevenLabsApiKey()
      .then((key) => {
        if (key && !cancelled) void loadVoices(false);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enabled, loadVoices]);

  const isV4 = defaultModel.trim().toLowerCase().startsWith("eleven_v4");

  const settingsNote = useAccountSettings
    ? "Using the stability, similarity and style saved for this voice on elevenlabs.io."
    : "Using the stability, similarity and style from Settings.";

  const handleGenerate = async () => {
    const script = text.trim();
    if (!script) {
      setError("Write something for the voiceover first.");
      return;
    }

    setGenerating(true);
    setError(null);
    setStatus(`Generating with “${voice || defaultVoice}”…`);
    try {
      const result = await api.generateVoiceover({
        text: script,
        voice: voice.trim() || undefined,
        modelId,
        stability,
        similarityBoost: similarity,
        style,
        useVoiceSettings: useAccountSettings,
      });

      const asset = await importMediaPath(result.path);
      addAsset(asset);

      if (addToTimeline) {
        const audioTrackId =
          timeline.tracks.find((track) => track.type === "audio")?.id ?? "a1";
        addClipToTrack(audioTrackId, {
          assetId: asset.id,
          startTime: playheadPosition,
          duration: asset.duration > 0 ? asset.duration : 3,
          offset: 0,
          layer: 0,
          effects: [],
          opacity: 1,
          volume: 1,
          transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
          keyframes: {},
          speed: 1,
        });
      }

      setStatus(
        `Added “${asset.name}”${addToTimeline ? " to the audio track" : " to the media bin"} (voice: ${result.voiceName}).`,
      );
      setText("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setStatus(null);
    } finally {
      setGenerating(false);
    }
  };

  const selectedClip = selectedClipId
    ? timeline
        .tracks.flatMap((track) => track.clips)
        .find((clip) => clip.id === selectedClipId)
    : undefined;
  const selectedAsset = selectedClip
    ? mediaBin.find((asset) => asset.id === selectedClip.assetId)
    : undefined;

  const handlePickSamples = async () => {
    if (isTauri()) {
      try {
        const { open } = await import("@tauri-apps/plugin-dialog");
        const selected = await open({
          multiple: true,
          filters: [
            {
              name: "Audio samples",
              extensions: ["mp3", "wav", "m4a", "ogg", "flac", "webm", "aac"],
            },
            { name: "All files", extensions: ["*"] },
          ],
        });
        if (Array.isArray(selected)) {
          setSamplePaths(selected);
        } else if (typeof selected === "string") {
          setSamplePaths([selected]);
        }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    } else {
      sampleInputRef.current?.click();
    }
  };

  const handleSampleInput = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    setSamplePaths(files.map((file) => file.name));
  };

  const handleClone = async () => {
    if (!cloneName.trim()) {
      setError("Give the cloned voice a name.");
      return;
    }
    if (samplePaths.length === 0) {
      setError("Pick at least one audio sample.");
      return;
    }
    setCloning(true);
    setError(null);
    setCloneStatus("Cloning voice…");
    try {
      const cloned = await api.cloneElevenLabsVoice({
        name: cloneName.trim(),
        description: cloneDescription.trim() || undefined,
        samplePaths,
      });
      await loadVoices(true);
      setVoice(cloned.name);
      setCloneName("");
      setCloneDescription("");
      setSamplePaths([]);
      setCloneStatus(`Cloned “${cloned.name}”. It is ready to use.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setCloneStatus(null);
    } finally {
      setCloning(false);
    }
  };

  const handleDeleteVoice = async (entry: ElevenLabsVoice) => {
    setError(null);
    try {
      await api.deleteElevenLabsVoice(entry.voiceId);
      await loadVoices(true);
      setCloneStatus(`Deleted “${entry.name}”.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const handleReplaceVoice = async () => {
    if (!selectedClip || !selectedAsset?.path) {
      setError("Select a clip with audio first.");
      return;
    }
    setReplacing(true);
    setError(null);
    setReplaceStatus(`Replacing voice on “${selectedAsset.name}”…`);
    try {
      const result = await api.replaceClipVoice({
        sourcePath: selectedAsset.path,
        offset: selectedClip.offset,
        duration: selectedClip.duration,
        voice: voice.trim() || undefined,
        useVoiceSettings: useAccountSettings,
        stability,
        similarityBoost: similarity,
        style,
      });
      const asset = await importMediaPath(result.path);
      addAsset(asset);
      replaceClipVoice(selectedClip.id, {
        assetId: asset.id,
        voiceId: result.voiceId,
        voiceName: result.voiceName,
        duration: result.duration,
      });
      setReplaceStatus(
        `Replaced the selected clip's voice with “${result.voiceName}”. The original audio is muted.`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setReplaceStatus(null);
    } finally {
      setReplacing(false);
    }
  };

  const handleRestoreVoice = () => {
    if (!selectedClip) return;
    restoreClipVoice(selectedClip.id);
    setReplaceStatus("Restored the original clip audio.");
  };

  if (!enabled) {
    return (
      <div data-testid="voiceover-panel" className="flex flex-col h-full bg-[#121212] p-4 gap-3">
        <div className="flex items-center gap-2 text-[#ddd]">
          <AudioLines size={15} className="text-purple-400" />
          <h2 className="text-sm font-bold">Voiceovers</h2>
        </div>
        <p className="text-[11px] text-[#888] leading-relaxed">
          Generate narration with your own ElevenLabs voices. Enable it in Settings, paste your API
          key, and refer to voices by name — for example “Kevin”.
        </p>
        <button
          type="button"
          data-testid="voiceover-open-settings"
          onClick={onOpenSettings}
          className="self-start flex items-center gap-1.5 bg-[#1f1f1f] hover:bg-[#2a2a2a] border border-[#333] rounded px-2.5 py-1.5 text-[11px] text-[#ccc] transition"
        >
          <Settings size={12} />
          Open Settings
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid="voiceover-panel"
      className="flex flex-col h-full bg-[#121212] text-white overflow-hidden"
    >
      <div className="p-3 border-b border-[#222] space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AudioLines size={14} className="text-purple-400" />
            <h2 className="text-sm font-bold text-[#ddd]">Voiceovers</h2>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            title="Voiceover settings"
            aria-label="Voiceover settings"
            className="p-1 rounded text-[#777] hover:text-white hover:bg-[#222] transition"
          >
            <Settings size={13} />
          </button>
        </div>

        <div>
          <label
            htmlFor="voiceover-voice"
            className="block text-[10px] uppercase tracking-wide text-[#777] mb-1"
          >
            Voice
          </label>
          <div className="flex items-center gap-1.5">
            <input
              id="voiceover-voice"
              data-testid="voiceover-voice"
              type="text"
              list="voiceover-voice-options"
              value={voice}
              onChange={(event) => setVoice(event.target.value)}
              placeholder="Kevin"
              className="flex-1 min-w-0 bg-black border border-[#2a2a2a] rounded px-2 py-1.5 text-[11px] text-white placeholder:text-[#555] focus:outline-none focus:border-[#3a7a9a]"
            />
            <datalist id="voiceover-voice-options">
              {voices.map((entry) => (
                <option key={entry.voiceId} value={entry.name} />
              ))}
            </datalist>
            <button
              type="button"
              data-testid="voiceover-load-voices"
              onClick={() => void loadVoices(true)}
              disabled={loadingVoices}
              className="text-[10px] bg-[#1f1f1f] hover:bg-[#2a2a2a] border border-[#333] rounded px-2 py-1.5 text-[#bbb] disabled:opacity-50 transition whitespace-nowrap"
            >
              {loadingVoices ? "Loading…" : voices.length > 0 ? `${voices.length} voices` : "Load"}
            </button>
          </div>
          <p className="text-[9px] text-[#666] mt-1">
            Use the common name (“Kevin” matches “Kevin - Warm, Friendly”).
          </p>
          <p
            data-testid="voiceover-settings-source"
            className="text-[9px] text-[#555] mt-0.5 leading-snug"
          >
            {settingsNote}
          </p>
        </div>

        <div>
          <label
            htmlFor="voiceover-model"
            className="block text-[10px] uppercase tracking-wide text-[#777] mb-1"
          >
            Model
          </label>
          <select
            id="voiceover-model"
            value={modelId}
            onChange={(event) => setModelId(event.target.value)}
            className="w-full bg-black border border-[#2a2a2a] rounded px-2 py-1.5 text-[11px] text-white focus:outline-none focus:border-[#3a7a9a]"
          >
            {MODELS.map((model) => (
              <option key={model.id} value={model.id}>
                {model.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex-1 p-3 flex flex-col gap-2 min-h-0 overflow-y-auto">
        <details className="rounded border border-[#2a2a2a] bg-black/30 p-2">
          <summary className="flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-[#ccc]">
            <UserPlus size={12} />
            Clone a voice
          </summary>
          <div className="mt-2 space-y-2">
            <input
              aria-label="Clone voice name"
              data-testid="voice-clone-name"
              value={cloneName}
              onChange={(event) => setCloneName(event.target.value)}
              placeholder="Voice name"
              className="w-full rounded border border-[#2a2a2a] bg-black px-2 py-1.5 text-[11px] text-white placeholder:text-[#555] focus:border-[#3a7a9a] focus:outline-none"
            />
            <input
              aria-label="Clone voice description"
              data-testid="voice-clone-description"
              value={cloneDescription}
              onChange={(event) => setCloneDescription(event.target.value)}
              placeholder="Description (optional)"
              className="w-full rounded border border-[#2a2a2a] bg-black px-2 py-1.5 text-[11px] text-white placeholder:text-[#555] focus:border-[#3a7a9a] focus:outline-none"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="voice-clone-pick-samples"
                onClick={() => void handlePickSamples()}
                className="rounded border border-[#333] bg-[#1f1f1f] px-2 py-1 text-[10px] text-[#ccc] hover:bg-[#2a2a2a]"
              >
                Pick samples
              </button>
              <span className="text-[10px] text-[#777]">
                {samplePaths.length === 0
                  ? "No samples selected"
                  : `${samplePaths.length} sample${samplePaths.length === 1 ? "" : "s"} selected`}
              </span>
            </div>
            <input
              ref={sampleInputRef}
              type="file"
              multiple
              accept="audio/*"
              className="hidden"
              onChange={handleSampleInput}
            />
            <button
              type="button"
              data-testid="voice-clone-submit"
              onClick={() => void handleClone()}
              disabled={cloning}
              className="w-full rounded bg-[#5b4bdb] py-1.5 text-[11px] font-semibold text-white hover:bg-[#6a5ae8] disabled:opacity-50"
            >
              {cloning ? "Cloning…" : "Clone voice"}
            </button>
            {cloneStatus && (
              <p data-testid="voice-clone-status" className="text-[10px] text-emerald-400">
                {cloneStatus}
              </p>
            )}
          </div>
        </details>

        {voices.some((entry) => entry.category === "cloned") && (
          <div className="space-y-1 rounded border border-[#2a2a2a] bg-black/20 p-2">
            <p className="text-[9px] uppercase tracking-wide text-[#777]">Cloned voices</p>
            {voices
              .filter((entry) => entry.category === "cloned")
              .map((entry) => (
                <div
                  key={entry.voiceId}
                  className="flex items-center justify-between text-[10px] text-[#bbb]"
                >
                  <span className="truncate">{entry.name}</span>
                  <button
                    type="button"
                    aria-label={`Delete cloned voice ${entry.name}`}
                    onClick={() => void handleDeleteVoice(entry)}
                    className="text-red-300 hover:text-red-200"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              ))}
          </div>
        )}

        <div className="rounded border border-[#2a2a2a] bg-black/30 p-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] uppercase tracking-wide text-[#777]">
              Replace clip voice
            </span>
            {selectedClip?.voiceReplacement && (
              <span className="text-[9px] text-emerald-400">replaced</span>
            )}
          </div>
          {selectedClip && selectedAsset ? (
            <>
              <p className="mt-1 truncate text-[10px] text-[#888]">{selectedAsset.name}</p>
              <div className="mt-1.5 flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="voice-replace-submit"
                  onClick={() => void handleReplaceVoice()}
                  disabled={replacing}
                  className="flex-1 rounded bg-[#1a7a4a] px-2 py-1 text-[10px] font-semibold text-white hover:bg-[#21945a] disabled:opacity-50"
                >
                  {replacing ? "Replacing…" : "Replace with voice"}
                </button>
                {selectedClip.voiceReplacement && (
                  <button
                    type="button"
                    data-testid="voice-replace-restore"
                    onClick={handleRestoreVoice}
                    className="rounded border border-[#333] bg-[#1f1f1f] px-2 py-1 text-[10px] text-[#ccc] hover:bg-[#2a2a2a]"
                  >
                    Restore
                  </button>
                )}
              </div>
              <p className="mt-1 text-[9px] text-[#666]">
                {selectedClip.voiceReplacement ? "Voice replaced." : "Speech-to-speech keeps the timing aligned with the clip."}
              </p>
            </>
          ) : (
            <p className="mt-1 text-[10px] text-[#666]">
              Select a clip with audio to replace its voice.
            </p>
          )}
          {replaceStatus && (
            <p data-testid="voice-replace-status" className="mt-1 text-[10px] text-emerald-400">
              {replaceStatus}
            </p>
          )}
        </div>

        <label
          htmlFor="voiceover-script"
          className="text-[10px] uppercase tracking-wide text-[#777]"
        >
          Script
        </label>
        <textarea
          id="voiceover-script"
          data-testid="voiceover-script"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Type or paste the narration…"
          className="flex-1 min-h-[120px] resize-none bg-black border border-[#2a2a2a] rounded p-2 text-[11px] leading-relaxed text-white placeholder:text-[#555] focus:outline-none focus:border-[#3a7a9a]"
        />
        <p
          data-testid="voiceover-direction-hint"
          className="text-[9px] text-[#666] leading-snug"
        >
          {isV4
            ? "v4 has no Style slider: direct the read inline with tags — [whispers], [laughs], [sighs] — and let punctuation carry the pauses."
            : "Direct the read inline with tags — [whispers], [laughs], [sighs]. Punctuation carries pauses and breaths."}
        </p>
        <div className="flex items-center justify-between text-[10px] text-[#666]">
          <span>{text.trim().length} characters</span>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={addToTimeline}
              onChange={(event) => setAddToTimeline(event.target.checked)}
              className="accent-[#1a7a4a]"
            />
            Add to timeline
          </label>
        </div>

        <button
          type="button"
          data-testid="voiceover-generate"
          onClick={() => void handleGenerate()}
          disabled={generating || text.trim().length === 0}
          className="w-full flex items-center justify-center gap-1.5 bg-[#00c853] hover:bg-[#00e060] disabled:bg-[#2a2a2a] disabled:text-[#666] text-black text-xs font-bold py-2 rounded transition"
        >
          {generating ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />}
          {generating ? "Generating…" : "Generate voiceover"}
        </button>

        {error && (
          <p role="alert" data-testid="voiceover-error" className="text-[10px] text-red-400">
            {error}
          </p>
        )}
        {status && !error && (
          <p
            data-testid="voiceover-status"
            className="text-[10px] text-emerald-400 flex items-start gap-1"
          >
            <Sparkles size={10} className="mt-0.5 flex-shrink-0" />
            {status}
          </p>
        )}
      </div>
    </div>
  );
};
