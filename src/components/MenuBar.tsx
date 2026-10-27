import type React from "react";
import { useEffect, useRef, useState } from "react";

export interface MenuItem {
  id: string;
  label: string;
  /** Rendered on the right of the row, e.g. `Ctrl + S`. */
  shortcut?: string;
  disabled?: boolean;
  /** Draws a divider above this item. */
  separatorBefore?: boolean;
  onSelect: () => void;
}

export interface MenuDefinition {
  id: string;
  label: string;
  items: MenuItem[];
}

interface MenuBarProps {
  menus: MenuDefinition[];
}

/**
 * Small drop-down menu bar (File / Edit / View / Tools / Help).
 *
 * Click to open, click-outside or Escape to close. Items show their current
 * shortcut so the menu and the rebindable shortcut system stay in sync.
 */
export const MenuBar: React.FC<MenuBarProps> = ({ menus }) => {
  const [openId, setOpenId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openId) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpenId(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpenId(null);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openId]);

  return (
    <nav ref={containerRef} className="flex items-center gap-1 text-[10px] text-[#999] ml-2">
      {menus.map((menu) => {
        const isOpen = openId === menu.id;
        return (
          <div key={menu.id} className="relative">
            <button
              type="button"
              data-testid={`menu-${menu.id}`}
              aria-haspopup="menu"
              aria-expanded={isOpen}
              onClick={() => setOpenId(isOpen ? null : menu.id)}
              className={`px-1.5 py-0.5 rounded transition hover:text-white ${
                isOpen ? "bg-[#222] text-white" : ""
              }`}
            >
              {menu.label}
            </button>

            {isOpen && (
              <div
                role="menu"
                aria-label={menu.label}
                data-testid={`menu-${menu.id}-items`}
                className="absolute left-0 top-6 z-50 min-w-[190px] bg-[#1a1a1a] border border-[#333] rounded shadow-xl py-1"
              >
                {menu.items.map((item) => (
                  <div key={item.id}>
                    {item.separatorBefore && <div className="my-1 border-t border-[#2a2a2a]" />}
                    <button
                      type="button"
                      role="menuitem"
                      data-testid={`menu-item-${item.id}`}
                      disabled={item.disabled}
                      onClick={() => {
                        setOpenId(null);
                        item.onSelect();
                      }}
                      className="w-full flex items-center justify-between gap-6 px-3 py-1 text-left text-[11px] text-[#ccc] hover:bg-[#2a2a2a] hover:text-white disabled:opacity-35 disabled:hover:bg-transparent disabled:cursor-not-allowed transition"
                    >
                      <span>{item.label}</span>
                      {item.shortcut && (
                        <span className="text-[9px] font-mono text-[#666]">{item.shortcut}</span>
                      )}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
};
