import React, { useState, useEffect, useRef, useMemo } from "react";
import { api, type ElevenLabsVoice } from "../services/api";
import { Search, Check, ChevronDown } from "lucide-react";
import {
  FAL_IMAGE_TO_VIDEO_EXAMPLES,
  FAL_TEXT_TO_IMAGE_EXAMPLES,
  FAL_TEXT_TO_VIDEO_EXAMPLES,
  FAL_UPSCALE_EXAMPLES,
  isLikelyFalModelId,
  normalizeFalModelId,
  type FalModelOption,
} from "../lib/falModels";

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
/** a fal model id for neural upscaling (blank = fal-ai/topaz/upscale/video). */
  falUpscaleModel: string;
  falEnhancePrompt: boolean;
  falDefaultDuration: number;
  elevenLabsEnabled: boolean;
  /** Default voice, addressed by common name (e.g. "Kevin"). */
  elevenLabsVoice: string;
  elevenLabsModel: string;
  elevenLabsStability: number;
  elevenLabsSimilarity: number;
  elevenLabsStyle: number;
  /** Use per-voice settings saved on elevenlabs.io instead of the sliders. */
  elevenLabsUseAccountSettings: boolean;
  headlessBackendEnabled: boolean;
  headlessBackendUrl: string;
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

const ELEVENLABS_MODELS = [
  { id: "eleven_v4", name: "v4 (most expressive, tags in script)" },
  { id: "eleven_v4_turbo", name: "v4 Turbo (expressive, low latency)" },
  { id: "eleven_v3", name: "v3 (expressive, style slider)" },
  { id: "eleven_multilingual_v2", name: "Multilingual v2 (best quality)" },
  { id: "eleven_turbo_v2_5", name: "Turbo v2.5 (fast, low latency)" },
  { id: "eleven_flash_v2_5", name: "Flash v2.5 (fastest)" },
  { id: "eleven_monolingual_v1", name: "Monolingual v1 (English legacy)" },
];

