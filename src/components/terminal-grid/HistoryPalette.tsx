import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pin, Search, Trash2, X } from 'lucide-react';
import {
  deleteHistoryEntry,
  queryHistory,
  toggleHistoryPin,
  type GeneralSettings,
  type HistoryEntry,
  type HistoryPaletteScope,
} from '../../lib/tauri';
import type { ThemeDefinition } from '../../lib/themes';
import { useWorkspaceStore } from '../../stores/workspaceStore';

interface HistoryPaletteProps {
  cwd: string;
  profileId: string | null;
  profileName: string | null;
  initialQuery?: string;
  theme: ThemeDefinition;
  generalSettings: GeneralSettings;
  onSelect: (command: string, execute: boolean) => void;
  onClose: () => void;
}

const SCOPE_TABS: { id: HistoryPaletteScope; label: string }[] = [
  { id: 'folder', label: 'Folder' },
  { id: 'profile', label: 'Profile' },
  { id: 'global', label: 'Global' },
  { id: 'pinned', label: 'Pinned' },
];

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

function getFolderName(path: string): string {
  const trimmed = path.trim().replace(/[\\/]+$/, '');
  if (!trimmed) return '';
  const sep = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  return sep >= 0 ? trimmed.slice(sep + 1) || trimmed : trimmed;
}

