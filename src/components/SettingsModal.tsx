import React, { useState, useEffect, useRef, useMemo } from "react";
import { api } from "../services/api";
import { Search, Check, ChevronDown } from "lucide-react";

export interface AiProviderConfig {
  provider: string;
  baseUrl: string;
  apiKey: string | null;
  model: string;
}

export interface AiSettings {
  provider: string;
  baseUrl: string;
  apiKey: string | null;
  model: string;
  ollamaUrl: string;
  falEnabled: boolean;
  falModel: string;
  falImageModel: string;
  falImageToVideoModel: string;
  falEnhancePrompt: boolean;
  falDefaultDuration: number;
}

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: Partial<AiSettings>;
  onSave: (settings: AiSettings) => void;
}

interface AiProviderOption {
  id: string;
  name: string;
  description: string;
  requiresApiKey: boolean;
  defaultBaseUrl: string;
  defaultModel: string;
  models: { id: string; name: string }[];
}

const AI_PROVIDERS: AiProviderOption[] = [
  {
    id: "ollama",
    name: "Ollama (local)",
    description: "Run models locally on your machine",
    requiresApiKey: false,
    defaultBaseUrl: "http://localhost:11434",
    defaultModel: "llama3.2",
    models: [
      { id: "llama3", name: "Llama 3" },
      { id: "llama3.1", name: "Llama 3.1" },
      { id: "llama3.2", name: "Llama 3.2" },
      { id: "mistral", name: "Mistral" },
      { id: "mixtral", name: "Mixtral" },
      { id: "qwen2.5", name: "Qwen 2.5" },
      { id: "phi4", name: "Phi-4" },
      { id: "deepseek-r1", name: "DeepSeek-R1" },
      { id: "gemma2", name: "Gemma 2" },
    ],
  },
  {
    id: "openai",
    name: "OpenAI",
    description: "Official OpenAI API",
    requiresApiKey: true,
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    models: [
      { id: "gpt-4o", name: "GPT-4o" },
      { id: "gpt-4o-mini", name: "GPT-4o mini" },
      { id: "o1", name: "o1" },
      { id: "o1-mini", name: "o1-mini" },
      { id: "o3-mini", name: "o3-mini" },
      { id: "gpt-4-turbo", name: "GPT-4 Turbo" },
      { id: "gpt-4", name: "GPT-4" },
      { id: "gpt-3.5-turbo", name: "GPT-3.5 Turbo" },
    ],
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    description: "Access many models through one API",
    requiresApiKey: true,
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
    models: [
      { id: "openai/gpt-4o", name: "OpenAI: GPT-4o" },
      { id: "openai/gpt-4o-mini", name: "OpenAI: GPT-4o mini" },
      { id: "anthropic/claude-3.5-sonnet", name: "Anthropic: Claude 3.5 Sonnet" },
      { id: "anthropic/claude-3.5-haiku", name: "Anthropic: Claude 3.5 Haiku" },
      { id: "google/gemini-1.5-pro", name: "Google: Gemini 1.5 Pro" },
      { id: "google/gemini-1.5-flash", name: "Google: Gemini 1.5 Flash" },
      { id: "meta-llama/llama-3.1-70b-instruct", name: "Meta: Llama 3.1 70B" },
      { id: "meta-llama/llama-3.1-405b-instruct", name: "Meta: Llama 3.1 405B" },
      { id: "mistralai/mistral-large", name: "Mistral: Mistral Large" },
      { id: "nousresearch/hermes-3-llama-3.1-405b", name: "Nous: Hermes 3 405B" },
      { id: "nvidia/llama-3.1-nemotron-super-49b-v1", name: "NVIDIA: Nemotron 3.5 Super 49B" },
      { id: "nvidia/llama-3.1-nemotron-nano-8b-v1", name: "NVIDIA: Nemotron 3.5 Nano 8B" },
      { id: "nvidia/llama-3.1-nemotron-70b-instruct", name: "NVIDIA: Nemotron 70B Instruct" },
      { id: "nvidia/llama-3.1-nemotron-ultra-253b-v1", name: "NVIDIA: Nemotron Ultra 253B" },
      { id: "deepseek/deepseek-r1", name: "DeepSeek: R1" },
      { id: "deepseek/deepseek-chat", name: "DeepSeek: Chat" },
    ],
  },
  {
    id: "anthropic",
    name: "Anthropic",
    description: "Claude models directly",
    requiresApiKey: true,
    defaultBaseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-3-5-sonnet-20241022",
    models: [
      { id: "claude-3-5-sonnet-20241022", name: "Claude 3.5 Sonnet" },
      { id: "claude-3-5-haiku-20241022", name: "Claude 3.5 Haiku" },
      { id: "claude-3-opus-20240229", name: "Claude 3 Opus" },
      { id: "claude-3-sonnet-20240229", name: "Claude 3 Sonnet" },
      { id: "claude-3-haiku-20240307", name: "Claude 3 Haiku" },
    ],
  },
  {
    id: "custom",
    name: "Custom (OpenAI-compatible)",
    description: "Any service with an OpenAI-compatible endpoint",
    requiresApiKey: true,
    defaultBaseUrl: "",
    defaultModel: "",
    models: [],
  },
];

