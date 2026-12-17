import { useEffect, useRef, useState } from 'react';
import { Pin } from 'lucide-react';
import type { HistoryEntry, HistoryPaletteScope } from '../../lib/tauri';
import type { ThemeDefinition } from '../../lib/themes';

export interface PromptPopoverAnchor {
  promptTop: number;
  promptBottom: number;
  wrapperHeight: number;
}

interface PromptHistoryPopoverProps {
  entries: HistoryEntry[];
  selectedIndex: number;
  highlightQuery: string;
  effectiveScope: HistoryPaletteScope;
  fallbackToGlobal: boolean;
  anchor: PromptPopoverAnchor;
  theme: ThemeDefinition;
  onHoverIndex: (index: number) => void;
  onSelect: (command: string, execute: boolean) => void;
  onOpenFullPalette: () => void;
  onClose: () => void;
}

const MAX_VISIBLE_POOL = 30;

const SCOPE_LABELS: Record<HistoryPaletteScope, string> = {
  folder: 'Folder',
  profile: 'Profile',
  global: 'Global',
  pinned: 'Pinned',
};

/**
 * Determines whether the history popover should open above the active prompt.
 */
export function shouldPlacePopoverAbove(anchor: PromptPopoverAnchor): boolean {
  const spaceAbove = Math.max(0, anchor.promptTop - 6);
  const spaceBelow = Math.max(0, anchor.wrapperHeight - anchor.promptBottom - 6);
  return spaceAbove >= 110 || spaceAbove >= spaceBelow;
}

/**
 * Filters history entries against a live prompt prefix/query and always orders them
 * oldest-at-top to newest-at-bottom so Up-arrow walks smoothly into older commands.
 */
export function filterPromptHistoryEntries(
  entries: HistoryEntry[],
  filterQuery: string,
): HistoryEntry[] {
  const q = filterQuery.trim().toLowerCase();
  let matched: HistoryEntry[];
  if (!q) {
    matched = entries.slice(0, MAX_VISIBLE_POOL);
  } else {
    const tokens = q.split(/\s+/).filter(Boolean);
    const prefixMatches: HistoryEntry[] = [];
    const tokenMatches: HistoryEntry[] = [];
    for (const entry of entries) {
      const lower = entry.command.toLowerCase();
      if (lower.startsWith(q)) {
        prefixMatches.push(entry);
      } else if (tokens.every((token) => lower.includes(token))) {
        tokenMatches.push(entry);
      }
      if (prefixMatches.length >= MAX_VISIBLE_POOL) break;
    }
    matched =
      prefixMatches.length >= MAX_VISIBLE_POOL
        ? prefixMatches.slice(0, MAX_VISIBLE_POOL)
        : [...prefixMatches, ...tokenMatches].slice(0, MAX_VISIBLE_POOL);
  }
  return [...matched].reverse();
}

function formatRelativeTime(timestampMs: number): string {
  if (!timestampMs) return 'shell';
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 60) return 'now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d`;
  const diffMo = Math.floor(diffDay / 30);
  return `${diffMo}mo`;
}

function renderHighlightedCommand(command: string, query: string) {
  const needle = query.trim();
  if (!needle) return command;
  const idx = command.toLowerCase().indexOf(needle.toLowerCase());
  if (idx < 0) return command;
  const before = command.slice(0, idx);
  const match = command.slice(idx, idx + needle.length);
  const after = command.slice(idx + needle.length);
  return (
    <>
      {before}
      <mark className="bg-blue-500/30 text-inherit rounded-xs px-0.5">{match}</mark>
      {after}
    </>
  );
}

/**
 * Compact Warp-style recent command popover anchored to the active shell prompt.
 * Never steals focus so the user continues typing directly in the shell.
 */
