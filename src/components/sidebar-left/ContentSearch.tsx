import { useEffect, useMemo, useState } from 'react';
import { FileX, MoreHorizontal, Search, X } from 'lucide-react';
import { writeClipboardText } from '../../lib/clipboard';
import { searchContent, type SearchMatch } from '../../lib/tauri';
import type { ThemeDefinition } from '../../lib/themes';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { openContextMenu } from '../ui/ContextMenu';
import { EinsLoader } from '../ui/EinsLoader';

interface ContentSearchProps {
  rootPath: string;
  theme: ThemeDefinition;
}

export function ContentSearch({ rootPath, theme }: ContentSearchProps) {
  const openFileInInspector = useWorkspaceStore((s) => s.openFileInInspector);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [includePattern, setIncludePattern] = useState('');
  const [excludePattern, setExcludePattern] = useState('');
  const [useIgnoreFiles, setUseIgnoreFiles] = useState(true);
  const [matches, setMatches] = useState<SearchMatch[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const trimmed = query;
    if (!trimmed.trim() || !rootPath) {
      setMatches([]);
      setTruncated(false);
      setError(null);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);

    const timer = window.setTimeout(async () => {
      try {
        const result = await searchContent({
          root: rootPath,
          query: trimmed,
          caseSensitive,
          useRegex,
          includePattern,
          excludePattern,
          useIgnoreFiles,
          maxResults: 200,
        });
        if (!cancelled) {
          setMatches(result.matches);
          setTruncated(result.truncated);
          setError(null);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setMatches([]);
          setTruncated(false);
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) {
          setSearching(false);
        }
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    query,
    caseSensitive,
    useRegex,
    includePattern,
    excludePattern,
    useIgnoreFiles,
    rootPath,
  ]);

  const dirName = rootPath.split(/[\\/]/).filter(Boolean).pop() || rootPath;
  const hasActiveFilters = Boolean(
    includePattern.trim() || excludePattern.trim() || !useIgnoreFiles,
  );
  const uniqueFileCount = useMemo(
    () => new Set(matches.map((m) => m.path)).size,
    [matches],
  );

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className={`px-2.5 pb-2.5 border-b space-y-1.5 ${theme.border}`}>
        <div className="relative flex items-center">
          <Search className={`w-3.5 h-3.5 absolute left-2.5 ${theme.mutedText}`} />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search in files..."
            aria-label="Search in files"
            className={`w-full text-xs pl-8 pr-14 py-1.5 rounded-md border outline-none ${theme.inputBg}`}
          />
          <div className="absolute right-1.5 flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setCaseSensitive((v) => !v)}
              title="Match Case"
              aria-label="Toggle case sensitive"
              aria-pressed={caseSensitive}
              className={`px-1 py-0.5 rounded text-[10px] font-mono font-semibold cursor-pointer ${
                caseSensitive ? theme.activeBtn : theme.mutedText
              }`}
            >
              Aa
            </button>
            <button
              type="button"
              onClick={() => setUseRegex((v) => !v)}
              title="Use Regular Expression"
              aria-label="Toggle regular expression"
              aria-pressed={useRegex}
              className={`px-1 py-0.5 rounded text-[10px] font-mono font-semibold cursor-pointer ${
                useRegex ? theme.activeBtn : theme.mutedText
              }`}
            >
              .*
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 min-h-[18px]">
          <div className={`text-[10px] px-0.5 truncate ${theme.mutedText}`}>
            {query.trim() && !error && !searching ? (
              <>
                {matches.length}
                {truncated ? '+' : ''} result{matches.length === 1 ? '' : 's'} in{' '}
                {uniqueFileCount} file{uniqueFileCount === 1 ? '' : 's'}
              </>
            ) : hasActiveFilters && !showDetails ? (
              'Path filters active'
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            title="Toggle Search Details"
            aria-label="Toggle Search Details"
            aria-expanded={showDetails}
            className={`p-0.5 rounded transition-colors cursor-pointer shrink-0 ${
              showDetails || hasActiveFilters ? theme.activeBtn : theme.subtleBtn
            }`}
          >
            <MoreHorizontal className="w-3.5 h-3.5" />
          </button>
        </div>

        {showDetails && (
          <div className="space-y-1.5 pt-0.5">
            <div>
              <label
                htmlFor="einsterm-search-include"
                className={`block text-[10px] mb-0.5 px-0.5 ${theme.mutedText}`}
              >
                files to include
              </label>
              <div className="relative">
                <input
                  id="einsterm-search-include"
                  type="text"
                  value={includePattern}
                  onChange={(e) => setIncludePattern(e.target.value)}
                  placeholder="e.g. *.ts, src/**/include"
                  className={`w-full text-[11px] font-mono px-2 pr-6 py-1 rounded border outline-none ${theme.inputBg}`}
                />
                {includePattern && (
                  <button
                    type="button"
                    onClick={() => setIncludePattern('')}
                    aria-label="Clear files to include"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 opacity-50 hover:opacity-100 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            <div>
              <label
                htmlFor="einsterm-search-exclude"
                className={`block text-[10px] mb-0.5 px-0.5 ${theme.mutedText}`}
              >
                files to exclude
              </label>
              <div className="relative flex items-center">
                <input
                  id="einsterm-search-exclude"
                  type="text"
                  value={excludePattern}
                  onChange={(e) => setExcludePattern(e.target.value)}
                  placeholder="e.g. *.lock, dist, tests"
                  className={`w-full text-[11px] font-mono pl-2 pr-12 py-1 rounded border outline-none ${theme.inputBg}`}
                />
                <div className="absolute right-1.5 flex items-center gap-0.5">
                  {excludePattern && (
                    <button
                      type="button"
                      onClick={() => setExcludePattern('')}
                      aria-label="Clear files to exclude"
                      className="opacity-50 hover:opacity-100 cursor-pointer p-0.5"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setUseIgnoreFiles((v) => !v)}
                    title="Use Exclude Settings and Ignore Files"
                    aria-label="Toggle ignore files"
                    aria-pressed={useIgnoreFiles}
                    className={`p-0.5 rounded transition-colors cursor-pointer ${
                      useIgnoreFiles ? theme.activeBtn : theme.mutedText
                    }`}
                  >
                    <FileX className="w-3 h-3" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-1.5 space-y-1.5">
        {!query.trim() ? (
          <div className={`text-xs text-center py-8 ${theme.mutedText}`}>
            Type to search across {dirName}
          </div>
        ) : error ? (
          <div className="text-xs text-rose-400 p-2 break-words">{error}</div>
        ) : searching && matches.length === 0 ? (
          <EinsLoader
            size="md"
            label="Searching..."
            labelClassName={theme.mutedText}
            className="py-10"
          />
        ) : matches.length === 0 ? (
          <div className={`text-xs text-center py-8 ${theme.mutedText}`}>
            No results found
          </div>
        ) : (
          matches.map((match, index) => {
            const before = match.lineText.slice(0, match.matchStart);
            const hit = match.lineText.slice(match.matchStart, match.matchEnd);
            const after = match.lineText.slice(match.matchEnd);

            const copyWithFeedback = async (value: string, label: string) => {
              if (await writeClipboardText(value)) {
                showToast(`Copied ${label}`);
              }
            };

            const fileName =
              match.relativePath.split('/').pop() || match.relativePath;

            return (
              <button
                key={`${match.path}-${match.lineNumber}-${index}`}
                type="button"
                onClick={() =>
                  void openFileInInspector(match.path, match.lineNumber)
                }
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  openContextMenu(e.clientX, e.clientY, [
                    {
                      id: 'open-at-line',
                      label: `Open at Line ${match.lineNumber}`,
                      onSelect: () =>
                        openFileInInspector(match.path, match.lineNumber),
                    },
                    { type: 'separator' },
                    {
                      id: 'copy-path',
                      label: 'Copy Path',
                      onSelect: () => copyWithFeedback(match.path, 'path'),
                    },
                    {
                      id: 'copy-relative-path',
                      label: 'Copy Relative Path',
                      onSelect: () =>
                        copyWithFeedback(match.relativePath, 'relative path'),
                    },
                    {
                      id: 'copy-file-name',
                      label: 'Copy File Name',
                      onSelect: () => copyWithFeedback(fileName, 'file name'),
                    },
                    {
                      id: 'copy-line',
                      label: 'Copy Line',
                      onSelect: () => copyWithFeedback(match.lineText, 'line'),
                    },
                  ]);
                }}
                className={`w-full text-left p-2 rounded-md border transition-colors cursor-pointer ${theme.border} ${theme.subtleBtn}`}
              >
                <div className="flex items-center justify-between text-[11px] mb-1 gap-2">
                  <span className={`font-medium ${theme.accentText} truncate`}>
                    {match.relativePath}
                  </span>
                  <span className={`font-mono text-[10px] shrink-0 ${theme.mutedText}`}>
                    :{match.lineNumber}
                  </span>
                </div>
                <div className="font-mono text-[11px] truncate opacity-85">
                  <span>{before}</span>
                  {hit && (
                    <mark className="bg-blue-500/25 text-inherit rounded px-0.5">
                      {hit}
                    </mark>
                  )}
                  <span>{after}</span>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
