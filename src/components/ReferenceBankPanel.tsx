import React from "react";
import { useState, useRef } from "react";
import { useProjectStore } from "../store/projectStore";
import { api } from "../services/api";
import { isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  BookOpen,
  Image as ImageIcon,
  Film,
  Type,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import type { ReferenceAsset } from "../types/project";

const KIND_LABELS: Record<ReferenceAsset["kind"], string> = {
  style: "Style / Note",
  image: "Image",
  video: "Video",
};

const KIND_ICONS: Record<ReferenceAsset["kind"], React.ElementType> = {
  style: Type,
  image: ImageIcon,
  video: Film,
};

export const ReferenceBankPanel: React.FC = () => {
  const references = useProjectStore((state) => state.referenceBank);
  const { addReference, removeReference } = useProjectStore();
  const [isAdding, setIsAdding] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [kind, setKind] = useState<ReferenceAsset["kind"]>("style");
  const [sourcePath, setSourcePath] = useState<string | undefined>(undefined);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const resetForm = () => {
    setName("");
    setDescription("");
    setKind("style");
    setSourcePath(undefined);
    setIsAdding(false);
  };

  const handlePickFile = async () => {
    if (isTauri()) {
      try {
        const selected = await open({
          multiple: false,
          filters: [
            {
              name: "Reference media",
              extensions: ["png", "jpg", "jpeg", "webp", "mp4", "mov", "mkv", "webm"],
            },
            { name: "All files", extensions: ["*"] },
          ],
        });
        if (selected && typeof selected === "string") {
          setSourcePath(selected);
          setKind(selected.match(/\.(mp4|mov|mkv|webm)$/i) ? "video" : "image");
        }
      } catch (e) {
        console.error("Failed to pick reference file", e);
      }
    } else if (fileInputRef.current) {
      fileInputRef.current.click();
    }
  };

  const handleFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setSourcePath(file.name);
    setKind(file.type.startsWith("video") ? "video" : "image");
  };

  const handleSubmit = async () => {
    const trimmedDescription = description.trim();
    if (!trimmedDescription) return;

    setIsSubmitting(true);
    try {
      const reference = await api.addReferenceAsset({
        name: name.trim() || undefined,
        description: trimmedDescription,
        kind,
        sourcePath,
      });
      addReference(reference);
      resetForm();
    } catch (error) {
      console.error("Failed to add reference", error);
      alert(`Could not add reference: ${error}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRemove = async (id: string) => {
    try {
      await api.removeReferenceAsset(id);
      removeReference(id);
    } catch (error) {
      console.error("Failed to remove reference", error);
      alert(`Could not remove reference: ${error}`);
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#121212] text-[#ccc]">
      <div className="p-3 border-b border-[#222] flex items-center justify-between">
        <div className="flex items-center gap-2">
          <BookOpen size={16} className="text-purple-400" />
          <span className="font-semibold text-sm">Reference Bank</span>
        </div>
        <button
          type="button"
          onClick={() => setIsAdding((prev) => !prev)}
          className={`p-1.5 rounded transition ${
            isAdding ? "bg-[#333] text-white" : "text-[#aaa] hover:text-white hover:bg-[#222]"
          }`}
          title={isAdding ? "Cancel" : "Add reference"}
        >
          {isAdding ? <X size={14} /> : <Plus size={14} />}
        </button>
      </div>

      {isAdding && (
        <div className="p-3 border-b border-[#222] space-y-3">
          <div className="flex gap-1 bg-[#1a1a1a] p-1 rounded">
            {(["style", "image", "video"] as ReferenceAsset["kind"][]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setKind(k);
                  if (k === "style") setSourcePath(undefined);
                }}
                className={`flex-1 flex items-center justify-center gap-1.5 py-1 text-[10px] font-medium rounded transition ${
                  kind === k
                    ? "bg-purple-600 text-white"
                    : "text-[#aaa] hover:text-white hover:bg-[#2a2a2a]"
                }`}
              >
                {React.createElement(KIND_ICONS[k], { size: 12 })}
                {KIND_LABELS[k]}
              </button>
            ))}
          </div>

          <input
            type="text"
            placeholder="Name (optional)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full bg-[#0a0a0a] border border-[#333] rounded px-2 py-1.5 text-xs focus:outline-none focus:border-purple-500"
          />

          <textarea
            rows={3}
            placeholder={
              kind === "style"
                ? "Describe the style, mood, character, or brand to keep consistent..."
                : "Describe what this reference shows and how it should be used..."
            }
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full bg-[#0a0a0a] border border-[#333] rounded px-2 py-1.5 text-xs focus:outline-none focus:border-purple-500 resize-none"
          />

          {kind !== "style" && (
            <button
              type="button"
              onClick={handlePickFile}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded bg-[#1a1a1a] border border-[#333] text-xs text-[#aaa] hover:text-white hover:border-[#555] transition"
            >
              {sourcePath ? (
                <span className="truncate">{sourcePath.split(/[\\/]/).pop() || sourcePath}</span>
              ) : (
                <>
                  <ImageIcon size={14} />
                  Pick a {kind === "video" ? "video" : "image"} file
                </>
              )}
            </button>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,video/*"
            className="hidden"
            onChange={handleFileInputChange}
          />

          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={!description.trim() || isSubmitting || (kind !== "style" && !sourcePath)}
            className="w-full bg-purple-600 hover:bg-purple-700 disabled:opacity-50 disabled:hover:bg-purple-600 text-white text-xs font-medium py-1.5 rounded transition"
          >
            {isSubmitting ? "Saving..." : "Add Reference"}
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {references.length === 0 && (
          <div className="text-center py-8 space-y-2">
            <BookOpen size={24} className="mx-auto text-[#444]" />
            <p className="text-[11px] text-[#666] px-4">
              Add characters, locations, styles, or reference images so the AI Director keeps your production consistent.
            </p>
          </div>
        )}

        {references.map((reference) => {
          const Icon = KIND_ICONS[reference.kind];
          return (
            <div
              key={reference.id}
              className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-2.5 group"
            >
              <div className="flex items-start gap-2">
                <div className="mt-0.5 p-1 bg-[#222] rounded text-[#aaa]">
                  <Icon size={12} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-white truncate">
                      {reference.name || KIND_LABELS[reference.kind]}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRemove(reference.id)}
                      className="opacity-0 group-hover:opacity-100 text-[#666] hover:text-red-400 transition"
                      title="Remove reference"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                  <p className="text-[10px] text-[#999] mt-1 leading-relaxed">{reference.description}</p>
                  {reference.path && reference.kind === "image" && (
                    <img
                      src={`asset://${reference.path}`}
                      alt={reference.name || "Reference"}
                      className="mt-2 rounded border border-[#333] max-h-28 object-cover w-full"
                    />
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
