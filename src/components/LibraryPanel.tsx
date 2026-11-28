import type React from "react";
import { useState, useMemo } from "react";
import { Search, Layers } from "lucide-react";

export interface LibraryItem {
  id: string;
  label: string;
  description: string;
  icon?: React.ReactNode;
  thumbnail?: string;
  disabled?: boolean;
  params?: Record<string, unknown>;
  enabled?: boolean;
}

export interface LibraryCategory {
  id: string;
  label: string;
  items: LibraryItem[];
}

interface LibraryPanelProps {
  title: string;
  icon?: React.ReactNode;
  categories: LibraryCategory[];
  onItemClick: (item: LibraryItem, category: LibraryCategory) => void;
  emptyMessage?: string;
  footer?: React.ReactNode;
}

export const LibraryPanel: React.FC<LibraryPanelProps> = ({
  title,
  icon,
  categories,
  onItemClick,
  emptyMessage = "No items available.",
  footer,
}) => {
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    categories.forEach((c) => (initial[c.id] = true));
    return initial;
  });

  const filtered = useMemo(() => {
    const term = search.toLowerCase();
    return categories
      .map((category) => ({
        ...category,
        items: category.items.filter(
          (item) =>
            item.label.toLowerCase().includes(term) ||
            item.description.toLowerCase().includes(term),
        ),
      }))
      .filter((category) => category.items.length > 0);
  }, [categories, search]);

  const toggleCategory = (id: string) => {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="flex flex-col h-full bg-[#121212] text-white overflow-hidden">
      <div className="p-3 border-b border-[#222]">
        <div className="flex items-center gap-2 mb-2">
          {icon && <span className="text-purple-400">{icon}</span>}
          <h2 className="text-sm font-bold text-[#ddd]">{title}</h2>
        </div>
        <div className="relative">
          <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search..."
            className="w-full bg-black border border-gray-700 rounded pl-7 pr-2 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {filtered.length === 0 ? (
          <div className="text-center p-6 text-[#555]">
            <Layers size={24} className="mx-auto mb-2 opacity-50" />
            <p className="text-[11px]">{emptyMessage}</p>
          </div>
        ) : (
          filtered.map((category) => (
            <div key={category.id} className="space-y-1">
              <button
                type="button"
                onClick={() => toggleCategory(category.id)}
                className="w-full flex items-center justify-between text-left text-[11px] font-semibold text-[#aaa] uppercase tracking-wide py-1 hover:text-white"
              >
                {category.label}
                <span className="text-[10px] text-[#666]">{expanded[category.id] ? "−" : "+"}</span>
              </button>
              {expanded[category.id] !== false && (
                <div className="grid grid-cols-2 gap-2">
                  {category.items.map((item) => (
                    <button
                      key={`${category.id}-${item.id}-${item.label}`}
                      type="button"
                      data-testid="library-item"
                      data-library-item={item.id}
                      disabled={item.disabled}
                      onClick={() => onItemClick(item, category)}
                      title={item.description}
                      className={`text-left p-2 rounded border transition ${
                        item.disabled
                          ? "bg-[#1a1a1a] border-[#222] text-[#555] cursor-not-allowed"
                          : "bg-[#1a1a1a] border-[#2a2a2a] hover:border-blue-500 hover:bg-[#252525] text-[#ccc]"
                      }`}
                    >
                      {item.thumbnail && (
                        <img
                          src={item.thumbnail}
                          alt=""
                          loading="lazy"
                          data-testid="library-item-thumbnail"
                          className="mb-1.5 w-full h-16 object-cover rounded-sm border border-[#2a2a2a] bg-black"
                        />
                      )}
                      <div className="flex items-center gap-1.5 mb-1">
                        {item.icon && <span className="text-[#888]">{item.icon}</span>}
                        <span className="text-[11px] font-medium truncate">{item.label}</span>
                      </div>
                      <p className="text-[9px] text-[#666] leading-tight line-clamp-2">{item.description}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))
        )}
      </div>
      {footer && <div className="p-3 border-t border-[#222]">{footer}</div>}
    </div>
  );
};