function normalizePath(path: string): string {
  return path.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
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

export function HistoryPalette({
  cwd,
  profileId,
  profileName,
  initialQuery,
  theme,
  generalSettings,
  onSelect,
  onClose,
}: HistoryPaletteProps) {
  const [query, setQuery] = useState(initialQuery ?? '');
  const [scope, setScope] = useState<HistoryPaletteScope>(
    generalSettings.historyDefaultScope,
  );
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [fallbackToGlobal, setFallbackToGlobal] = useState(false);
  const [pinnedCount, setPinnedCount] = useState(0);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loading, setLoading] = useState(true);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Array<HTMLDivElement | null>>([]);
  const requestIdRef = useRef(0);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const hoveredByPointerRef = useRef(false);
  const [pointerActive, setPointerActive] = useState(false);

  const fetchEntries = useCallback(async () => {
    const reqId = ++requestIdRef.current;
    try {
      const response = await queryHistory({
        query,
        scope,
        cwd: cwd || null,
        profileId,
        includeNativeShell: generalSettings.includeNativeShellHistory,
        limit: 100,
      });
      if (reqId !== requestIdRef.current) return;
      setEntries(response.entries);
      setFallbackToGlobal(response.fallbackToGlobal);
      setPinnedCount(response.pinnedCount);
      setSelectedIndex((prev) =>
        response.entries.length === 0
          ? 0
          : Math.min(prev, response.entries.length - 1),
      );
    } catch {
      if (reqId !== requestIdRef.current) return;
      setEntries([]);
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [
    query,
    scope,
    cwd,
    profileId,
    generalSettings.includeNativeShellHistory,
  ]);

  useEffect(() => {
    void fetchEntries();
  }, [fetchEntries]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, scope]);

  useEffect(() => {
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, []);

  useEffect(() => {
    if (!hoveredByPointerRef.current) {
      setPointerActive(false);
    }
    hoveredByPointerRef.current = false;
  }, [selectedIndex]);

  useEffect(() => {
    const el = rowRefs.current[selectedIndex];
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex, entries]);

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
      setSelectedIndex(idx);
    }
  };

  const normalizedCurrentCwd = useMemo(() => normalizePath(cwd), [cwd]);

  const handleTogglePin = async (entry: HistoryEntry) => {
    try {
      await toggleHistoryPin(entry.command, entry.cwd || cwd, profileId);
      useWorkspaceStore.getState().bumpHistoryRevision();
      await fetchEntries();
      inputRef.current?.focus();
    } catch {
      // Ignore transient history errors.
    }
  };

  const handleDelete = async (entry: HistoryEntry) => {
    try {
      await deleteHistoryEntry(entry.command);
      useWorkspaceStore.getState().bumpHistoryRevision();
      await fetchEntries();
      inputRef.current?.focus();
    } catch {
      // Ignore transient history errors.
    }
  };

  const cycleScope = (dir: 1 | -1) => {
    const currentIdx = SCOPE_TABS.findIndex((t) => t.id === scope);
    const nextIdx = (currentIdx + dir + SCOPE_TABS.length) % SCOPE_TABS.length;
    setScope(SCOPE_TABS[nextIdx].id);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      cycleScope(e.shiftKey ? -1 : 1);
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r') {
      e.preventDefault();
      e.stopPropagation();
      if (entries.length > 0) {
        setSelectedIndex((prev) =>
          e.shiftKey
            ? (prev - 1 + entries.length) % entries.length
            : (prev + 1) % entries.length,
        );
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (entries.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % entries.length);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (entries.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + entries.length) % entries.length);
      }
      return;
    }

    const activeEntry = entries[selectedIndex];
    if (!activeEntry) return;

    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const defaultRun = generalSettings.historyEnterAction === 'run';
      const execute = e.shiftKey ? !defaultRun : defaultRun;
      onSelect(activeEntry.command, execute);
      return;
    }

    if (e.altKey && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      e.stopPropagation();
      void handleTogglePin(activeEntry);
      return;
    }

    if (e.shiftKey && e.key === 'Delete') {
      e.preventDefault();
      e.stopPropagation();
      void handleDelete(activeEntry);
    }
  };

  const defaultRun = generalSettings.historyEnterAction === 'run';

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
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          e.stopPropagation();
          onClose();
        }
      }}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={handleKeyDown}
      className="absolute inset-x-2.5 top-9 bottom-2.5 z-30 flex flex-col items-center pointer-events-auto"
    >
      <div
        role="dialog"
        aria-label="Command history palette"
        onMouseDown={(e) => e.stopPropagation()}
        className={`w-full max-w-xl max-h-full flex flex-col rounded-xl border shadow-2xl overflow-hidden ${theme.panelBg}`}
      >
        {/* Search Bar & Scope Pills */}
        <div className={`px-2.5 py-1.5 border-b space-y-1.5 shrink-0 ${theme.border}`}>
          <div className="flex items-center gap-2">
            <Search className={`w-3.5 h-3.5 shrink-0 ${theme.mutedText}`} />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search command history..."
              spellCheck={false}
              autoComplete="off"
              className="flex-1 bg-transparent text-xs font-mono outline-none min-w-0 placeholder:font-sans placeholder:opacity-60"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                aria-label="Clear search"
                className={`p-0.5 rounded transition-colors cursor-pointer ${theme.subtleBtn}`}
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <div
              className={`inline-flex items-center p-0.5 rounded-lg border ${theme.tabRailBg}`}
            >
              {SCOPE_TABS.map((tab) => {
                const active = scope === tab.id;
                const title =
                  tab.id === 'profile'
                    ? profileName
                      ? `Profile: ${profileName}`
                      : 'Default Workspace'
                    : undefined;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    title={title}
                    onClick={() => {
                      setScope(tab.id);
                      inputRef.current?.focus();
                    }}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors cursor-pointer flex items-center gap-1 ${
                      active
                        ? `${theme.workspaceTabActive} border`
                        : `border border-transparent ${theme.mutedText} ${
                            theme.isDark ? 'hover:text-zinc-200' : 'hover:text-zinc-800'
                          }`
                    }`}
                  >
                    <span>{tab.label}</span>
                    {tab.id === 'pinned' && pinnedCount > 0 && (
                      <span className="opacity-65 tabular-nums">{pinnedCount}</span>
                    )}
                  </button>
                );
              })}
            </div>

            {fallbackToGlobal && (
              <span className={`text-[10px] truncate ${theme.mutedText}`}>
                No {scope} history yet — showing Global
              </span>
            )}
          </div>
        </div>

        {/* Results List */}
        <div className="overflow-y-auto [scrollbar-gutter:stable] flex-1 min-h-0 p-1">
          {!loading && entries.length === 0 ? (
            <div className={`px-3 py-6 text-center text-xs ${theme.mutedText}`}>
              {query.trim()
                ? 'No matching commands found.'
                : scope === 'pinned'
                  ? 'No pinned commands yet. Hover any command or press Alt+P to pin it.'
                  : 'No recorded commands yet. Run a command in this shell to populate history.'}
            </div>
          ) : (
            entries.map((entry, idx) => {
              const isSelected = idx === selectedIndex;
              const entryNormCwd = normalizePath(entry.cwd);
              const showFolder =
                Boolean(entryNormCwd) && entryNormCwd !== normalizedCurrentCwd;
              const folderLabel = showFolder ? getFolderName(entry.cwd) : '';
              const failed =
                entry.lastExitCode !== null && entry.lastExitCode !== 0;

              return (
                <div
                  key={`${entry.source}-${entry.id}-${entry.command}`}
                  ref={(el) => {
                    rowRefs.current[idx] = el;
                  }}
                  onMouseMove={(e) => handleRowMouseMove(idx, e)}
                  onClick={() => onSelect(entry.command, defaultRun)}
                  className={`group/row px-2 py-0.5 min-h-[24px] rounded-md flex items-center gap-1.5 cursor-pointer transition-colors ${
                    isSelected ? rowSelectedClass : pointerActive ? rowHoverClass : ''
                  }`}
                >
                  <span
                    title={failed ? `Last exit code: ${entry.lastExitCode}` : undefined}
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      failed
                        ? 'bg-rose-400/90'
                        : entry.source === 'shell'
                          ? 'bg-zinc-500/35'
                          : 'bg-transparent'
                    }`}
                  />

                  <code className="flex-1 min-w-0 font-mono text-[11px] leading-5 truncate whitespace-pre">
                    {renderHighlightedCommand(entry.command, query)}
                  </code>

                  {folderLabel && (
                    <span
                      title={entry.cwd}
                      className={`text-[10px] font-mono truncate max-w-[96px] shrink-0 ${theme.mutedText}`}
                    >
                      {folderLabel}
                    </span>
                  )}

                  <span
                    className={`text-[10px] tabular-nums shrink-0 ${theme.mutedText}`}
                  >
                    {formatRelativeTime(entry.timestampMs)}
                  </span>

                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleTogglePin(entry);
                      }}
                      title={entry.pinned ? 'Unpin (Alt+P)' : 'Pin (Alt+P)'}
                      aria-label={entry.pinned ? 'Unpin command' : 'Pin command'}
                      className={`p-0.5 rounded transition-opacity cursor-pointer ${
                        entry.pinned
                          ? `${theme.accentText} opacity-100`
                          : `${theme.subtleBtn} opacity-0 group-hover/row:opacity-75 ${
                              isSelected ? 'opacity-65' : ''
                            }`
                      }`}
                    >
                      <Pin className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDelete(entry);
                      }}
                      title="Delete from history (Shift+Del)"
                      aria-label="Delete command"
                      className={`p-0.5 rounded transition-opacity cursor-pointer ${
                        theme.subtleBtn
                      } hover:text-rose-400 opacity-0 group-hover/row:opacity-75 ${
                        isSelected ? 'opacity-65' : ''
                      }`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Keybind Hints */}
        <div
          className={`px-2.5 py-1 border-t flex items-center justify-between gap-2 text-[10px] shrink-0 ${theme.border} ${theme.mutedText}`}
        >
          <div className="flex items-center gap-2.5 truncate">
            <span>↵ {defaultRun ? 'Run' : 'Insert'}</span>
            <span>⇧↵ {defaultRun ? 'Insert' : 'Run'}</span>
            <span>Tab Scope</span>
            <span>Alt+P Pin</span>
          </div>
          <span className="shrink-0">Esc Close</span>
        </div>
      </div>
    </div>
  );
}
