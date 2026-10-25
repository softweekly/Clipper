import React, { useState, useEffect } from "react";
import { api } from "../services/api";

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: {
    provider: "ollama" | "openai";
    ollamaUrl: string;
    openAiBaseUrl: string;
    openAiApiKey: string | null;
    model: string;
    falEnabled?: boolean;
    falModel?: string;
    falImageModel?: string;
    falImageToVideoModel?: string;
    falEnhancePrompt?: boolean;
    falDefaultDuration?: number;
  };
  onSave: (settings: {
    provider: "ollama" | "openai";
    ollamaUrl: string;
    openAiBaseUrl: string;
    openAiApiKey: string | null;
    model: string;
    falEnabled: boolean;
    falModel: string;
    falImageModel: string;
    falImageToVideoModel: string;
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

interface ProviderSectionProps {
  provider: "ollama" | "openai";
  setProvider: (v: "ollama" | "openai") => void;
  ollamaUrl: string;
  setOllamaUrl: (v: string) => void;
  openAiBaseUrl: string;
  setOpenAiBaseUrl: (v: string) => void;
  openAiKeyValue: string;
  setOpenAiKeyValue: (v: string) => void;
  openAiKeyStored: boolean;
  onRemoveOpenAiKey: () => void;
  model: string;
  setModel: (v: string) => void;
}

const ProviderSection: React.FC<ProviderSectionProps> = ({
  provider,
  setProvider,
  ollamaUrl,
  setOllamaUrl,
  openAiBaseUrl,
  setOpenAiBaseUrl,
  openAiKeyValue,
  setOpenAiKeyValue,
  openAiKeyStored,
  onRemoveOpenAiKey,
  model,
  setModel,
}) => {
  return (
    <div className="border-t border-gray-800 pt-4">
      <div className="flex items-center justify-between mb-3">
        <span className="text-sm font-semibold text-white">AI Provider</span>
        <select
          value={provider}
          onChange={(e) => setProvider(e.target.value as "ollama" | "openai")}
          className="bg-black border border-gray-700 rounded px-2 py-1 text-sm focus:outline-none focus:border-blue-500 transition"
        >
          <option value="ollama">Ollama (local)</option>
          <option value="openai">OpenAI-compatible</option>
        </select>
      </div>

      <div className="space-y-3">
        {provider === "ollama" ? (
          <div>
            <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">Ollama Server URL</label>
            <input
              type="text"
              value={ollamaUrl}
              onChange={(e) => setOllamaUrl(e.target.value)}
              placeholder="http://localhost:11434"
              className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition"
            />
          </div>
        ) : (
          <>
            <div>
              <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">Base URL</label>
              <input
                type="text"
                value={openAiBaseUrl}
                onChange={(e) => setOpenAiBaseUrl(e.target.value)}
                placeholder="https://api.openai.com/v1"
                className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition"
              />
            </div>
            <div>
              <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">API Key</label>
              {openAiKeyStored ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-green-400">API key stored securely</span>
                  <button
                    onClick={onRemoveOpenAiKey}
                    className="text-xs text-red-400 hover:text-red-300 underline"
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <input
                  type="password"
                  value={openAiKeyValue}
                  onChange={(e) => setOpenAiKeyValue(e.target.value)}
                  placeholder="Paste your API key"
                  className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition"
                />
              )}
            </div>
          </>
        )}
        <div>
          <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">Model</label>
          <input
            type="text"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder={provider === "ollama" ? "llama3" : "gpt-4o-mini"}
            className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition"
          />
        </div>
      </div>
    </div>
  );
};

interface FalSettingsSectionProps {
  enabled: boolean;
  setEnabled: (v: boolean) => void;
  model: string;
  setModel: (v: string) => void;
  imageModel: string;
  setImageModel: (v: string) => void;
  imageToVideoModel: string;
  setImageToVideoModel: (v: string) => void;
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
  imageToVideoModel,
  setImageToVideoModel,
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

          <div>
            <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">Image-to-Video Model</label>
            <select
              value={imageToVideoModel}
              onChange={(e) => setImageToVideoModel(e.target.value)}
              className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition"
            >
              {FAL_VIDEO_MODELS.map((m) => (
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
  const [provider, setProvider] = useState<"ollama" | "openai">(settings.provider ?? "ollama");
  const [ollamaUrl, setOllamaUrl] = useState(settings.ollamaUrl);
  const [openAiBaseUrl, setOpenAiBaseUrl] = useState(settings.openAiBaseUrl ?? "https://api.openai.com/v1");
  const [openAiKey, setOpenAiKey] = useState("");
  const [openAiKeyStored, setOpenAiKeyStored] = useState(false);
  const [model, setModel] = useState(settings.model);
  const [falEnabled, setFalEnabled] = useState(settings.falEnabled ?? false);
  const [falModel, setFalModel] = useState(settings.falModel ?? "fal-ai/luma-dream-machine");
  const [falImageModel, setFalImageModel] = useState(settings.falImageModel ?? "fal-ai/flux/dev");
  const [falImageToVideoModel, setFalImageToVideoModel] = useState(settings.falImageToVideoModel ?? "fal-ai/luma-dream-machine");
  const [falEnhancePrompt, setFalEnhancePrompt] = useState(settings.falEnhancePrompt ?? true);
  const [falDefaultDuration, setFalDefaultDuration] = useState(settings.falDefaultDuration ?? 5);
  const [falKey, setFalKey] = useState("");
  const [falKeyStored, setFalKeyStored] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setProvider(settings.provider ?? "ollama");
    setOllamaUrl(settings.ollamaUrl);
    setOpenAiBaseUrl(settings.openAiBaseUrl ?? "https://api.openai.com/v1");
    setOpenAiKey("");
    setOpenAiKeyStored(false);
    setModel(settings.model);
    setFalEnabled(settings.falEnabled ?? false);
    setFalModel(settings.falModel ?? "fal-ai/luma-dream-machine");
    setFalImageModel(settings.falImageModel ?? "fal-ai/flux/dev");
    setFalImageToVideoModel(settings.falImageToVideoModel ?? "fal-ai/luma-dream-machine");
    setFalEnhancePrompt(settings.falEnhancePrompt ?? true);
    setFalDefaultDuration(settings.falDefaultDuration ?? 5);
    setFalKey("");
    void api.getFalApiKey().then((key) => setFalKeyStored(!!key));
    void api.getAiProviderApiKey().then((key) => setOpenAiKeyStored(!!key));
  }, [isOpen, settings]);

  if (!isOpen) return null;

  const handleSave = async () => {
    if (openAiKey.trim()) {
      await api.storeAiProviderApiKey(openAiKey.trim());
      setOpenAiKeyStored(true);
      setOpenAiKey("");
    }
    if (falKey.trim()) {
      await api.storeFalApiKey(falKey.trim());
      setFalKeyStored(true);
      setFalKey("");
    }
    await api.setAiProviderConfig({
      provider,
      baseUrl: provider === "ollama" ? ollamaUrl : openAiBaseUrl,
      apiKey: openAiKeyStored || openAiKey ? openAiKey || null : null,
      model,
    });
    onSave({
      provider,
      ollamaUrl,
      openAiBaseUrl,
      openAiApiKey: openAiKeyStored ? "" : openAiKey || null,
      model,
      falEnabled,
      falModel,
      falImageModel,
      falImageToVideoModel,
      falEnhancePrompt,
      falDefaultDuration,
    });
    onClose();
  };

  const handleRemoveOpenAiKey = async () => {
    await api.deleteAiProviderApiKey();
    setOpenAiKeyStored(false);
  };

  const handleRemoveFalKey = async () => {
    await api.deleteFalApiKey();
    setFalKeyStored(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm">
      <div className="bg-gray-900 border border-gray-800 p-6 rounded-xl w-[28rem] max-w-[92vw] shadow-2xl">
        <h2 className="text-xl font-bold mb-4">AI Director Settings</h2>

        <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
          <ProviderSection
            provider={provider}
            setProvider={setProvider}
            ollamaUrl={ollamaUrl}
            setOllamaUrl={setOllamaUrl}
            openAiBaseUrl={openAiBaseUrl}
            setOpenAiBaseUrl={setOpenAiBaseUrl}
            openAiKeyValue={openAiKey}
            setOpenAiKeyValue={setOpenAiKey}
            openAiKeyStored={openAiKeyStored}
            onRemoveOpenAiKey={handleRemoveOpenAiKey}
            model={model}
            setModel={setModel}
          />

          <FalSettingsSection
            enabled={falEnabled}
            setEnabled={setFalEnabled}
            model={falModel}
            setModel={setFalModel}
            imageModel={falImageModel}
            setImageModel={setFalImageModel}
            imageToVideoModel={falImageToVideoModel}
            setImageToVideoModel={setFalImageToVideoModel}
            enhancePrompt={falEnhancePrompt}
            setEnhancePrompt={setFalEnhancePrompt}
            duration={falDefaultDuration}
            setDuration={setFalDefaultDuration}
            keyValue={falKey}
            setKeyValue={setFalKey}
            keyStored={falKeyStored}
            onRemoveKey={handleRemoveFalKey}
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
