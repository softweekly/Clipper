import React, { useEffect, useState } from "react";
import { api, type MemoryCandidate, type MemoryEntry } from "../services/api";
import { X, Plus, Trash2, Brain, Sparkles } from "lucide-react";
import { useProjectStore } from "../store/projectStore";
import {
  dismissCandidate,
  filterDismissed,
  isLearningEnabled,
  setLearningEnabled,
} from "../lib/memoryCandidates";

interface DirectorMemoryDialogProps {
  isOpen: boolean;
  onClose: () => void;
}

const CATEGORIES = [
  { id: "preference", label: "Preference" },
  { id: "fact", label: "Fact" },
  { id: "pattern", label: "Pattern" },
  { id: "lesson", label: "Lesson" },
];

export const DirectorMemoryDialog: React.FC<DirectorMemoryDialogProps> = ({
  isOpen,
  onClose,
}) => {
  const [entries, setEntries] = useState<MemoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [category, setCategory] = useState("preference");
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [context, setContext] = useState("");
  const [learning, setLearning] = useState(true);
  const [candidates, setCandidates] = useState<MemoryCandidate[]>([]);
  const [accepting, setAccepting] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const memory = await api.loadDirectorMemory();
      setEntries(memory.entries);
    } finally {
      setLoading(false);
    }
  };

  /**
   * Ask the edit log for preferences the user has been undoing.
   *
   * Analysis is opt-out: with "Learn from my edits" off nothing is even read.
   */
  const loadSuggestions = async () => {
    if (!isLearningEnabled()) {
      setCandidates([]);
      return;
    }
    try {
      const projectId = useProjectStore.getState().id;
      const found = await api.analyzeReversalLessons(projectId, 3);
      setCandidates(filterDismissed(found));
    } catch {
      // Older backend or the browser harness: no suggestions, not an error.
      setCandidates([]);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setLearning(isLearningEnabled());
      load().catch((e) => console.error("Failed to load Director memory:", e));
      void loadSuggestions();
    }
  }, [isOpen]);

  const handleToggleLearning = (enabled: boolean) => {
    setLearning(enabled);
    setLearningEnabled(enabled);
    if (enabled) void loadSuggestions();
    else setCandidates([]);
  };

  const handleAcceptSuggestion = async (candidate: MemoryCandidate) => {
    setAccepting(candidate.id);
    try {
      await api.saveDirectorMemoryEntry({
        category: candidate.category,
        key: candidate.key,
        value: candidate.value,
        context: candidate.context,
        source: "reversal",
      });
      setCandidates((prev) => prev.filter((entry) => entry.id !== candidate.id));
      await load();
    } finally {
      setAccepting(null);
    }
  };

  const handleDismissSuggestion = (id: string) => {
    dismissCandidate(id);
    setCandidates((prev) => prev.filter((entry) => entry.id !== id));
  };

  const handleAdd = async () => {
    if (!key.trim() || !value.trim()) return;
    await api.saveDirectorMemoryEntry({
      category,
      key: key.trim(),
      value: value.trim(),
      context: context.trim() || null,
      source: "user",
    });
    setKey("");
    setValue("");
    setContext("");
    await load();
  };

  const handleDelete = async (id: string) => {
    await api.deleteDirectorMemoryEntry(id);
    await load();
  };

  const handleImportLessons = async () => {
    await api.importLessonsToMemory();
    await load();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="w-full max-w-2xl max-h-[80vh] flex flex-col rounded-lg bg-clipper-800 border border-clipper-700 shadow-xl">
        <div className="flex items-center justify-between px-4 py-3 border-b border-clipper-700">
          <div className="flex items-center gap-2">
            <Brain className="w-5 h-5 text-clipper-accent" />
            <h2 className="text-lg font-semibold">Director Memory</h2>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-clipper-700 text-gray-400 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto">
          <p className="text-sm text-gray-400">
            Persistent facts, preferences, and patterns the AI Director considers
            across projects. Lessons from the reflection agent also appear here.
          </p>

          <label className="flex items-center gap-2 text-xs text-gray-400">
            <input
              type="checkbox"
              data-testid="memory-learn-from-edits"
              checked={learning}
              onChange={(event) => handleToggleLearning(event.target.checked)}
              className="accent-clipper-accent"
            />
            Learn from my edits — propose preferences from what I undo
          </label>

          {candidates.length > 0 && (
            <div
              data-testid="memory-suggestions"
              className="rounded border border-clipper-700 bg-clipper-900/60 p-3 space-y-2"
            >
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-clipper-accent" />
                <h3 className="text-sm font-semibold">Learned from your edits</h3>
                <span className="text-xs text-gray-500">
                  {candidates.length} suggestion{candidates.length === 1 ? "" : "s"}
                </span>
              </div>
              {candidates.map((candidate) => (
                <div
                  key={candidate.id}
                  data-testid="memory-suggestion"
                  className="rounded bg-clipper-800 p-2 border border-clipper-700"
                >
                  <p className="text-sm text-gray-200">{candidate.value}</p>
                  <p className="mt-1 text-xs text-gray-500">
                    {candidate.context} · {Math.round(candidate.confidence * 100)}%
                    confidence
                    {candidate.tools.length > 0 ? ` · ${candidate.tools.join(", ")}` : ""}
                  </p>
                  <div className="mt-2 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => handleDismissSuggestion(candidate.id)}
                      className="rounded px-2 py-1 text-xs text-gray-400 hover:bg-clipper-700 hover:text-white"
                    >
                      Dismiss
                    </button>
                    <button
                      type="button"
                      data-testid="memory-suggestion-accept"
                      onClick={() => void handleAcceptSuggestion(candidate)}
                      disabled={accepting === candidate.id}
                      className="rounded bg-clipper-accent px-2 py-1 text-xs font-medium text-white hover:bg-blue-600 disabled:opacity-50"
                    >
                      {accepting === candidate.id ? "Saving…" : "Keep"}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-12 gap-2">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="col-span-3 rounded bg-clipper-900 border border-clipper-700 px-3 py-2 text-sm"
            >
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            <input
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="Key (e.g. brand color)"
              className="col-span-3 rounded bg-clipper-900 border border-clipper-700 px-3 py-2 text-sm"
            />
            <input
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="Value (e.g. #E04E39)"
              className="col-span-4 rounded bg-clipper-900 border border-clipper-700 px-3 py-2 text-sm"
            />
            <button
              onClick={handleAdd}
              disabled={!key.trim() || !value.trim()}
              className="col-span-2 flex items-center justify-center gap-1 rounded bg-clipper-accent px-3 py-2 text-sm font-medium text-white hover:bg-blue-600 disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              Add
            </button>
          </div>
          <input
            value={context}
            onChange={(e) => setContext(e.target.value)}
            placeholder="Optional context (when/how this applies)"
            className="w-full rounded bg-clipper-900 border border-clipper-700 px-3 py-2 text-sm"
          />

          <div className="flex justify-end">
            <button
              onClick={handleImportLessons}
              className="text-xs text-clipper-accent hover:text-blue-400"
            >
              Import existing lessons into memory
            </button>
          </div>

          {loading ? (
            <p className="text-sm text-gray-400">Loading...</p>
          ) : entries.length === 0 ? (
            <p className="text-sm text-gray-500 italic">No memory entries yet.</p>
          ) : (
            <div className="space-y-2">
              {entries.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-start justify-between rounded bg-clipper-900 p-3 border border-clipper-700"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-sm">
                      <span className="rounded bg-clipper-700 px-2 py-0.5 text-xs capitalize">
                        {entry.category}
                      </span>
                      <span className="font-medium truncate">{entry.key}</span>
                    </div>
                    <p className="mt-1 text-sm text-gray-300">{entry.value}</p>
                    {entry.context ? (
                      <p className="mt-1 text-xs text-gray-500">{entry.context}</p>
                    ) : null}
                  </div>
                  <button
                    onClick={() => handleDelete(entry.id)}
                    className="ml-2 p-1.5 rounded hover:bg-red-900/30 text-gray-400 hover:text-red-400"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
