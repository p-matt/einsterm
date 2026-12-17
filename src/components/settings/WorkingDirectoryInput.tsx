import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import {
  AlertCircle,
  CornerDownLeft,
  Folder,
  FolderOpen,
  Home,
  X,
} from 'lucide-react';
import {
  completeDirectories,
  pickDirectory,
  type DirectorySuggestion,
} from '../../lib/tauri';
import type { ThemeDefinition } from '../../lib/themes';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { MENU_SURFACE_CLASSES, useDropdownDismiss } from '../ui/Dropdown';

interface WorkingDirectoryInputProps {
  value: string;
  onChange: (next: string) => void;
  theme: ThemeDefinition;
  placeholder?: string;
}

interface QuickPickItem {
  kind: 'quick';
  id: string;
  label: string;
  path: string;
  badge: 'Default' | 'Active' | 'Profile';
  isHome?: boolean;
}

interface FolderPickItem {
  kind: 'folder';
  id: string;
  label: string;
  path: string;
}

type PopoverItem = QuickPickItem | FolderPickItem;

function normalizePathKey(p: string): string {
  return p.trim().replace(/[\\/]+$/, '').toLowerCase();
}

function appendTrailingSep(path: string): string {
  if (!path) return '';
  if (path.endsWith('/') || path.endsWith('\\')) return path;
  const sep = path.includes('\\') || !path.includes('/') ? '\\' : '/';
  return `${path}${sep}`;
}