const Toggle: React.FC<{ checked: boolean; onChange: () => void; testId?: string }> = ({
  checked,
  onChange,
  testId,
}) => (
  <button
    type="button"
    data-testid={testId}
    aria-pressed={checked}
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

/**
 * A free-text endpoint id with the curated shortcuts as suggestions.
 *
 * fal renames and retires endpoints constantly, so a fixed <select> is guaranteed
 * to go stale — the field has to accept whatever id the user copied.
 */
const FalModelField: React.FC<{
  label: string;
  value: string;
  onChange: (value: string) => void;
  examples: FalModelOption[];
  testId: string;
}> = ({ label, value, onChange, examples, testId }) => {
  const listId = `${testId}-options`;
  const looksValid = isLikelyFalModelId(value);

  return (
    <div>
      <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">{label}</label>
      <input
        type="text"
        data-testid={testId}
        list={listId}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={() => onChange(normalizeFalModelId(value))}
        placeholder="fal-ai/flux/dev"
        spellCheck={false}
        className={`w-full bg-black border rounded px-3 py-2 text-sm font-mono focus:outline-none transition ${
          looksValid ? "border-gray-700 focus:border-blue-500" : "border-yellow-700/70 focus:border-yellow-500"
        }`}
      />
      <datalist id={listId}>
        {examples.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </datalist>
      <p className={`mt-1 text-[10px] leading-snug ${looksValid ? "text-gray-500" : "text-yellow-500/90"}`}>
        {looksValid
          ? "Enter any endpoint id, or paste the model page URL."
          : "Invalid endpoint id. Copy one from fal.ai/models."}
      </p>
    </div>
  );
};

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
  // Ollama's own list, so a locally pulled model (a "V4", say) is selectable
  // instead of only what this build was released with.
  const [liveOllamaModels, setLiveOllamaModels] = useState<{ id: string; name: string }[] | null>(
    null,
  );

  useEffect(() => {
    if (providerId !== "ollama") {
      setLiveOllamaModels(null);
      return;
    }
    let cancelled = false;
    void api
      .listOllamaModels(baseUrl || "http://localhost:11434")
      .then((names) => {
        if (cancelled) return;
        setLiveOllamaModels(names.map((name) => ({ id: name, name })));
      })
      .catch(() => {
        // Server unreachable: keep the built-in suggestions as a fallback.
        if (!cancelled) setLiveOllamaModels(null);
      });
    return () => {
      cancelled = true;
    };
  }, [providerId, baseUrl]);

  const modelOptions =
    liveOllamaModels && liveOllamaModels.length > 0 ? liveOllamaModels : provider.models;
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
        {modelOptions.length > 0 ? (
          <SearchableSelect
            label="Model"
            value={model}
            options={modelOptions}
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
  upscaleModel: string;
  setUpscaleModel: (v: string) => void;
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
  upscaleModel,
  setUpscaleModel,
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
        <Toggle checked={enabled} onChange={() => setEnabled(!enabled)} testId="fal-enabled" />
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
            <span className="text-xs text-gray-400 uppercase font-semibold">Models</span>
            <p className="text-[10px] text-gray-500 leading-snug">
              fal retires and renames endpoints often, so these are free text. The
              suggestions are shortcuts, not the catalogue — copy the id you want
              from fal.ai/models.
            </p>
          </div>
          <FalModelField
            label="Text-to-Video Model"
            value={model}
            onChange={setModel}
            examples={FAL_TEXT_TO_VIDEO_EXAMPLES}
            testId="fal-t2v-model"
          />
          <FalModelField
            label="Text-to-Photo Model"
            value={imageModel}
            onChange={setImageModel}
            examples={FAL_TEXT_TO_IMAGE_EXAMPLES}
            testId="fal-t2i-model"
          />
          <FalModelField
            label="Image-to-Video Model"
            value={imageToVideoModel}
            onChange={setImageToVideoModel}
            examples={FAL_IMAGE_TO_VIDEO_EXAMPLES}
            testId="fal-i2v-model"
          />
          <FalModelField
            label="Upscale Model"
            value={upscaleModel}
            onChange={setUpscaleModel}
            examples={FAL_UPSCALE_EXAMPLES}
            testId="fal-upscale-model"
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

interface VoiceoverSettingsSectionProps {
  enabled: boolean;
  setEnabled: (value: boolean) => void;
  voice: string;
  setVoice: (value: string) => void;
  modelId: string;
  setModelId: (value: string) => void;
  stability: number;
  setStability: (value: number) => void;
  similarity: number;
  setSimilarity: (value: number) => void;
  style: number;
  setStyle: (value: number) => void;
  keyValue: string;
  setKeyValue: (value: string) => void;
  keyStored: boolean;
  onRemoveKey: () => void;
  voices: ElevenLabsVoice[];
  loadingVoices: boolean;
  onLoadVoices: () => void;
  error: string | null;
}

const PercentSlider: React.FC<{
  label: string;
  value: number;
  onChange: (value: number) => void;
  hint?: string;
}> = ({ label, value, onChange, hint }) => (
  <div>
    <div className="flex items-center justify-between mb-1">
      <label className="text-xs text-gray-400 uppercase font-semibold">{label}</label>
      <span className="text-[10px] font-mono text-gray-500">{Math.round(value * 100)}%</span>
    </div>
    <input
      type="range"
      min={0}
      max={1}
      step={0.05}
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
      className="w-full h-1.5 bg-gray-800 rounded-lg appearance-none cursor-pointer accent-blue-500"
    />
    {hint && <p className="text-[10px] text-gray-500 mt-0.5">{hint}</p>}
  </div>
);

const VoiceoverSettingsSection: React.FC<VoiceoverSettingsSectionProps> = ({
  enabled,
  setEnabled,
  voice,
  setVoice,
  modelId,
  setModelId,
  stability,
  setStability,
  similarity,
  setSimilarity,
  style,
  setStyle,
  keyValue,
  setKeyValue,
  keyStored,
  onRemoveKey,
  voices,
  loadingVoices,
  onLoadVoices,
  error,
}) => {
  return (
    <div className="border-t border-gray-800 pt-4" data-testid="voiceover-settings">
      <div className="flex items-center justify-between mb-3">
        <div>
          <span className="text-sm font-semibold text-white">Voiceovers (ElevenLabs)</span>
<p className="text-[10px] text-gray-500">
            Generate narration with any voice on your account — refer to it by name.
</p>
        </div>
        <Toggle checked={enabled} onChange={() => setEnabled(!enabled)} testId="elevenlabs-toggle" />
      </div>

      {enabled && (
        <div className="space-y-3">
          <div>
            <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">
              ElevenLabs API Key
            </label>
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
                data-testid="elevenlabs-key-input"
                type="password"
                value={keyValue}
                onChange={(event) => setKeyValue(event.target.value)}
                placeholder="Paste your ElevenLabs API key"
                className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition"
              />
            )}
            <p className="text-[10px] text-gray-500 mt-1">
              Created at elevenlabs.io → Profile → API keys. Stored in your OS credential manager.
            </p>
          </div>

          <div>
            <label className="block text-xs text-gray-400 mb-1 uppercase font-semibold">
              Default voice
            </label>
            <div className="flex items-center gap-2">
              <input
                data-testid="elevenlabs-voice-input"
                type="text"
                list="clipper-elevenlabs-voices"
                value={voice}
                onChange={(event) => setVoice(event.target.value)}
                placeholder="Kevin"
                className="flex-1 bg-black border border-gray-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition"
              />
              <button
                onClick={onLoadVoices}
                disabled={loadingVoices}
                className="text-xs bg-gray-800 hover:bg-gray-700 disabled:opacity-50 rounded px-2 py-2 whitespace-nowrap transition"
              >
                {loadingVoices ? "Loading…" : "Load voices"}
              </button>
            </div>
            <datalist id="clipper-elevenlabs-voices">
              {voices.map((entry) => (
                <option key={entry.voiceId} value={entry.name} />
              ))}
            </datalist>
<p className="text-[10px] text-gray-500 mt-1">
              Use the voice’s common name — “Kevin” matches “Kevin - Warm, Friendly”. A voice id
              also works.
</p>
            {error && (
              <p role="alert" className="text-[10px] text-red-400 mt-1">
                {error}
              </p>
            )}
          </div>

          <ModelSelect
            label="Voice model"
            value={modelId}
            options={ELEVENLABS_MODELS}
            onChange={setModelId}
          />

          <PercentSlider
            label="Stability"
            value={stability}
            onChange={setStability}
            hint="Lower is more expressive, higher is more consistent."
          />
          <PercentSlider
            label="Similarity"
            value={similarity}
            onChange={setSimilarity}
            hint="How closely to match the original voice."
          />
          <PercentSlider
            label="Style exaggeration"
            value={style}
            onChange={setStyle}
            hint="Adds emphasis, at the cost of latency."
          />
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
  const [falUpscaleModelId, setFalUpscaleModelId] = useState(
    settings.falUpscaleModel ?? "fal-ai/topaz/upscale/video",
  );
  const [falEnhancePrompt, setFalEnhancePrompt] = useState(settings.falEnhancePrompt ?? true);
  const [falDefaultDuration, setFalDefaultDuration] = useState(settings.falDefaultDuration ?? 5);
  const [falKey, setFalKey] = useState("");
  const [falKeyStored, setFalKeyStored] = useState(false);
  const [elEnabled, setElEnabled] = useState(settings.elevenLabsEnabled ?? false);
  const [elVoice, setElVoice] = useState(settings.elevenLabsVoice ?? "Rachel");
  const [elModelId, setElModelId] = useState(
    settings.elevenLabsModel ?? "eleven_multilingual_v2",
  );
  const [elStability, setElStability] = useState(settings.elevenLabsStability ?? 0.5);
  const [elSimilarity, setElSimilarity] = useState(settings.elevenLabsSimilarity ?? 0.75);
  const [elStyle, setElStyle] = useState(settings.elevenLabsStyle ?? 0);
  const [elUseAccountSettings, setElUseAccountSettings] = useState(
    settings.elevenLabsUseAccountSettings ?? true,
  );
  const [elKey, setElKey] = useState("");
  const [elKeyStored, setElKeyStored] = useState(false);
  const [headlessEnabled, setHeadlessEnabled] = useState(settings.headlessBackendEnabled ?? false);
  const [headlessUrl, setHeadlessUrl] = useState(settings.headlessBackendUrl ?? "http://127.0.0.1:8000");
  const [elVoices, setElVoices] = useState<ElevenLabsVoice[]>([]);
  const [elVoicesLoading, setElVoicesLoading] = useState(false);
  const [elError, setElError] = useState<string | null>(null);
  const [folders, setFolders] = useState<{ mediaPool: string; exports: string } | null>(null);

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
    setElEnabled(settings.elevenLabsEnabled ?? false);
    setElVoice(settings.elevenLabsVoice ?? "Rachel");
    setElModelId(settings.elevenLabsModel ?? "eleven_multilingual_v2");
    setElStability(settings.elevenLabsStability ?? 0.5);
    setElSimilarity(settings.elevenLabsSimilarity ?? 0.75);
    setElStyle(settings.elevenLabsStyle ?? 0);
    setElUseAccountSettings(settings.elevenLabsUseAccountSettings ?? true);
    setElKey("");
    setHeadlessEnabled(settings.headlessBackendEnabled ?? false);
    setHeadlessUrl(settings.headlessBackendUrl ?? "http://127.0.0.1:8000");
    setElVoices([]);
    setElError(null);
    void api.getFalApiKey().then((key) => setFalKeyStored(!!key)).catch(() => setFalKeyStored(false));
    void api
      .getElevenLabsApiKey()
      .then((key) => setElKeyStored(!!key))
      .catch(() => setElKeyStored(false));
    void api.getAiProviderApiKey().then((key) => setApiKeyStored(!!key)).catch(() => setApiKeyStored(false));
    void api
      .getAppDirs()
      .then((dirs) => setFolders({ mediaPool: dirs.mediaPool, exports: dirs.exports }))
      .catch(() => setFolders(null));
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
      if (elKey.trim()) {
        await api.storeElevenLabsApiKey(elKey.trim());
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
      falUpscaleModel: falUpscaleModelId.trim() || "fal-ai/topaz/upscale/video",
      falEnhancePrompt,
      falDefaultDuration,
      elevenLabsEnabled: elEnabled,
      elevenLabsVoice: elVoice.trim() || "Rachel",
      elevenLabsModel: elModelId,
      elevenLabsStability: elStability,
      elevenLabsSimilarity: elSimilarity,
      elevenLabsStyle: elStyle,
      elevenLabsUseAccountSettings: elUseAccountSettings,
      headlessBackendEnabled: headlessEnabled,
      headlessBackendUrl: headlessUrl.trim() || "http://127.0.0.1:8000",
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

  const handleRemoveElevenLabsKey = async () => {
    await api.deleteElevenLabsApiKey();
    setElKeyStored(false);
    setElVoices([]);
  };

  const handleLoadVoices = async () => {
    setElVoicesLoading(true);
    setElError(null);
    try {
      // Persist a freshly typed key first: the voice list needs it.
      if (elKey.trim()) {
        await api.storeElevenLabsApiKey(elKey.trim());
        setElKeyStored(true);
        setElKey("");
      }
      const voices = await api.listElevenLabsVoices(true);
      setElVoices(voices);
      if (voices.length === 0) {
        setElError("No voices were returned for this account.");
      }
    } catch (error) {
      setElError(error instanceof Error ? error.message : String(error));
    } finally {
      setElVoicesLoading(false);
    }
  };

  return (
    <div
      data-hotkeys-disabled
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm"
    >
      <div data-testid="settings-modal" className="bg-gray-900 border border-gray-800 p-6 rounded-xl w-[32rem] max-w-[92vw] shadow-2xl">
        <h2 className="text-xl font-bold mb-1">Settings</h2>
        <p className="text-xs text-gray-500 mb-4">AI Director, fal.ai generation, and ElevenLabs voiceovers.</p>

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
            upscaleModel={falUpscaleModelId}
            setUpscaleModel={setFalUpscaleModelId}
            enhancePrompt={falEnhancePrompt}
            setEnhancePrompt={setFalEnhancePrompt}
            duration={falDefaultDuration}
            setDuration={setFalDefaultDuration}
            keyValue={falKey}
            setKeyValue={setFalKey}
            keyStored={falKeyStored}
            onRemoveKey={handleRemoveFalKey}
          />

          <VoiceoverSettingsSection
            enabled={elEnabled}
            setEnabled={setElEnabled}
            voice={elVoice}
            setVoice={setElVoice}
            modelId={elModelId}
            setModelId={setElModelId}
            stability={elStability}
            setStability={setElStability}
            similarity={elSimilarity}
            setSimilarity={setElSimilarity}
            style={elStyle}
            setStyle={setElStyle}
            keyValue={elKey}
            setKeyValue={setElKey}
            keyStored={elKeyStored}
            onRemoveKey={handleRemoveElevenLabsKey}
            voices={elVoices}
            loadingVoices={elVoicesLoading}
            onLoadVoices={handleLoadVoices}
            error={elError}
          />

          {elEnabled && (
            <label
              data-testid="elevenlabs-use-account-settings"
              className="flex items-center justify-between border-t border-gray-800 pt-3 cursor-pointer"
            >
              <span className="flex flex-col gap-0.5 pr-3">
<span className="text-xs text-gray-300">
                  Use the voice settings from my ElevenLabs account
</span>
<span className="text-[10px] text-gray-500 leading-snug">
                  Reads the stability, similarity and style saved for this voice on
                  elevenlabs.io.
</span>
              </span>
              <Toggle
                testId="elevenlabs-use-account-settings-toggle"
                checked={elUseAccountSettings}
                onChange={() => setElUseAccountSettings(!elUseAccountSettings)}
              />
            </label>
          )}

          <div className="border-t border-gray-800 pt-4 space-y-2">
<div className="flex items-center justify-between">
              <div>
                <span className="text-sm font-semibold text-white">Headless Director API</span>
                <p className="text-[10px] text-gray-500">
                  Route AI Director calls through the Python FastAPI service.
                </p>
              </div>
              <Toggle
                testId="headless-backend-toggle"
                checked={headlessEnabled}
                onChange={() => setHeadlessEnabled(!headlessEnabled)}
              />
</div>
            {headlessEnabled && (
              <label className="block">
                <span className="text-[10px] text-gray-400">API base URL</span>
                <input
                  type="url"
                  value={headlessUrl}
                  onChange={(e) => setHeadlessUrl(e.target.value)}
                  placeholder="http://127.0.0.1:8000"
                  className="mt-1 w-full rounded-md border border-gray-700 bg-gray-900 px-2 py-1 text-xs text-white focus:border-blue-500 focus:outline-none"
                />
              </label>
            )}
          </div>

          <div className="border-t border-gray-800 pt-4 space-y-2">
            <div>
              <span className="text-sm font-semibold text-white">Folders</span>
              <p className="text-[10px] text-gray-500">
                The AI Director reads the media pool and exports into the exports folder.
              </p>
            </div>
            {folders ? (
              <div className="space-y-1 text-[10px] font-mono text-gray-400">
                <div className="flex gap-2">
                  <span className="text-gray-500 w-16 flex-shrink-0">Media</span>
                  <span className="break-all">{folders.mediaPool}</span>
                </div>
                <div className="flex gap-2">
                  <span className="text-gray-500 w-16 flex-shrink-0">Exports</span>
                  <span className="break-all">{folders.exports}</span>
                </div>
              </div>
            ) : (
              <p className="text-[10px] text-gray-600">
                Folders are created when the backend is available.
              </p>
            )}
          </div>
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
