import React, { useState, useEffect } from "react";
import { api } from "../services/api";

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: {
    ollamaUrl: string;
    model: string;
    falEnabled?: boolean;
    falModel?: string;
    falImageModel?: string;
    falEnhancePrompt?: boolean;
    falDefaultDuration?: number;
  };
  onSave: (settings: {
    ollamaUrl: string;
    model: string;
    falEnabled: boolean;
    falModel: string;
    falImageModel: string;
    falEnhancePrompt: boolean;
    falDefaultDuration: number;
  }) => void;
}

const FAL_VIDEO_MODELS = [
  { id: "fal-ai/luma-dream-machine", name: "Luma Dream Machine" },
  { id: "fal-ai/kling-video/v1/standard", name: "Kling Standard" },
  { id: "fal-ai/minimax/video-01", name: "MiniMax Video-01" },
  { id: "fal-ai/mochi-1", name: "Mochi 1" },
];

const FAL_IMAGE_MODELS = [
  { id: "fal-ai/flux/dev", name: "FLUX.1 [dev]" },
  { id: "fal-ai/flux-pro/v1.1", name: "FLUX Pro" },
  { id: "fal-ai/flux-realism", name: "FLUX Realism" },
  { id: "fal-ai/recraft-v3", name: "Recraft v3" },
];

const Toggle: React.FC<{ checked: boolean; onChange: () => void }> = ({ checked, onChange }) => (
  <button
    onClick={onChange}
    className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${
      checked ? "bg-blue-600" : "bg-gray-700"
    }`}
  >
    <span
      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition ${
        checked ? "translate-x-5" : "translate-x-1"
      }`}
    />
  </button>
);

interface FalSettingsSectionProps {
  enabled: boolean;
  setEnabled: (v: boolean) => void;
  model: string;
  setModel: (v: string) => void;
  imageModel: string;
  setImageModel: (v: string) => void;
  enhancePrompt: boolean;
  setEnhancePrompt: (v: boolean) => void;
  duration: number;
  setDuration: (v: number) => void;
  keyValue: string;
  setKeyValue: (v: string) => void;
  keyStored: boolean;
  onRemoveKey: () => void;
}

const FalSettingsSection: React.FC<FalSettingsSectionProps> = ({
  enabled,
  setEnabled,
  model,
  setModel,
  imageModel,
  setImageModel,
  enhancePrompt,
  setEnhancePrompt,
  duration,
  setDuration,
  keyValue,
  setKeyValue,
  keyStored,
  onRemoveKey,
}) => {
  return (
    <div className="border-t border-gray-800 pt-4">
      <div className="flex items-center justify-between mb-3">
        <span className="text-sm font-semibold text-white">fal.ai Generation</span>
        <Toggle checked={enabled} onChange={() => setEnabled(!enabled)} />
      </div>

      {enabled && (
        <div className="space-y-3">
          <div>
            <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">fal.ai API Key</label>
            {keyStored ? (
              <div className="flex items-center gap-2">
                <span className="text-xs text-green-400">API key stored securely</span>
                <button
                  onClick={onRemoveKey}
                  className="text-xs text-red-400 hover:text-red-300 underline"
                >
                  Remove
                </button>
              </div>
            ) : (
              <input
                type="password"
                value={keyValue}
                onChange={(e) => setKeyValue(e.target.value)}
                placeholder="Paste your fal.ai API key"
                className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition"
              />
            )}
          </div>

          <div>
            <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">Default Video Model</label>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition"
            >
              {FAL_VIDEO_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">Default Image Model</label>
            <select
              value={imageModel}
              onChange={(e) => setImageModel(e.target.value)}
              className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition"
            >
              {FAL_IMAGE_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between">
            <label className="text-xs text-gray-400 uppercase font-semibold">Enhance prompts with AI</label>
            <Toggle checked={enhancePrompt} onChange={() => setEnhancePrompt(!enhancePrompt)} />
          </div>

          <div>
            <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">Default Duration (seconds)</label>
            <input
              type="number"
              min={2}
              max={10}
              step={1}
              value={duration}
              onChange={(e) => setDuration(Math.max(2, Math.min(10, parseInt(e.target.value) || 5)))}
              className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition"
            />
          </div>
        </div>
      )}
    </div>
  );
};

export const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose, settings, onSave }) => {
  const [url, setUrl] = useState(settings.ollamaUrl);
  const [model, setModel] = useState(settings.model);
  const [falEnabled, setFalEnabled] = useState(settings.falEnabled ?? false);
  const [falModel, setFalModel] = useState(settings.falModel ?? "fal-ai/luma-dream-machine");
  const [falImageModel, setFalImageModel] = useState(settings.falImageModel ?? "fal-ai/flux/dev");
  const [falEnhancePrompt, setFalEnhancePrompt] = useState(settings.falEnhancePrompt ?? true);
  const [falDefaultDuration, setFalDefaultDuration] = useState(settings.falDefaultDuration ?? 5);
  const [falKey, setFalKey] = useState("");
  const [falKeyStored, setFalKeyStored] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setUrl(settings.ollamaUrl);
    setModel(settings.model);
    setFalEnabled(settings.falEnabled ?? false);
    setFalModel(settings.falModel ?? "fal-ai/luma-dream-machine");
    setFalImageModel(settings.falImageModel ?? "fal-ai/flux/dev");
    setFalEnhancePrompt(settings.falEnhancePrompt ?? true);
    setFalDefaultDuration(settings.falDefaultDuration ?? 5);
    setFalKey("");
    void api.getFalApiKey().then((key) => setFalKeyStored(!!key));
  }, [isOpen, settings]);

  if (!isOpen) return null;

  const handleSave = async () => {
    if (falKey.trim()) {
      await api.storeFalApiKey(falKey.trim());
      setFalKeyStored(true);
      setFalKey("");
    }
    onSave({
      ollamaUrl: url,
      model,
      falEnabled,
      falModel,
      falImageModel,
      falEnhancePrompt,
      falDefaultDuration,
    });
    onClose();
  };

  const handleRemoveKey = async () => {
    await api.deleteFalApiKey();
    setFalKeyStored(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm">
      <div className="bg-gray-900 border border-gray-800 p-6 rounded-xl w-[28rem] max-w-[92vw] shadow-2xl">
        <h2 className="text-xl font-bold mb-4">AI Director Settings</h2>

        <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
          <div>
            <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">Ollama Server URL</label>
            <input
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition"
            />
          </div>
          <div>
            <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">LLM Model</label>
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition"
            />
          </div>

          <FalSettingsSection
            enabled={falEnabled}
            setEnabled={setFalEnabled}
            model={falModel}
            setModel={setFalModel}
            imageModel={falImageModel}
            setImageModel={setFalImageModel}
            enhancePrompt={falEnhancePrompt}
            setEnhancePrompt={setFalEnhancePrompt}
            duration={falDefaultDuration}
            setDuration={setFalDefaultDuration}
            keyValue={falKey}
            setKeyValue={setFalKey}
            keyStored={falKeyStored}
            onRemoveKey={handleRemoveKey}
          />
        </div>

        <div className="mt-6 flex justify-end gap-3">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-400 hover:text-white transition">Cancel</button>
          <button
            onClick={handleSave}
            className="px-4 py-2 text-sm bg-blue-600 hover:bg-blue-700 rounded font-medium transition"
          >
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
};