const FAL_TEXT_TO_VIDEO_MODELS = [
  { id: "fal-ai/luma-dream-machine", name: "Luma Dream Machine" },
  { id: "fal-ai/kling-video/v1/standard", name: "Kling Standard" },
  { id: "fal-ai/minimax/video-01", name: "MiniMax Video-01" },
  { id: "fal-ai/mochi-1", name: "Mochi 1" },
];

const FAL_TEXT_TO_IMAGE_MODELS = [
  { id: "fal-ai/flux/dev", name: "FLUX.1 [dev]" },
  { id: "fal-ai/flux-pro/v1.1", name: "FLUX Pro" },
  { id: "fal-ai/flux-realism", name: "FLUX Realism" },
  { id: "fal-ai/recraft-v3", name: "Recraft v3" },
];

const FAL_IMAGE_TO_VIDEO_MODELS = [
  { id: "fal-ai/luma-dream-machine", name: "Luma Dream Machine" },
  { id: "fal-ai/kling-video/v1/standard", name: "Kling Standard" },
  { id: "fal-ai/minimax/video-01", name: "MiniMax Video-01" },
  { id: "fal-ai/mochi-1", name: "Mochi 1" },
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

const ModelSelect: React.FC<{
  label: string;
  value: string;
  options: { id: string; name: string }[];
  onChange: (v: string) => void;
}> = ({ label, value, options, onChange }) => (
  <div>
    <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">{label}</label>
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition"
    >
      {options.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name}
        </option>
      ))}
    </select>
  </div>
);

