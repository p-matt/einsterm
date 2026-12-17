import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { GitBranch, RefreshCw, Search } from 'lucide-react';
import { onFindEvent } from '../../lib/findEvents';
import {
  gitDiscoverRepos,
  gitFileDiff,
  gitRepoStatus,
  type FsChangedEvent,
  type GitFileDiff,
  type GitFileStatus,
  type GitRepoInfo,
} from '../../lib/tauri';
import type { ThemeDefinition, ThemeId } from '../../lib/themes';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { DropdownSelect } from '../ui/Dropdown';
import { FindBar } from '../ui/FindBar';
import { EditableDiffViewer } from './EditableDiffViewer';

interface ChangesViewProps {
  theme: ThemeDefinition;
  themeId: ThemeId;
  isActive: boolean;
  onCountChange?: (count: number) => void;
}

function fileBadgeStyle(status: string): string {
  switch (status) {
    case 'M':
      return 'bg-amber-500/15 text-amber-400 border-amber-500/30';
    case 'A':
    case 'U':
      return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
    case 'D':
      return 'bg-rose-500/15 text-rose-400 border-rose-500/30';
    case 'R':
      return 'bg-sky-500/15 text-sky-400 border-sky-500/30';
    default:
      return 'bg-zinc-500/15 text-zinc-400 border-zinc-500/30';
  }
}

