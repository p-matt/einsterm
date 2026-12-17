import { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileCode,
  FileText,
  Folder,
  FolderOpen,
  FolderSearch,
  Search,
  X,
} from 'lucide-react';
import { writeClipboardText } from '../../lib/clipboard';
import { filterFiles, gitRepoStatus, listDir, type FileEntry } from '../../lib/tauri';
import type { ThemeDefinition } from '../../lib/themes';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { openContextMenu } from '../ui/ContextMenu';
import { EinsLoader } from '../ui/EinsLoader';

interface FileExplorerProps {
  rootPath: string;
  refreshTick: number;
  theme: ThemeDefinition;
}

const CODE_FILE_RE =
  /\.(rs|ts|tsx|js|jsx|mjs|cjs|json|toml|yml|yaml|css|html|md|py|go|sh|ps1)$/i;

function normalizePathKey(path: string): string {
  return path.replace(/\\/g, '/').toLowerCase();
}

function statusBadgeStyle(status: string): string {
  switch (status) {
    case 'M':
      return 'text-amber-400';
    case 'A':
    case 'U':
      return 'text-emerald-400';
    case 'D':
      return 'text-rose-400';
    case 'R':
      return 'text-sky-400';
    default:
      return '';
  }
}

export function FileExplorer({
  rootPath,
  refreshTick,
  theme,
}: FileExplorerProps) {
  const openFileInInspector = useWorkspaceStore((s) => s.openFileInInspector);
  const activeFilePath = useWorkspaceStore((s) => s.activeFilePath);
  const gitRefreshTick = useWorkspaceStore((s) => s.gitRefreshTick);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [filterQuery, setFilterQuery] = useState('');
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [dirChildren, setDirChildren] = useState<Record<string, FileEntry[]>>({});
  const [filteredEntries, setFilteredEntries] = useState<FileEntry[]>([]);
  const [gitStatusMap, setGitStatusMap] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isPathQuery = /[\\/]/.test(filterQuery.trim());

  // Reset tree cache when the root directory changes.
  useEffect(() => {
    setExpandedDirs({});
    setDirChildren({});
  }, [rootPath]);

  // Load root and any currently expanded folders when rootPath or refreshTick changes.
  useEffect(() => {
    if (!rootPath) return;
    let cancelled = false;

    const loadGitBadges = async () => {
      try {
        const res = await gitRepoStatus(rootPath);
        if (cancelled) return;
        const map: Record<string, string> = {};
        if (res) {
          for (const file of res.files) {
            map[normalizePathKey(file.absPath)] = file.status;
          }
        }
        setGitStatusMap(map);
      } catch {
        if (!cancelled) {
          setGitStatusMap({});
        }
      }
    };

    void loadGitBadges();
    return () => {
      cancelled = true;
    };
  }, [rootPath, refreshTick, gitRefreshTick]);

  // Load root and any currently expanded folders when rootPath or refreshTick changes.
  useEffect(() => {
    if (!rootPath) return;
    let cancelled = false;

    const loadTree = async () => {
      setLoading(true);
      setError(null);
      try {
        const rootEntries = await listDir(rootPath);
        if (cancelled) return;

        const nextMap: Record<string, FileEntry[]> = { [rootPath]: rootEntries };
        const expandedPaths = Object.keys(expandedDirs).filter(
          (p) => expandedDirs[p] && p !== rootPath,
        );

        await Promise.all(
          expandedPaths.map(async (dirPath) => {
            try {
              const children = await listDir(rootPath, dirPath);
              if (!cancelled) {
                nextMap[dirPath] = children;
              }
            } catch {
              // Folder may have been deleted on disk.
            }
          }),
        );

        if (!cancelled) {
          setDirChildren((prev) => ({ ...prev, ...nextMap }));
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadTree();
    return () => {
      cancelled = true;
    };
    // Only re-fetch expanded dirs on root/fs change; expanding a single dir fetches directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootPath, refreshTick]);

  // Debounced filename or path filter query.
  useEffect(() => {
    const trimmed = filterQuery.trim();
    if (!trimmed || !rootPath) {
      setFilteredEntries([]);
      setFiltering(false);
      return;
    }

    let cancelled = false;
    setFiltering(true);
    setError(null);

    const timer = window.setTimeout(async () => {
      try {
        const entries = await filterFiles(rootPath, trimmed, 150);
        if (!cancelled) {
          setFilteredEntries(entries);
          setError(null);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) {
          setFiltering(false);
        }
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [filterQuery, rootPath, refreshTick]);

  const toggleFolder = async (folderPath: string) => {
    const willExpand = !expandedDirs[folderPath];
    setExpandedDirs((prev) => ({ ...prev, [folderPath]: willExpand }));

    if (willExpand && !dirChildren[folderPath]) {
      try {
        const children = await listDir(rootPath, folderPath);
        setDirChildren((prev) => ({ ...prev, [folderPath]: children }));
      } catch {
        // Ignore unreadable subfolder.
      }
    }
  };

  const copyWithFeedback = async (value: string, label: string) => {
    if (await writeClipboardText(value)) {
      showToast(`Copied ${label}`);
    }
  };

  const handleEntryContextMenu = (e: React.MouseEvent, entry: FileEntry) => {
    e.preventDefault();
    e.stopPropagation();

    if (entry.isDir) {
      const isOpen = Boolean(expandedDirs[entry.path]);
      openContextMenu(e.clientX, e.clientY, [
        {
          id: 'toggle-folder',
          label: isOpen ? 'Collapse' : 'Expand',
          onSelect: () => toggleFolder(entry.path),
        },
        { type: 'separator' },
        {
          id: 'copy-path',
          label: 'Copy Path',
          onSelect: () => copyWithFeedback(entry.path, 'path'),
        },
        {
          id: 'copy-relative-path',
          label: 'Copy Relative Path',
          onSelect: () => copyWithFeedback(entry.relativePath, 'relative path'),
        },
        {
          id: 'copy-folder-name',
          label: 'Copy Folder Name',
          onSelect: () => copyWithFeedback(entry.name, 'folder name'),
        },
      ]);
      return;
    }

    openContextMenu(e.clientX, e.clientY, [
      {
        id: 'open-file',
        label: 'Open',
        onSelect: () => openFileInInspector(entry.path),
      },
      { type: 'separator' },
      {
        id: 'copy-path',
        label: 'Copy Path',
        onSelect: () => copyWithFeedback(entry.path, 'path'),
      },
      {
        id: 'copy-relative-path',
        label: 'Copy Relative Path',
        onSelect: () => copyWithFeedback(entry.relativePath, 'relative path'),
      },
      {
        id: 'copy-file-name',
        label: 'Copy File Name',
        onSelect: () => copyWithFeedback(entry.name, 'file name'),
      },
    ]);
  };

  const renderNodes = (entries: FileEntry[], depth: number) =>
    entries.map((entry) => {
      if (entry.isDir) {
        const isOpen = Boolean(expandedDirs[entry.path]);
        const children = dirChildren[entry.path] ?? [];
        return (
          <div key={entry.path}>
            <button
              type="button"
              onClick={() => void toggleFolder(entry.path)}
              onContextMenu={(e) => handleEntryContextMenu(e, entry)}
              style={{ paddingLeft: `${depth * 12 + 8}px` }}
              className={`w-full flex items-center gap-1.5 py-1 pr-2 text-xs rounded-md transition-colors cursor-pointer ${theme.subtleBtn}`}
            >
              {isOpen ? (
                <ChevronDown className="w-3.5 h-3.5 opacity-60 shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 opacity-60 shrink-0" />
              )}
              {isOpen ? (
                <FolderOpen className={`w-3.5 h-3.5 ${theme.accentText} shrink-0`} />
              ) : (
                <Folder className={`w-3.5 h-3.5 ${theme.accentText} shrink-0`} />
              )}
              <span className="truncate font-medium">{entry.name}</span>
            </button>
            {isOpen && renderNodes(children, depth + 1)}
          </div>
        );
      }

      const isCode = CODE_FILE_RE.test(entry.name);
      const isSelected = activeFilePath === entry.path;
      const gitStatus = gitStatusMap[normalizePathKey(entry.path)];

      return (
        <button
          key={entry.path}
          type="button"
          onClick={() => void openFileInInspector(entry.path)}
          onContextMenu={(e) => handleEntryContextMenu(e, entry)}
          style={{ paddingLeft: `${depth * 12 + 24}px` }}
          className={`w-full flex items-center justify-between gap-2 py-1 pr-2.5 text-xs rounded-md transition-colors cursor-pointer ${
            isSelected ? theme.activeBtn : theme.subtleBtn
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            {isCode ? (
              <FileCode className="w-3.5 h-3.5 text-sky-400/80 shrink-0" />
            ) : (
              <FileText className="w-3.5 h-3.5 opacity-60 shrink-0" />
            )}
            <span className="truncate">{entry.name}</span>
          </div>
          {gitStatus && (
            <span
              className={`text-[10px] font-mono font-bold shrink-0 ${statusBadgeStyle(gitStatus)}`}
            >
              {gitStatus}
            </span>
          )}
        </button>
      );
    });

  const rootEntries = dirChildren[rootPath] ?? [];

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className={`px-2.5 pb-2.5 border-b space-y-1.5 ${theme.border}`}>
        <div className="relative">
          {isPathQuery ? (
            <FolderSearch
              className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--et-accent)]"
            />
          ) : (
            <Search
              className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 ${theme.mutedText}`}
            />
          )}
          <input
            type="text"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="Filter by name or /path..."
            aria-label="Filter files by filename or path"
            className={`w-full text-xs pl-8 pr-6 py-1.5 rounded-md border outline-none ${theme.inputBg}`}
          />
          {filterQuery && (
            <button
              type="button"
              onClick={() => setFilterQuery('')}
              aria-label="Clear filter"
              className="absolute right-2 top-1/2 -translate-y-1/2 opacity-50 hover:opacity-100 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
        {filterQuery.trim() && !filtering && !error && (
          <div className={`text-[10px] px-0.5 ${theme.mutedText}`}>
            {isPathQuery ? 'Path' : 'Filename'} · {filteredEntries.length} file
            {filteredEntries.length === 1 ? '' : 's'}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-1.5">
        {error ? (
          <div className="text-xs text-rose-400 p-2 break-words">{error}</div>
        ) : filterQuery.trim() ? (
          filtering ? (
            <EinsLoader
              size="md"
              label={isPathQuery ? `Scanning ${filterQuery.trim()}...` : 'Filtering files...'}
              labelClassName={theme.mutedText}
              className="py-10 px-3"
            />
          ) : filteredEntries.length === 0 ? (
            <div className={`text-xs text-center py-8 ${theme.mutedText}`}>
              No matching files
            </div>
          ) : (
            filteredEntries.map((entry) => {
              const isCode = CODE_FILE_RE.test(entry.name);
              const isSelected = activeFilePath === entry.path;
              const gitStatus = gitStatusMap[normalizePathKey(entry.path)];
              return (
                <button
                  key={entry.path}
                  type="button"
                  onClick={() => void openFileInInspector(entry.path)}
                  onContextMenu={(e) => handleEntryContextMenu(e, entry)}
                  className={`w-full flex flex-col items-start px-2.5 py-1.5 rounded-md text-xs transition-colors cursor-pointer ${
                    isSelected ? theme.activeBtn : theme.subtleBtn
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 w-full min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {isCode ? (
                        <FileCode className="w-3.5 h-3.5 text-sky-400/80 shrink-0" />
                      ) : (
                        <FileText className="w-3.5 h-3.5 opacity-60 shrink-0" />
                      )}
                      <span className="truncate font-medium">{entry.name}</span>
                    </div>
                    {gitStatus && (
                      <span
                        className={`text-[10px] font-mono font-bold shrink-0 ${statusBadgeStyle(gitStatus)}`}
                      >
                        {gitStatus}
                      </span>
                    )}
                  </div>
                  <span
                    className={`text-[10px] font-mono truncate w-full text-left pl-5 ${theme.mutedText}`}
                  >
                    {entry.relativePath}
                  </span>
                </button>
              );
            })
          )
        ) : loading && rootEntries.length === 0 ? (
          <EinsLoader
            size="md"
            label="Loading files..."
            labelClassName={theme.mutedText}
            className="py-10"
          />
        ) : rootEntries.length === 0 ? (
          <div className={`text-xs text-center py-8 ${theme.mutedText}`}>
            Empty directory
          </div>
        ) : (
          renderNodes(rootEntries, 0)
        )}
      </div>
    </div>
  );
}