const SearchableSelect: React.FC<{
  label: string;
  value: string;
  options: { id: string; name: string }[];
  onChange: (v: string) => void;
  placeholder?: string;
}> = ({ label, value, options, onChange, placeholder = "Search models..." }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.id === value);
  const searchNotMatched = search.trim() && !options.some((o) => o.id.toLowerCase() === search.toLowerCase());
  const filtered = useMemo(() => {
    const term = search.toLowerCase();
    return options.filter(
      (o) =>
        o.name.toLowerCase().includes(term) || o.id.toLowerCase().includes(term),
    );
  }, [options, search]);

  useEffect(() => {
    if (!isOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [isOpen]);

  return (
    <div ref={containerRef} className="relative">
      <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">{label}</label>
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition flex items-center justify-between text-left"
      >
        <span className={selected || value ? "text-white" : "text-gray-500"}>
          {selected ? selected.name : value || placeholder}
        </span>
        <ChevronDown size={14} className="text-gray-500 flex-shrink-0" />
      </button>
      {isOpen && (
        <div className="absolute z-50 w-full mt-1 bg-[#0f0f0f] border border-gray-700 rounded shadow-lg max-h-60 flex flex-col">
          <div className="p-2 border-b border-gray-800">
            <div className="relative">
              <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && search.trim() && !options.some((o) => o.id.toLowerCase() === search.toLowerCase())) {
                    onChange(search.trim());
                    setIsOpen(false);
                    setSearch("");
                  }
                }}
                placeholder={placeholder}
                className="w-full bg-black border border-gray-700 rounded pl-7 pr-2 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500"
                autoFocus
              />
            </div>
          </div>
          <div className="overflow-y-auto flex-1 p-1">
            {filtered.length === 0 && !searchNotMatched ? (
              <div className="px-3 py-2 text-xs text-gray-500">No models found</div>
            ) : (
              <>
                {filtered.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => {
                      onChange(o.id);
                      setIsOpen(false);
                      setSearch("");
                    }}
                    className={`w-full text-left px-3 py-1.5 text-xs rounded flex items-center justify-between ${
                      o.id === value ? "bg-blue-600/20 text-blue-300" : "text-gray-300 hover:bg-gray-800"
                    }`}
                  >
                    {o.name}
                    {o.id === value && <Check size={12} className="text-blue-400" />}
                  </button>
                ))}
                {searchNotMatched && (
                  <button
                    type="button"
                    onClick={() => {
                      onChange(search.trim());
                      setIsOpen(false);
                      setSearch("");
                    }}
                    className="w-full text-left px-3 py-1.5 text-xs rounded text-blue-300 hover:bg-gray-800 border-t border-gray-800 mt-1 pt-2"
                  >
                    Use custom model ID: <span className="font-mono text-white">{search.trim()}</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

interface ProviderSectionProps {
  providerId: string;
  setProviderId: (v: string) => void;
  baseUrl: string;
  setBaseUrl: (v: string) => void;
  apiKeyValue: string;
  setApiKeyValue: (v: string) => void;
  apiKeyStored: boolean;
  onRemoveApiKey: () => void;
  model: string;
  setModel: (v: string) => void;
}

const ProviderSection: React.FC<ProviderSectionProps> = ({
  providerId,
  setProviderId,
  baseUrl,
  setBaseUrl,
  apiKeyValue,
  setApiKeyValue,
  apiKeyStored,
  onRemoveApiKey,
  model,
  setModel,
}) => {
  const provider = AI_PROVIDERS.find((p) => p.id === providerId) ?? AI_PROVIDERS[0];
  const [providerOpen, setProviderOpen] = useState(false);
  const providerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!providerOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (providerRef.current && !providerRef.current.contains(e.target as Node)) {
        setProviderOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [providerOpen]);

  const handleProviderChange = (id: string) => {
    setProviderId(id);
    setProviderOpen(false);
    const next = AI_PROVIDERS.find((p) => p.id === id);
    if (next) {
      setBaseUrl(next.defaultBaseUrl);
      setModel(next.defaultModel);
    }
  };

  return (
    <div className="border-t border-gray-800 pt-4">
      <div className="flex items-center justify-between mb-3">
        <span className="text-sm font-semibold text-white">AI Provider</span>
      </div>

      <div className="space-y-3">
        {/* Provider picker */}
        <div ref={providerRef} className="relative">
          <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">Provider</label>
          <button
            type="button"
            onClick={() => setProviderOpen((v) => !v)}
            className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition flex items-center justify-between text-left"
          >
            <div>
              <div className="text-white">{provider.name}</div>
              <div className="text-[10px] text-gray-500">{provider.description}</div>
            </div>
            <ChevronDown size={14} className="text-gray-500 flex-shrink-0" />
          </button>
          {providerOpen && (
            <div className="absolute z-50 w-full mt-1 bg-[#0f0f0f] border border-gray-700 rounded shadow-lg max-h-60 overflow-y-auto p-1">
              {AI_PROVIDERS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleProviderChange(p.id)}
                  className={`w-full text-left px-3 py-2 text-xs rounded flex items-center justify-between ${
                    p.id === providerId ? "bg-blue-600/20 text-blue-300" : "text-gray-300 hover:bg-gray-800"
                  }`}
                >
                  <div>
                    <div>{p.name}</div>
                    <div className="text-[10px] text-gray-500">{p.description}</div>
                  </div>
                  {p.id === providerId && <Check size={12} className="text-blue-400" />}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Base URL */}
        <div>
          <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">Base URL</label>
          <input
            type="text"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder={provider.id === "custom" ? "https://your-api.com/v1" : provider.defaultBaseUrl}
            className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition"
          />
        </div>

        {/* API Key */}
        {provider.requiresApiKey && (
          <div>
            <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">
              {provider.id === "openrouter" ? "OpenRouter API Key" : "API Key"}
            </label>
            {apiKeyStored ? (
              <div className="flex items-center gap-2">
                <span className="text-xs text-green-400">API key stored securely</span>
                <button
                  onClick={onRemoveApiKey}
                  className="text-xs text-red-400 hover:text-red-300 underline"
                >
                  Remove
                </button>
              </div>
            ) : (
              <input
                type="password"
                value={apiKeyValue}
                onChange={(e) => setApiKeyValue(e.target.value)}
                placeholder={`Paste your ${provider.name} API key`}
                className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition"
              />
            )}
          </div>
        )}

        {/* Model picker */}
        {provider.models.length > 0 ? (
          <SearchableSelect
            label="Model"
            value={model}
            options={provider.models}
            onChange={setModel}
            placeholder="Search models..."
          />
        ) : (
          <div>
            <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">Model</label>
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="Enter model ID"
              className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition"
            />
          </div>
        )}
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

          <ModelSelect
            label="Text-to-Video Model"
            value={model}
            options={FAL_TEXT_TO_VIDEO_MODELS}
            onChange={setModel}
          />
          <ModelSelect
            label="Text-to-Photo Model"
            value={imageModel}
            options={FAL_TEXT_TO_IMAGE_MODELS}
            onChange={setImageModel}
          />
          <ModelSelect
            label="Image-to-Video Model"
            value={imageToVideoModel}
            options={FAL_IMAGE_TO_VIDEO_MODELS}
            onChange={setImageToVideoModel}
          />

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
  const [providerId, setProviderId] = useState(settings.provider ?? "ollama");
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl ?? "http://localhost:11434");
  const [apiKey, setApiKey] = useState("");
  const [apiKeyStored, setApiKeyStored] = useState(false);
  const [model, setModel] = useState(settings.model ?? "llama3.2");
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
    const savedProvider = settings.provider ?? "ollama";
    setProviderId(savedProvider);
    const provider = AI_PROVIDERS.find((p) => p.id === savedProvider);
    setBaseUrl(settings.baseUrl ?? provider?.defaultBaseUrl ?? "http://localhost:11434");
    setApiKey("");
    setApiKeyStored(false);
    setModel(settings.model ?? provider?.defaultModel ?? "llama3.2");
    setFalEnabled(settings.falEnabled ?? false);
    setFalModel(settings.falModel ?? "fal-ai/luma-dream-machine");
    setFalImageModel(settings.falImageModel ?? "fal-ai/flux/dev");
    setFalImageToVideoModel(settings.falImageToVideoModel ?? "fal-ai/luma-dream-machine");
    setFalEnhancePrompt(settings.falEnhancePrompt ?? true);
    setFalDefaultDuration(settings.falDefaultDuration ?? 5);
    setFalKey("");
    void api.getFalApiKey().then((key) => setFalKeyStored(!!key)).catch(() => setFalKeyStored(false));
    void api.getAiProviderApiKey().then((key) => setApiKeyStored(!!key)).catch(() => setApiKeyStored(false));
  }, [isOpen, settings]);

  if (!isOpen) return null;

  const handleSave = async () => {
    const finalModel = model.trim();
    try {
      if (apiKey.trim()) {
        await api.storeAiProviderApiKey(apiKey.trim());
      }
      if (falKey.trim()) {
        await api.storeFalApiKey(falKey.trim());
      }
      await api.setAiProviderConfig({
        provider: providerId,
        baseUrl,
        apiKey: apiKeyStored || apiKey ? apiKey || null : null,
        model: finalModel,
      });
    } catch (e) {
      // Backend commands may not exist; persist to localStorage as fallback.
      console.warn("Backend settings store unavailable, using localStorage fallback", e);
    }

    const next: AiSettings = {
      provider: providerId,
      baseUrl,
      apiKey: apiKeyStored ? "" : apiKey || null,
      model: finalModel,
      ollamaUrl: providerId === "ollama" ? baseUrl : settings.ollamaUrl ?? "http://localhost:11434",
      falEnabled,
      falModel,
      falImageModel,
      falImageToVideoModel,
      falEnhancePrompt,
      falDefaultDuration,
    };
    try {
      localStorage.setItem("clipper-ai-settings", JSON.stringify(next));
    } catch {
      // Ignore storage errors.
    }
    onSave(next);
    onClose();
  };

  const handleRemoveApiKey = async () => {
    await api.deleteAiProviderApiKey();
    setApiKeyStored(false);
  };

  const handleRemoveFalKey = async () => {
    await api.deleteFalApiKey();
    setFalKeyStored(false);
  };

  return (
    <div
      data-hotkeys-disabled
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm"
    >
      <div data-testid="settings-modal" className="bg-gray-900 border border-gray-800 p-6 rounded-xl w-[32rem] max-w-[92vw] shadow-2xl">
        <h2 className="text-xl font-bold mb-4">AI Director Settings</h2>

        <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
          <ProviderSection
            providerId={providerId}
            setProviderId={setProviderId}
            baseUrl={baseUrl}
            setBaseUrl={setBaseUrl}
            apiKeyValue={apiKey}
            setApiKeyValue={setApiKey}
            apiKeyStored={apiKeyStored}
            onRemoveApiKey={handleRemoveApiKey}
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