export function WorkingDirectoryInput({
  value,
  onChange,
  theme,
  placeholder = '~ (home directory)',
}: WorkingDirectoryInputProps) {
  const workspaces = useWorkspaceStore((s) => s.workspaces);
  const profiles = useWorkspaceStore((s) => s.profiles);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const [open, setOpen] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const [picking, setPicking] = useState(false);
  const [dirExists, setDirExists] = useState<boolean | null>(null);
  const [homeDir, setHomeDir] = useState<string | null>(null);
  const [folderSuggestions, setFolderSuggestions] = useState<
    DirectorySuggestion[]
  >([]);
  const [activeIndex, setActiveIndex] = useState(0);

  useDropdownDismiss(open, containerRef, () => setOpen(false));

  // Build deduplicated Quick Picks: Home (~), active terminals, and saved profile directories.
  const quickPicks = useMemo<QuickPickItem[]>(() => {
    const items: QuickPickItem[] = [
      {
        kind: 'quick',
        id: 'quick-home',
        label: homeDir ? `Home (${homeDir})` : 'Home directory (~)',
        path: '',
        badge: 'Default',
        isHome: true,
      },
    ];

    const seen = new Set<string>();
    if (homeDir) {
      seen.add(normalizePathKey(homeDir));
    }

    for (const ws of workspaces) {
      for (const term of ws.terminals) {
        const cwd = term.cwd?.trim();
        if (!cwd) continue;
        const key = normalizePathKey(cwd);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        items.push({
          kind: 'quick',
          id: `active-${key}`,
          label: cwd,
          path: cwd,
          badge: 'Active',
        });
      }
    }

    for (const prof of profiles) {
      for (const term of prof.terminals) {
        const cwd = term.cwd.trim();
        if (!cwd) continue;
        const key = normalizePathKey(cwd);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        items.push({
          kind: 'quick',
          id: `profile-${key}`,
          label: cwd,
          path: cwd,
          badge: 'Profile',
        });
      }
    }

    return items;
  }, [homeDir, workspaces, profiles]);

  // Debounced live directory validation and subdirectory autocomplete.
  useEffect(() => {
    const trimmed = value.trim();
    if (!trimmed) {
      setDirExists(true);
      setFolderSuggestions([]);
      if (homeDir !== null) {
        return;
      }
    }

    let cancelled = false;
    const timer = window.setTimeout(
      () => {
        void completeDirectories(trimmed, 20)
          .then((res) => {
            if (cancelled) return;
            setHomeDir(res.homeDir);
            setDirExists(trimmed ? res.exists : true);
            setFolderSuggestions(trimmed ? res.suggestions : []);
          })
          .catch(() => {
            if (cancelled) return;
            setDirExists(trimmed ? null : true);
            setFolderSuggestions([]);
          });
      },
      trimmed ? 120 : 0,
    );

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [value, homeDir]);

  const filteredQuickPicks = useMemo<QuickPickItem[]>(() => {
    const q = value.trim().toLowerCase();
    if (!q) return quickPicks;
    return quickPicks.filter(
      (item) =>
        item.path.toLowerCase().includes(q) ||
        item.label.toLowerCase().includes(q),
    );
  }, [quickPicks, value]);

  const folderItems = useMemo<FolderPickItem[]>(
    () =>
      folderSuggestions.map((s) => ({
        kind: 'folder',
        id: `folder-${s.path}`,
        label: s.name,
        path: s.path,
      })),
    [folderSuggestions],
  );

  const combinedItems = useMemo<PopoverItem[]>(
    () => [...folderItems, ...filteredQuickPicks],
    [folderItems, filteredQuickPicks],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [value, folderItems.length, filteredQuickPicks.length]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const target = listRef.current.querySelector<HTMLElement>(
      `[data-dir-idx="${activeIndex}"]`,
    );
    target?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  const updatePopoverDirection = () => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    setOpenUpward(spaceBelow < 210 && spaceAbove > spaceBelow);
  };

  const openPopover = () => {
    updatePopoverDirection();
    setOpen(true);
  };

  const applySelection = (item: PopoverItem, keepDrilling = false) => {
    if (keepDrilling && item.kind === 'folder') {
      onChange(appendTrailingSep(item.path));
      requestAnimationFrame(() => inputRef.current?.focus());
      return;
    }
    onChange(item.path);
    setOpen(false);
  };

  const handleBrowse = async () => {
    if (picking) return;
    setPicking(true);
    setOpen(false);
    try {
      const selected = await pickDirectory(value.trim() || undefined);
      if (selected) {
        onChange(selected);
        requestAnimationFrame(() => inputRef.current?.focus());
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`Failed to open folder picker: ${msg}`);
    } finally {
      setPicking(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        openPopover();
        return;
      }
      if (combinedItems.length > 0) {
        setActiveIndex((idx) => (idx + 1) % combinedItems.length);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        openPopover();
        return;
      }
      if (combinedItems.length > 0) {
        setActiveIndex(
          (idx) => (idx - 1 + combinedItems.length) % combinedItems.length,
        );
      }
      return;
    }

    if (e.key === 'Tab' && open && combinedItems.length > 0) {
      const current = combinedItems[activeIndex];
      if (current && current.kind === 'folder') {
        e.preventDefault();
        applySelection(current, true);
      }
      return;
    }

    if (e.key === 'Enter' && open && combinedItems.length > 0) {
      const current = combinedItems[activeIndex];
      if (current) {
        e.preventDefault();
        applySelection(current, false);
      }
      return;
    }

    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };

  const hasValue = value.trim().length > 0;
  const isMissingDir = hasValue && dirExists === false;
  const shadowClass = theme.isDark
    ? 'shadow-lg shadow-black/40'
    : 'shadow-md shadow-black/10';

  return (
    <div ref={containerRef} className="relative">
      <div
        className={`h-8 flex items-center rounded-md border transition-colors focus-within:border-blue-500/70 ${theme.inputBg}`}
      >
        <span
          className="pl-2 pr-1.5 flex items-center shrink-0"
          title={
            isMissingDir
              ? 'Directory not found on disk'
              : hasValue
                ? 'Valid working directory'
                : 'Default home directory (~)'
          }
        >
          {isMissingDir ? (
            <AlertCircle
              className={`w-3.5 h-3.5 ${
                theme.isDark ? 'text-amber-400' : 'text-amber-600'
              }`}
            />
          ) : (
            <Folder
              className={`w-3.5 h-3.5 ${
                hasValue ? theme.accentText : theme.mutedText
              }`}
            />
          )}
        </span>

        <input
          ref={inputRef}
          type="text"
          value={value}
          onFocus={openPopover}
          onChange={(e) => {
            onChange(e.target.value);
            if (!open) openPopover();
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          spellCheck={false}
          autoComplete="off"
          aria-label="Working directory"
          className="flex-1 min-w-0 h-full bg-transparent text-xs font-mono outline-none pr-1"
        />

        {hasValue && (
          <button
            type="button"
            onClick={() => {
              onChange('');
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
            title="Reset to home directory (~)"
            aria-label="Clear working directory"
            className={`p-1 mr-0.5 rounded transition-colors cursor-pointer shrink-0 ${theme.mutedText} ${theme.subtleBtn}`}
          >
            <X className="w-3 h-3" />
          </button>
        )}

        <button
          type="button"
          disabled={picking}
          onClick={() => void handleBrowse()}
          title="Browse folders…"
          aria-label="Browse working directory"
          className={`h-full px-2 border-l flex items-center justify-center rounded-r-md transition-colors cursor-pointer shrink-0 ${theme.border} ${
            picking ? 'opacity-50 cursor-wait' : theme.subtleBtn
          }`}
        >
          <FolderOpen className="w-3.5 h-3.5" />
        </button>
      </div>

      {open && combinedItems.length > 0 && (
        <div
          ref={listRef}
          role="listbox"
          aria-label="Directory suggestions"
          className={`absolute inset-x-0 ${
            openUpward ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
          } rounded-lg border py-1.5 z-50 max-h-52 overflow-y-auto ${shadowClass} ${
            MENU_SURFACE_CLASSES[theme.id]
          }`}
        >
          {folderItems.length > 0 && (
            <div>
              <div
                className={`px-2.5 py-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider ${theme.mutedText}`}
              >
                <span>Folders</span>
                <span className="font-normal normal-case opacity-75">
                  Tab to drill in
                </span>
              </div>
              {folderItems.map((item, i) => {
                const selected = i === activeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-dir-idx={i}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActiveIndex(i)}
                    onClick={() => applySelection(item, false)}
                    className={`w-full px-2.5 py-1.5 text-xs flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                      selected
                        ? 'bg-blue-500/15'
                        : theme.subtleBtn
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Folder
                        className={`w-3.5 h-3.5 shrink-0 ${theme.accentText}`}
                      />
                      <span className="truncate font-mono">{item.label}</span>
                    </div>
                    {selected && (
                      <CornerDownLeft
                        className={`w-3 h-3 shrink-0 opacity-60`}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {filteredQuickPicks.length > 0 && (
            <div
              className={
                folderItems.length > 0
                  ? `mt-1 pt-1 border-t ${theme.border}`
                  : ''
              }
            >
              <div
                className={`px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider ${theme.mutedText}`}
              >
                Quick Picks
              </div>
              {filteredQuickPicks.map((item, idx) => {
                const flatIndex = folderItems.length + idx;
                const selected = flatIndex === activeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-dir-idx={flatIndex}
                    title={item.path || '~'}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActiveIndex(flatIndex)}
                    onClick={() => applySelection(item, false)}
                    className={`w-full px-2.5 py-1.5 text-xs flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                      selected ? 'bg-blue-500/15' : theme.subtleBtn
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {item.isHome ? (
                        <Home
                          className={`w-3.5 h-3.5 shrink-0 ${theme.mutedText}`}
                        />
                      ) : (
                        <Folder
                          className={`w-3.5 h-3.5 shrink-0 ${theme.mutedText}`}
                        />
                      )}
                      <span
                        className={`truncate ${
                          item.isHome ? '' : 'font-mono text-[11px]'
                        }`}
                      >
                        {item.label}
                      </span>
                    </div>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${
                        item.badge === 'Active'
                          ? `bg-blue-500/15 ${theme.accentText}`
                          : theme.isDark
                            ? 'bg-white/[0.06] text-zinc-400'
                            : 'bg-zinc-200/70 text-zinc-600'
                      }`}
                    >
                      {item.badge}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
