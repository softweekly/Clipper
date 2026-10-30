import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { AudioLines, Loader2, Settings, Sparkles, Wand2 } from "lucide-react";
import { api, type ElevenLabsVoice } from "../services/api";
import { importMediaPath } from "../services/mediaImport";
import { useProjectStore } from "../store/projectStore";

interface VoiceoverPanelProps {
  /** Whether ElevenLabs voiceovers are enabled in Settings. */
  enabled: boolean;
  defaultVoice: string;
  defaultModel: string;
  stability: number;
  similarity: number;
  style: number;
  /** True: let elevenlabs.io decide; false: send the sliders above. */
  useAccountSettings: boolean;
  onOpenSettings: () => void;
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

/**
 * ElevenLabs voiceover generator.
 *
 * Voices are addressed by their common name ("Kevin") because that is how people
 * talk about them; the backend resolves the name to the account's voice id.
 */
export const VoiceoverPanel: React.FC<VoiceoverPanelProps> = ({
  enabled,
  defaultVoice,
  defaultModel,
  stability,
  similarity,
  style,
  useAccountSettings,
  onOpenSettings,
}) => {
  const { timeline, playheadPosition, addAsset, addClipToTrack } = useProjectStore();
  const [text, setText] = useState("");
  const [voice, setVoice] = useState(defaultVoice);
  const [modelId, setModelId] = useState(defaultModel);
  const [voices, setVoices] = useState<ElevenLabsVoice[]>([]);
  const [loadingVoices, setLoadingVoices] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [addToTimeline, setAddToTimeline] = useState(true);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Keep the picker in sync with Settings when they change.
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

  // Pre-fetch the voice names so the datalist is useful without an extra click.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void api
      .getElevenLabsApiKey()
      .then((key) => {
        if (key && !cancelled) void loadVoices(false);
      })
      .catch(() => {
        // No key yet; the panel explains how to add one.
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, loadVoices]);

  // v4 moved style control into the script itself.
  const isV4 = defaultModel.trim().toLowerCase().startsWith("eleven_v4");

  // Surface which settings a generation will use, since the sliders in Settings
  // are ignored while the account's own settings are in charge.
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
        // When the account's settings are in charge the sliders are not sent at
        // all, so what the website stores is what you hear.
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

      <div className="flex-1 p-3 flex flex-col gap-2 min-h-0">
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