export function PromptHistoryPopover({
  entries,
  selectedIndex,
  highlightQuery,
  effectiveScope,
  fallbackToGlobal,
  anchor,
  theme,
  onHoverIndex,
  onSelect,
  onOpenFullPalette,
  onClose,
}: PromptHistoryPopoverProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Array<HTMLDivElement | null>>([]);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const hoveredByPointerRef = useRef(false);
  const [pointerActive, setPointerActive] = useState(false);

  const placeAbove = shouldPlacePopoverAbove(anchor);

  useEffect(() => {
    requestAnimationFrame(() => {
      if (listRef.current) {
        listRef.current.scrollTop = listRef.current.scrollHeight;
      }
    });
  }, [highlightQuery, entries.length]);

  useEffect(() => {
    if (!hoveredByPointerRef.current) {
      setPointerActive(false);
    }
    hoveredByPointerRef.current = false;
    const el = rowRefs.current[selectedIndex];
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  const handleRowMouseMove = (
    idx: number,
    e: React.MouseEvent<HTMLDivElement>,
  ) => {
    const prev = lastPointerRef.current;
    if (!prev) {
      lastPointerRef.current = { x: e.clientX, y: e.clientY };
      return;
    }
    if (
      Math.abs(e.clientX - prev.x) < 2 &&
      Math.abs(e.clientY - prev.y) < 2
    ) {
      return;
    }
    lastPointerRef.current = { x: e.clientX, y: e.clientY };
    if (!pointerActive) {
      setPointerActive(true);
    }
    if (idx !== selectedIndex) {
      hoveredByPointerRef.current = true;
      onHoverIndex(idx);
    }
  };

  useEffect(() => {
    const handleOutsideMouseDown = (e: MouseEvent) => {
      const root = rootRef.current;
      if (root && !root.contains(e.target as Node | null)) {
        onCloseRef.current();
      }
    };
    document.addEventListener('mousedown', handleOutsideMouseDown);
    return () => document.removeEventListener('mousedown', handleOutsideMouseDown);
  }, []);

  const spaceAbove = Math.max(0, anchor.promptTop - 6);
  const spaceBelow = Math.max(0, anchor.wrapperHeight - anchor.promptBottom - 6);
  const maxListHeight = Math.max(
    72,
    Math.min(204, (placeAbove ? spaceAbove : spaceBelow) - 28),
  );

  const rowSelectedClass =
    theme.id === 'paper'
      ? 'bg-zinc-100 text-zinc-900'
      : theme.id === 'glass'
        ? 'bg-white/[0.08] text-white'
        : 'bg-white/[0.06] text-zinc-100';

  const rowHoverClass =
    theme.id === 'paper'
      ? 'hover:bg-zinc-50'
      : theme.id === 'glass'
        ? 'hover:bg-white/[0.04]'
        : 'hover:bg-white/[0.03]';

  return (
    <div
      ref={rootRef}
      role="listbox"
      aria-label="Recent command history"
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={(e) => e.stopPropagation()}
      style={
        placeAbove
          ? { bottom: `${Math.max(4, anchor.wrapperHeight - anchor.promptTop + 4)}px` }
          : { top: `${Math.max(4, anchor.promptBottom + 4)}px` }
      }
      className={`absolute z-20 left-2 right-2 max-w-[560px] flex flex-col rounded-lg border shadow-xl overflow-hidden pointer-events-auto ${theme.panelBg}`}
    >
      {/* Ultra-compact Scope Header */}
      <div
        className={`px-2.5 py-1 border-b flex items-center justify-between gap-2 text-[10px] shrink-0 ${theme.border} ${theme.mutedText}`}
      >
        <span className="font-medium shrink-0">
          {SCOPE_LABELS[effectiveScope]}
          {fallbackToGlobal ? ' · fallback' : ''}
        </span>

        <button
          type="button"
          onClick={onOpenFullPalette}
          title="Open full Command History palette (Ctrl+R)"
          className={`shrink-0 transition-colors cursor-pointer ${
            theme.isDark ? 'hover:text-zinc-200' : 'hover:text-zinc-800'
          }`}
        >
          ↵ insert · Ctrl+R all
        </button>
      </div>

      {/* Recent Commands List (Newest at Bottom) */}
      <div
        ref={listRef}
        style={{ maxHeight: `${maxListHeight}px` }}
        className="overflow-y-auto [scrollbar-gutter:stable] p-1"
      >
        {entries.length === 0 ? (
          <div className={`px-2.5 py-2 text-[11px] flex items-center justify-between ${theme.mutedText}`}>
            <span>No matching commands</span>
            <span className="text-[10px] opacity-75">Esc to close</span>
          </div>
        ) : (
          entries.map((entry, idx) => {
            const isSelected = idx === selectedIndex;
            const failed = entry.lastExitCode !== null && entry.lastExitCode !== 0;
            return (
              <div
                key={`${entry.source}-${entry.id}-${entry.command}`}
                ref={(el) => {
                  rowRefs.current[idx] = el;
                }}
                role="option"
                aria-selected={isSelected}
                onMouseMove={(e) => handleRowMouseMove(idx, e)}
                onClick={(e) => onSelect(entry.command, e.shiftKey)}
                className={`px-2.5 py-0.5 min-h-[24px] rounded-md flex items-center gap-2 cursor-pointer transition-colors ${
                  isSelected ? rowSelectedClass : pointerActive ? rowHoverClass : ''
                }`}
              >
                <span
                  title={failed ? `Last exit code: ${entry.lastExitCode}` : undefined}
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    failed ? 'bg-rose-400/90' : 'bg-transparent'
                  }`}
                />
                <code className="flex-1 min-w-0 font-mono text-[12px] leading-5 truncate whitespace-pre">
                  {renderHighlightedCommand(entry.command, highlightQuery)}
                </code>
                <div className={`flex items-center gap-1.5 shrink-0 text-[10px] ${theme.mutedText}`}>
                  {entry.pinned && <Pin className={`w-2.5 h-2.5 ${theme.accentText} shrink-0`} />}
                  <span className="tabular-nums">{formatRelativeTime(entry.timestampMs)}</span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
