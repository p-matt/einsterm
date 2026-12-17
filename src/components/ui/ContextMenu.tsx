import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import type { ThemeDefinition } from '../../lib/themes';
import { MENU_SURFACE_CLASSES } from './Dropdown';

export type ContextMenuEntry =
  | { type: 'separator' }
  | {
      type?: 'item';
      id: string;
      label: string;
      shortcut?: string;
      disabled?: boolean;
      danger?: boolean;
      onSelect: () => void | Promise<void>;
    };

interface ContextMenuState {
  isOpen: boolean;
  x: number;
  y: number;
  items: ContextMenuEntry[];
  open: (x: number, y: number, items: ContextMenuEntry[]) => void;
  close: () => void;
}

const useContextMenuStore = create<ContextMenuState>((set) => ({
  isOpen: false,
  x: 0,
  y: 0,
  items: [],
  open: (x, y, items) => set({ isOpen: true, x, y, items }),
  close: () => set({ isOpen: false, items: [] }),
}));

export function openContextMenu(
  x: number,
  y: number,
  items: ContextMenuEntry[],
): void {
  useContextMenuStore.getState().open(x, y, items);
}

export function closeContextMenu(): void {
  useContextMenuStore.getState().close();
}

interface ContextMenuHostProps {
  theme: ThemeDefinition;
}

export function ContextMenuHost({ theme }: ContextMenuHostProps) {
  const isOpen = useContextMenuStore((s) => s.isOpen);
  const x = useContextMenuStore((s) => s.x);
  const y = useContextMenuStore((s) => s.y);
  const items = useContextMenuStore((s) => s.items);
  const close = useContextMenuStore((s) => s.close);

  const menuRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    if (!isOpen) return;
    const menu = menuRef.current;
    if (!menu) {
      setCoords({ left: x, top: y });
      return;
    }

    const rect = menu.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
    setCoords({
      left: Math.min(Math.max(8, x), maxLeft),
      top: Math.min(Math.max(8, y), maxTop),
    });
  }, [isOpen, x, y, items]);

  useEffect(() => {
    if (!isOpen) return;

    const handleMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        close();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
      }
    };
    const handleDismiss = () => close();

    window.addEventListener('mousedown', handleMouseDown, { capture: true });
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('blur', handleDismiss);
    window.addEventListener('resize', handleDismiss);
    window.addEventListener('scroll', handleDismiss, { capture: true });

    return () => {
      window.removeEventListener('mousedown', handleMouseDown, { capture: true });
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('blur', handleDismiss);
      window.removeEventListener('resize', handleDismiss);
      window.removeEventListener('scroll', handleDismiss, { capture: true });
    };
  }, [isOpen, close]);

  if (!isOpen || items.length === 0) return null;

  return (
    <div
      ref={menuRef}
      role="menu"
      style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      className={`fixed z-[100] min-w-[184px] py-1 rounded-lg border select-none ${
        theme.isDark ? 'shadow-md shadow-black/30' : 'shadow-sm shadow-black/10'
      } ${MENU_SURFACE_CLASSES[theme.id]}`}
    >
      {items.map((entry, idx) => {
        if (entry.type === 'separator') {
          return (
            <div
              key={`sep-${idx}`}
              role="separator"
              className={`my-1 border-t ${theme.border}`}
            />
          );
        }

        const isDisabled = Boolean(entry.disabled);
        return (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            disabled={isDisabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              close();
              void entry.onSelect();
            }}
            className={`w-full px-2.5 py-1.5 text-xs flex items-center justify-between gap-4 text-left transition-colors ${
              isDisabled
                ? 'opacity-40 cursor-default'
                : entry.danger
                  ? 'text-rose-400 hover:bg-rose-500/15 cursor-pointer'
                  : `${theme.subtleBtn} cursor-pointer`
            }`}
          >
            <span className="truncate">{entry.label}</span>
            {entry.shortcut && (
              <span className={`text-[10px] font-mono shrink-0 ${theme.mutedText}`}>
                {entry.shortcut}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