export function ChangesView({
  theme,
  themeId,
  isActive,
  onCountChange,
}: ChangesViewProps) {
  const workspaces = useWorkspaceStore((s) => s.workspaces);
  const activeWorkspaceId = useWorkspaceStore((s) => s.activeWorkspaceId);
  const gitRefreshTick = useWorkspaceStore((s) => s.gitRefreshTick);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [repos, setRepos] = useState<GitRepoInfo[]>([]);
  const [selectedRepoRoot, setSelectedRepoRoot] = useState<string>('');
  const [branch, setBranch] = useState<string>('');
  const [changes, setChanges] = useState<GitFileStatus[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedDiff, setSelectedDiff] = useState<GitFileDiff | null>(null);
  const [isEditingDiff, setIsEditingDiff] = useState(false);
  const [localRefreshTick, setLocalRefreshTick] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId);
  const cwdsKey = useMemo(() => {
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const term of activeWs?.terminals ?? []) {
      if (term.cwd && !seen.has(term.cwd)) {
        seen.add(term.cwd);
        unique.push(term.cwd);
      }
    }
    return JSON.stringify(unique);
  }, [activeWs?.terminals]);

  // Listen to live FS events and window focus to keep Git status up to date.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    void getCurrentWindow()
      .listen<FsChangedEvent>('fs-changed', () => {
        if (!disposed) {
          setLocalRefreshTick((t) => t + 1);
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    const handleFocus = () => setLocalRefreshTick((t) => t + 1);
    window.addEventListener('focus', handleFocus);

    return () => {
      disposed = true;
      unlisten?.();
      window.removeEventListener('focus', handleFocus);
    };
  }, []);

  // Discover unique Git repositories across open terminals.
  useEffect(() => {
    const cwds = JSON.parse(cwdsKey) as string[];
    if (cwds.length === 0) {
      setRepos([]);
      setSelectedRepoRoot('');
      setBranch('');
      setChanges([]);
      onCountChange?.(0);
      return;
    }

    let cancelled = false;
    const discover = async () => {
      try {
        const found = await gitDiscoverRepos(cwds);
        if (cancelled) return;
        setRepos(found);
        setSelectedRepoRoot((prev) => {
          if (prev && found.some((r) => r.root === prev)) return prev;
          return found[0]?.root ?? '';
        });
      } catch (err: unknown) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    };

    void discover();
    return () => {
      cancelled = true;
    };
  }, [cwdsKey, gitRefreshTick, localRefreshTick, onCountChange]);

  // Fetch status for the selected repository.
  const refreshStatus = useCallback(async () => {
    if (!selectedRepoRoot) {
      setBranch('');
      setChanges([]);
      onCountChange?.(0);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await gitRepoStatus(selectedRepoRoot);
      if (!res) {
        setBranch('');
        setChanges([]);
        onCountChange?.(0);
        return;
      }
      setBranch(res.repo.branch);
      setChanges(res.files);
      onCountChange?.(res.files.length);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [selectedRepoRoot, onCountChange]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus, gitRefreshTick, localRefreshTick]);

  // Keep open inline diff refreshed when underlying files change while not editing.
  useEffect(() => {
    if (!selectedDiff || isEditingDiff) return;
    let cancelled = false;

    void gitFileDiff(selectedDiff.repoRoot, selectedDiff.path)
      .then((updated) => {
        if (!cancelled) {
          setSelectedDiff(updated);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
    // Triggered by refresh ticks only; avoid loop on selectedDiff object updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gitRefreshTick, localRefreshTick, isEditingDiff]);

  const filteredChanges = useMemo(() => {
    const normalizedQuery = searchQuery.trim().replace(/\\/g, '/').toLowerCase();
    if (!normalizedQuery) return changes;
    const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
    return changes.filter((file) => {
      const normalizedPath = file.path.replace(/\\/g, '/').toLowerCase();
      return tokens.every((token) => normalizedPath.includes(token));
    });
  }, [changes, searchQuery]);

  useEffect(() => {
    return onFindEvent((detail) => {
      if (detail.scope !== 'right-sidebar' || !isActive || selectedDiff) return;
      if (repos.length === 0) return;
      setSearchOpen(true);
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      });
    });
  }, [isActive, selectedDiff, repos.length]);

  const handleToggleSearch = () => {
    setSearchOpen((prev) => {
      const next = !prev;
      if (next) {
        requestAnimationFrame(() => searchInputRef.current?.focus());
      } else {
        setSearchQuery('');
      }
      return next;
    });
  };

  const handleOpenDiff = async (file: GitFileStatus) => {
    if (!selectedRepoRoot) return;
    try {
      const diff = await gitFileDiff(selectedRepoRoot, file.path);
      setSelectedDiff(diff);
      setIsEditingDiff(false);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      showToast(`Failed to open diff: ${message}`);
    }
  };

  if (repos.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-5 text-center gap-2.5 select-none">
        <div
          className={`w-10 h-10 rounded-xl border flex items-center justify-center ${theme.border}`}
        >
          <GitBranch className="w-4 h-4 text-emerald-400" />
        </div>
        <div className="space-y-1">
          <p className="text-xs font-medium">No Git repository detected</p>
          <p className={`text-[11px] leading-relaxed ${theme.mutedText}`}>
            Open or navigate a terminal into a Git repository to inspect changes
            and inline diffs.
          </p>
        </div>
      </div>
    );
  }

  if (selectedDiff) {
    return (
      <EditableDiffViewer
        diff={selectedDiff}
        theme={theme}
        themeId={themeId}
        isActive={isActive}
        onBack={() => {
          setSelectedDiff(null);
          setIsEditingDiff(false);
        }}
        onSaved={(updated) => {
          setSelectedDiff(updated);
          void refreshStatus();
        }}
        onEditingChange={setIsEditingDiff}
      />
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Repository Selector + Branch Badge */}
      <div className={`p-2.5 border-b space-y-2 shrink-0 ${theme.border}`}>
        <div className="flex items-center justify-between gap-2">
          <span
            className={`text-[10px] font-semibold uppercase tracking-wider ${theme.mutedText}`}
          >
            Repository
          </span>
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 truncate max-w-[160px]"
              title={branch}
            >
              <GitBranch className="w-3 h-3 shrink-0" />
              <span className="truncate">{branch || 'HEAD'}</span>
            </span>
            <button
              type="button"
              onClick={handleToggleSearch}
              title="Search changed files"
              aria-label="Toggle changed files search"
              aria-expanded={searchOpen}
              className={`p-1 rounded transition-colors cursor-pointer ${
                searchOpen ? theme.activeBtn : theme.subtleBtn
              }`}
            >
              <Search className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setLocalRefreshTick((t) => t + 1)}
              title="Refresh Git status"
              aria-label="Refresh Git status"
              className={`p-1 rounded transition-colors cursor-pointer ${theme.subtleBtn}`}
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <DropdownSelect
          theme={theme}
          value={selectedRepoRoot}
          options={repos.map((repo) => ({
            value: repo.root,
            label: repo.name,
            badge: repo.branch,
            title: repo.root,
          }))}
          onChange={(nextRoot) => {
            setSelectedRepoRoot(nextRoot);
            setSelectedDiff(null);
            setIsEditingDiff(false);
            setSearchQuery('');
          }}
          ariaLabel="Select Git repository"
          header="Repositories"
        />
      </div>

      {searchOpen && (
        <FindBar
          theme={theme}
          variant="inline"
          inputRef={searchInputRef}
          query={searchQuery}
          onQueryChange={setSearchQuery}
          statusText={
            searchQuery.trim() && changes.length > 0
              ? `${filteredChanges.length}/${changes.length}`
              : undefined
          }
          onClose={() => {
            setSearchOpen(false);
            setSearchQuery('');
          }}
          placeholder="Filter changed files by name or path..."
          ariaLabel="Filter changed files by filename or path"
        />
      )}

      {/* Changed Files List */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {error ? (
          <div className="text-xs text-rose-400 p-2 break-words">{error}</div>
        ) : changes.length === 0 ? (
          <div className={`text-xs text-center py-8 ${theme.mutedText}`}>
            Working tree clean
          </div>
        ) : filteredChanges.length === 0 ? (
          <div className={`text-xs text-center py-8 ${theme.mutedText}`}>
            No matching files
          </div>
        ) : (
          filteredChanges.map((file) => (
            <button
              key={file.path}
              type="button"
              onClick={() => void handleOpenDiff(file)}
              className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-xs transition-colors cursor-pointer ${theme.subtleBtn}`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-4 h-4 rounded text-[10px] font-bold flex items-center justify-center border shrink-0 ${fileBadgeStyle(file.status)}`}
                >
                  {file.status}
                </span>
                <span className="truncate font-mono text-[11px]" title={file.path}>
                  {file.path}
                </span>
              </div>
              <span className="text-[10px] font-mono shrink-0">
                {file.additions > 0 && (
                  <span className="text-emerald-400">+{file.additions}</span>
                )}
                {file.additions > 0 && file.deletions > 0 && ' '}
                {file.deletions > 0 && (
                  <span className="text-rose-400">-{file.deletions}</span>
                )}
              </span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
