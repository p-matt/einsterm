import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronUp, Edit3, Save, Search, UnfoldVertical } from 'lucide-react';
import { detectLanguageId } from '../../lib/codeLanguages';
import {
  buildDiffRenderItems,
  DIFF_EXPAND_STEP,
  getExpandSubRange,
  getSearchRevealRange,
} from '../../lib/diffView';
import { onFindEvent } from '../../lib/findEvents';
import { findTextMatches, type TextMatchRange } from '../../lib/textSearch';
import { gitFileDiff, writeFileContent, type GitFileDiff } from '../../lib/tauri';
import type { ThemeDefinition, ThemeId } from '../../lib/themes';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { FindBar } from '../ui/FindBar';
import {
  CodeMirrorEditor,
  type CodeMirrorHandle,
  type CodeMirrorSearchSummary,
} from './CodeMirrorEditor';

interface EditableDiffViewerProps {
  diff: GitFileDiff;
  theme: ThemeDefinition;
  themeId: ThemeId;
  isActive: boolean;
  onBack: () => void;
  onSaved: (updated: GitFileDiff) => void;
  onEditingChange?: (editing: boolean) => void;
}

interface DiffMatchHit {
  lineIndex: number;
  from: number;
  to: number;
}

function statusPillClass(status: string): string {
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

function renderDiffLineText(
  text: string,
  ranges: Array<TextMatchRange & { isActive: boolean }> | undefined,
): React.ReactNode {
  if (!ranges || ranges.length === 0) {
    return text;
  }

  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (let i = 0; i < ranges.length; i += 1) {
    const r = ranges[i];
    if (r.from > cursor) {
      parts.push(text.slice(cursor, r.from));
    }
    parts.push(
      <mark
        key={`${r.from}-${r.to}-${i}`}
        className={`rounded-xs text-inherit ${
          r.isActive
            ? 'bg-blue-500/45 ring-1 ring-blue-400'
            : 'bg-amber-400/25'
        }`}
      >
        {text.slice(r.from, r.to)}
      </mark>,
    );
    cursor = r.to;
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts;
}

export function EditableDiffViewer({
  diff,
  theme,
  themeId,
  isActive,
  onBack,
  onSaved,
  onEditingChange,
}: EditableDiffViewerProps) {
  const updateOpenFileContent = useWorkspaceStore((s) => s.updateOpenFileContent);
  const openFileInInspector = useWorkspaceStore((s) => s.openFileInInspector);
  const bumpGitRefresh = useWorkspaceStore((s) => s.bumpGitRefresh);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(diff.currentContent);
  const [editInitialLine, setEditInitialLine] = useState<number | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [expandedRanges, setExpandedRanges] = useState<Record<string, boolean>>({});

  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [navTick, setNavTick] = useState(0);
  const [editorSummary, setEditorSummary] = useState<CodeMirrorSearchSummary>({
    count: 0,
    activeIndex: -1,
    error: null,
  });

  const findInputRef = useRef<HTMLInputElement | null>(null);
  const editorHandleRef = useRef<CodeMirrorHandle | null>(null);
  const diffScrollRef = useRef<HTMLDivElement | null>(null);
  const savedDiffScrollTopRef = useRef<number | null>(null);
  const diffLineRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  useEffect(() => {
    setExpandedRanges({});
    setIsEditing(false);
    setEditInitialLine(undefined);
    savedDiffScrollTopRef.current = null;
    setDraft(diff.currentContent);
    onEditingChange?.(false);
    // Reset only when switching to a different file path/repo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diff.repoRoot, diff.path]);

  useEffect(() => {
    if (!isEditing) {
      setDraft(diff.currentContent);
    }
  }, [diff.currentContent, isEditing]);

  const openFindBar = () => {
    if (isEditing) {
      const selected = editorHandleRef.current?.getSelectedText() ?? '';
      if (selected && !selected.includes('\n') && selected.length <= 120) {
        setFindQuery(selected);
        setActiveIndex(0);
        setNavTick((t) => t + 1);
      }
    }
    setFindOpen(true);
    requestAnimationFrame(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    });
  };

  useEffect(() => {
    return onFindEvent((detail) => {
      if (detail.scope !== 'right-sidebar' || !isActive) return;
      if (diff.isBinary && !isEditing) return;
      openFindBar();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, isEditing, diff.isBinary]);

  const diffItems = useMemo(
    () => buildDiffRenderItems(diff.lines, expandedRanges, 3),
    [diff.lines, expandedRanges],
  );

  // Compute match ranges across diff lines when viewing the diff.
  const diffSearch = useMemo(() => {
    if (isEditing || !findOpen || !findQuery) {
      return { hits: [] as DiffMatchHit[], error: null as string | null };
    }
    const hits: DiffMatchHit[] = [];
    for (let i = 0; i < diff.lines.length; i += 1) {
      const { matches, error } = findTextMatches(diff.lines[i].text, findQuery, {
        caseSensitive,
        useRegex,
      });
      if (error) {
        return { hits: [] as DiffMatchHit[], error };
      }
      for (const m of matches) {
        hits.push({ lineIndex: i, from: m.from, to: m.to });
        if (hits.length >= 5000) {
          return { hits, error: null as string | null };
        }
      }
    }
    return { hits, error: null as string | null };
  }, [isEditing, findOpen, findQuery, caseSensitive, useRegex, diff.lines]);

  const clampedDiffIndex =
    diffSearch.hits.length > 0
      ? ((activeIndex % diffSearch.hits.length) + diffSearch.hits.length) %
        diffSearch.hits.length
      : -1;

  const activeDiffHit =
    clampedDiffIndex >= 0 ? diffSearch.hits[clampedDiffIndex] : null;

  // Group diff highlights by lineIndex for fast line rendering.
  const diffLineHighlights = useMemo(() => {
    const map = new Map<number, Array<TextMatchRange & { isActive: boolean }>>();
    for (let i = 0; i < diffSearch.hits.length; i += 1) {
      const hit = diffSearch.hits[i];
      const arr = map.get(hit.lineIndex) ?? [];
      arr.push({
        from: hit.from,
        to: hit.to,
        isActive: i === clampedDiffIndex,
      });
      map.set(hit.lineIndex, arr);
    }
    return map;
  }, [diffSearch.hits, clampedDiffIndex]);

  const expandRange = (from: number, to: number) => {
    setExpandedRanges((prev) => ({ ...prev, [`${from}-${to}`]: true }));
  };

  // Auto-expand collapsed diff hunks and scroll the active diff match into view.
  useEffect(() => {
    if (isEditing || !findOpen || !activeDiffHit) return;

    const targetIdx = activeDiffHit.lineIndex;
    const hiddenExpander = diffItems.find(
      (item): item is Extract<typeof item, { kind: 'expander' }> =>
        item.kind === 'expander' && targetIdx >= item.start && targetIdx <= item.end,
    );
    if (hiddenExpander) {
      const reveal = getSearchRevealRange(
        hiddenExpander.start,
        hiddenExpander.end,
        targetIdx,
      );
      expandRange(reveal.from, reveal.to);
      return;
    }

    requestAnimationFrame(() => {
      diffLineRefs.current.get(targetIdx)?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    });
  }, [isEditing, findOpen, activeDiffHit, diffItems, navTick]);

  const setEditingState = (next: boolean) => {
    setIsEditing(next);
    onEditingChange?.(next);
  };

  const resolveVisibleNewLine = (): number | undefined => {
    const container = diffScrollRef.current;
    if (container) {
      const containerRect = container.getBoundingClientRect();
      for (const item of diffItems) {
        if (item.kind !== 'line') continue;
        const el = diffLineRefs.current.get(item.index);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.bottom > containerRect.top + 2) {
          if (item.line.newNum !== null) {
            return item.line.newNum;
          }
          for (let i = item.index + 1; i < diff.lines.length; i += 1) {
            if (diff.lines[i].newNum !== null) {
              return diff.lines[i].newNum ?? 1;
            }
          }
          for (let i = item.index - 1; i >= 0; i -= 1) {
            if (diff.lines[i].newNum !== null) {
              return diff.lines[i].newNum ?? 1;
            }
          }
          return 1;
        }
      }
    }

    const firstVisible = diffItems.find(
      (item): item is Extract<typeof item, { kind: 'line' }> =>
        item.kind === 'line' && item.line.newNum !== null,
    );
    return firstVisible?.line.newNum ?? 1;
  };

  const handleSave = async () => {
    if (saving || diff.isBinary) return;
    setSaving(true);
    try {
      const bytes = await writeFileContent(diff.absPath, draft);
      updateOpenFileContent(diff.absPath, draft, bytes);
      bumpGitRefresh();
      const updated = await gitFileDiff(diff.repoRoot, diff.path);
      setExpandedRanges({});
      setEditingState(false);
      onSaved(updated);
      showToast(`Saved & updated diff for ${diff.path}`);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      showToast(`Failed to save: ${message}`);
    } finally {
      setSaving(false);
    }
  };

  const matchCount = isEditing ? editorSummary.count : diffSearch.hits.length;
  const displayActiveIndex = isEditing
    ? Math.max(0, editorSummary.activeIndex)
    : Math.max(0, clampedDiffIndex);
  const searchError = isEditing ? editorSummary.error : diffSearch.error;

  const handleStepMatch = (delta: number) => {
    if (matchCount <= 0) return;
    setActiveIndex((prev) => (prev + delta + matchCount) % matchCount);
    setNavTick((t) => t + 1);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Header Toolbar */}
      <div
        className={`px-2.5 py-2 border-b flex items-center justify-between gap-2 shrink-0 ${theme.border}`}
      >
        <button
          type="button"
          onClick={() => {
            setEditingState(false);
            onBack();
          }}
          className={`flex items-center gap-1 text-xs font-medium px-1.5 py-1 rounded transition-colors cursor-pointer ${theme.subtleBtn}`}
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Changes</span>
        </button>

        {!diff.isBinary && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (findOpen) {
                  setFindOpen(false);
                  if (isEditing) {
                    requestAnimationFrame(() => editorHandleRef.current?.focus());
                  }
                } else {
                  openFindBar();
                }
              }}
              title="Find in file"
              aria-label="Toggle find"
              aria-expanded={findOpen}
              className={`p-1 rounded transition-colors cursor-pointer ${
                findOpen ? theme.activeBtn : theme.subtleBtn
              }`}
            >
              <Search className="w-3 h-3" />
            </button>

            {isEditing ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setDraft(diff.currentContent);
                    setEditingState(false);
                    const savedTop = savedDiffScrollTopRef.current;
                    if (savedTop !== null) {
                      requestAnimationFrame(() => {
                        if (diffScrollRef.current) {
                          diffScrollRef.current.scrollTop = savedTop;
                        }
                      });
                    }
                  }}
                  disabled={saving}
                  className={`px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-40 ${theme.subtleBtn}`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving}
                  className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-blue-600 hover:bg-blue-500 text-white cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3 h-3" />
                  <span>{saving ? 'Saving...' : 'Save'}</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  savedDiffScrollTopRef.current = diffScrollRef.current?.scrollTop ?? null;
                  setEditInitialLine(resolveVisibleNewLine());
                  setDraft(diff.currentContent);
                  setEditingState(true);
                }}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${theme.subtleBtn}`}
              >
                <Edit3 className="w-3 h-3" />
                <span>Edit</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* File Path + Stats Bar */}
      <div
        className={`px-2.5 py-1.5 border-b text-[10px] font-mono flex items-center justify-between gap-2 shrink-0 ${theme.border} ${theme.mutedText}`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`w-4 h-4 rounded text-[9px] font-bold flex items-center justify-center border shrink-0 ${statusPillClass(diff.status)}`}
          >
            {diff.status}
          </span>
          <span className="truncate" title={diff.path}>
            {diff.path}
          </span>
        </div>
        <span className="shrink-0">
          <span className="text-emerald-400">+{diff.additions}</span>{' '}
          <span className="text-rose-400">-{diff.deletions}</span>
        </span>
      </div>

      {/* Inline Unified Find Bar */}
      {!diff.isBinary && findOpen && (
        <FindBar
          theme={theme}
          variant="inline"
          inputRef={findInputRef}
          query={findQuery}
          onQueryChange={(next) => {
            setFindQuery(next);
            setActiveIndex(0);
          }}
          caseSensitive={caseSensitive}
          onToggleCaseSensitive={() => {
            setCaseSensitive((v) => !v);
            setActiveIndex(0);
          }}
          useRegex={useRegex}
          onToggleRegex={() => {
            setUseRegex((v) => !v);
            setActiveIndex(0);
          }}
          matchCount={matchCount}
          activeIndex={displayActiveIndex}
          error={searchError}
          onPrev={() => handleStepMatch(-1)}
          onNext={() => handleStepMatch(1)}
          onClose={() => {
            setFindOpen(false);
            if (isEditing) {
              requestAnimationFrame(() => editorHandleRef.current?.focus());
            }
          }}
          placeholder={isEditing ? 'Find in file...' : 'Find in diff...'}
          ariaLabel={isEditing ? 'Find in file' : 'Find in diff'}
        />
      )}

      {/* Body: CodeMirror Edit Mode OR GitHub-Style Expandable Diff */}
      {isEditing ? (
        <div className={`flex-1 min-h-0 overflow-hidden ${theme.codeBg}`}>
          <CodeMirrorEditor
            key={`diff-edit-${diff.absPath}`}
            value={draft}
            language={detectLanguageId(diff.path)}
            themeId={themeId}
            readOnly={false}
            filePath={diff.absPath}
            initialLine={editInitialLine}
            search={{
              open: findOpen,
              query: findQuery,
              caseSensitive,
              useRegex,
              activeIndex,
              navTick,
            }}
            onSearchSummary={setEditorSummary}
            editorHandleRef={editorHandleRef}
            onChange={setDraft}
            onSave={() => void handleSave()}
            onOpenReference={(path, line) => void openFileInInspector(path, line)}
          />
        </div>
      ) : diff.isBinary ? (
        <div className={`flex-1 flex items-center justify-center p-6 text-xs ${theme.mutedText}`}>
          Binary file diff is not available.
        </div>
      ) : diff.lines.length === 0 ? (
        <div className={`flex-1 flex items-center justify-center p-6 text-xs ${theme.mutedText}`}>
          No differences from HEAD
        </div>
      ) : (
        <div
          ref={diffScrollRef}
          className={`flex-1 overflow-auto font-mono text-[11px] ${theme.codeBg}`}
        >
          {diff.additions === 0 && diff.deletions === 0 && (
            <div
              className={`px-2.5 py-1.5 border-b text-[10px] font-sans ${theme.border} ${theme.mutedText}`}
            >
              No differences from HEAD
            </div>
          )}
          {diffItems.map((item) => {
            if (item.kind === 'expander') {
              const rowSurface = `${theme.border} ${
                theme.isDark
                  ? 'bg-blue-500/10 text-blue-300'
                  : 'bg-blue-50 text-blue-700'
              }`;
              const btnHover = theme.isDark
                ? 'hover:bg-blue-500/20'
                : 'hover:bg-blue-100';

              if (item.count <= DIFF_EXPAND_STEP) {
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => expandRange(item.start, item.end)}
                    className={`w-full py-1 px-2.5 flex items-center gap-2 text-[10px] font-sans border-y transition-colors cursor-pointer ${rowSurface} ${btnHover}`}
                  >
                    <UnfoldVertical className="w-3 h-3 shrink-0" />
                    <span>
                      + Expand {item.count} hidden line{item.count > 1 ? 's' : ''}
                    </span>
                  </button>
                );
              }

              if (item.position === 'top') {
                const sub = getExpandSubRange(item.start, item.end, 'up');
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => expandRange(sub.from, sub.to)}
                    className={`w-full py-1 px-2.5 flex items-center gap-2 text-[10px] font-sans border-y transition-colors cursor-pointer ${rowSurface} ${btnHover}`}
                  >
                    <ChevronUp className="w-3 h-3 shrink-0" />
                    <span>
                      Expand {DIFF_EXPAND_STEP} lines up ({item.count} hidden)
                    </span>
                  </button>
                );
              }

              if (item.position === 'bottom') {
                const sub = getExpandSubRange(item.start, item.end, 'down');
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => expandRange(sub.from, sub.to)}
                    className={`w-full py-1 px-2.5 flex items-center gap-2 text-[10px] font-sans border-y transition-colors cursor-pointer ${rowSurface} ${btnHover}`}
                  >
                    <ChevronDown className="w-3 h-3 shrink-0" />
                    <span>
                      Expand {DIFF_EXPAND_STEP} lines down ({item.count} hidden)
                    </span>
                  </button>
                );
              }

              const downSub = getExpandSubRange(item.start, item.end, 'down');
              const upSub = getExpandSubRange(item.start, item.end, 'up');
              return (
                <div
                  key={item.key}
                  className={`w-full flex items-center justify-between text-[10px] font-sans border-y ${rowSurface}`}
                >
                  <button
                    type="button"
                    title={`Expand ${DIFF_EXPAND_STEP} lines down`}
                    onClick={() => expandRange(downSub.from, downSub.to)}
                    className={`py-1 px-2.5 flex items-center gap-1 font-medium transition-colors cursor-pointer ${btnHover}`}
                  >
                    <ChevronDown className="w-3 h-3 shrink-0" />
                    <span>+{DIFF_EXPAND_STEP}</span>
                  </button>
                  <span className="px-2 opacity-75 select-none">
                    {item.count} hidden lines
                  </span>
                  <button
                    type="button"
                    title={`Expand ${DIFF_EXPAND_STEP} lines up`}
                    onClick={() => expandRange(upSub.from, upSub.to)}
                    className={`py-1 px-2.5 flex items-center gap-1 font-medium transition-colors cursor-pointer ${btnHover}`}
                  >
                    <ChevronUp className="w-3 h-3 shrink-0" />
                    <span>+{DIFF_EXPAND_STEP}</span>
                  </button>
                </div>
              );
            }

            const { line, index } = item;
            const highlights = diffLineHighlights.get(index);
            return (
              <div
                key={index}
                ref={(el) => {
                  if (el) diffLineRefs.current.set(index, el);
                  else diffLineRefs.current.delete(index);
                }}
                className={`flex px-2 py-0.5 leading-relaxed ${
                  line.kind === 'add'
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : line.kind === 'del'
                      ? 'bg-rose-500/15 text-rose-400'
                      : theme.mutedText
                }`}
              >
                <span className="w-7 text-right pr-2 opacity-45 select-none shrink-0">
                  {line.oldNum ?? ''}
                </span>
                <span className="w-7 text-right pr-2 opacity-45 select-none shrink-0">
                  {line.newNum ?? ''}
                </span>
                <span className="w-3.5 font-bold select-none shrink-0">
                  {line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}
                </span>
                <span className="whitespace-pre">
                  {renderDiffLineText(line.text, highlights)}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
