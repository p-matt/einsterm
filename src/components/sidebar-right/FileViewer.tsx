import { useEffect, useRef, useState } from 'react';
import { ChevronDown, FileCode2, FileText, Save, Search, X } from 'lucide-react';
import {
  CODE_LANGUAGES,
  detectLanguageId,
  getLanguageLabel,
} from '../../lib/codeLanguages';
import { onFindEvent } from '../../lib/findEvents';
import { writeFileContent } from '../../lib/tauri';
import type { ThemeDefinition, ThemeId } from '../../lib/themes';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import {
  DropdownHeader,
  DropdownItem,
  DropdownPanel,
  useDropdownDismiss,
} from '../ui/Dropdown';
import { FindBar } from '../ui/FindBar';
import {
  CodeMirrorEditor,
  type CodeMirrorHandle,
  type CodeMirrorSearchSummary,
} from './CodeMirrorEditor';

interface FileViewerProps {
  theme: ThemeDefinition;
  themeId: ThemeId;
  isActive: boolean;
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function FileViewer({ theme, themeId, isActive }: FileViewerProps) {
  const openFiles = useWorkspaceStore((s) => s.openFiles);
  const activeFilePath = useWorkspaceStore((s) => s.activeFilePath);
  const setActiveFilePath = useWorkspaceStore((s) => s.setActiveFilePath);
  const closeOpenFile = useWorkspaceStore((s) => s.closeOpenFile);
  const openFileInInspector = useWorkspaceStore((s) => s.openFileInInspector);
  const updateOpenFileContent = useWorkspaceStore((s) => s.updateOpenFileContent);
  const setOpenFileDraft = useWorkspaceStore((s) => s.setOpenFileDraft);
  const setOpenFileLanguage = useWorkspaceStore((s) => s.setOpenFileLanguage);
  const bumpGitRefresh = useWorkspaceStore((s) => s.bumpGitRefresh);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [saving, setSaving] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const langMenuRef = useRef<HTMLDivElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const activeTabRef = useRef<HTMLDivElement | null>(null);

  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [navTick, setNavTick] = useState(0);
  const [findSummary, setFindSummary] = useState<CodeMirrorSearchSummary>({
    count: 0,
    activeIndex: -1,
    error: null,
  });
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const editorHandleRef = useRef<CodeMirrorHandle | null>(null);

  const activeFile = openFiles.find((f) => f.path === activeFilePath) ?? null;

  // Close language popover when switching tabs.
  useEffect(() => {
    setLangMenuOpen(false);
  }, [activeFilePath]);

  // Translate vertical mouse-wheel scrolling on the tab strip into horizontal scroll.
  useEffect(() => {
    const el = tabsRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [openFiles.length]);

  // Keep the active file tab visible inside the horizontal tab strip.
  useEffect(() => {
    activeTabRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
      inline: 'nearest',
    });
  }, [activeFilePath, openFiles.length]);

  const openFindBar = () => {
    const selected = editorHandleRef.current?.getSelectedText() ?? '';
    if (selected && !selected.includes('\n') && selected.length <= 120) {
      setFindQuery(selected);
      setActiveIndex(0);
      setNavTick((t) => t + 1);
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
      if (!activeFile || activeFile.loading || activeFile.error || activeFile.isBinary) {
        return;
      }
      openFindBar();
    });
  }, [activeFile, isActive]);

  useDropdownDismiss(langMenuOpen, langMenuRef, () => setLangMenuOpen(false));

  if (openFiles.length === 0 || !activeFile) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-5 text-center gap-2.5 select-none">
        <div
          className={`w-10 h-10 rounded-xl border flex items-center justify-center ${theme.border}`}
        >
          <FileCode2 className="w-4 h-4 text-sky-400" />
        </div>
        <div className="space-y-1">
          <p className="text-xs font-medium">No file open</p>
          <p className={`text-[11px] leading-relaxed ${theme.mutedText}`}>
            Click any file or search result in the left panel to inspect or edit it
            here.
          </p>
        </div>
      </div>
    );
  }

  const resolvedLanguage =
    activeFile.language ?? detectLanguageId(activeFile.name || activeFile.path);
  const currentContent = activeFile.draft ?? activeFile.content;
  const hasUnsavedChanges =
    activeFile.draft !== undefined && activeFile.draft !== activeFile.content;
  const canEdit =
    !activeFile.loading && !activeFile.error && !activeFile.isBinary;

  const handleSave = async () => {
    if (!canEdit || !hasUnsavedChanges || saving) return;
    setSaving(true);
    try {
      const sizeBytes = await writeFileContent(activeFile.path, currentContent);
      updateOpenFileContent(activeFile.path, currentContent, sizeBytes);
      bumpGitRefresh();
      showToast(`Saved ${activeFile.name}`);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      showToast(`Failed to save: ${message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleStepMatch = (delta: number) => {
    if (findSummary.count <= 0) return;
    setActiveIndex(
      (prev) => (prev + delta + findSummary.count) % findSummary.count,
    );
    setNavTick((t) => t + 1);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      {/* Horizontally Scrollable Open File Tabs */}
      <div
        ref={tabsRef}
        role="tablist"
        aria-label="Open files"
        className={`flex items-center overflow-x-auto et-tabs-scroll border-b shrink-0 select-none ${theme.border}`}
      >
        {openFiles.map((file) => {
          const isActive = file.path === activeFile.path;
          const tabDirty =
            file.draft !== undefined && file.draft !== file.content;
          return (
            <div
              key={file.path}
              ref={isActive ? activeTabRef : undefined}
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveFilePath(file.path)}
              title={file.path}
              className={`group flex items-center gap-1.5 px-2.5 py-1.5 border-r text-[11px] cursor-pointer shrink-0 max-w-[165px] ${
                theme.border
              } ${isActive ? theme.tabActive : theme.mutedText}`}
            >
              <FileText className="w-3 h-3 shrink-0 opacity-70" />
              <span className="truncate">{file.name}</span>
              {tabDirty && (
                <span
                  className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                  title="Unsaved changes"
                />
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  closeOpenFile(file.path);
                }}
                aria-label={`Close ${file.name}`}
                className={`p-0.5 rounded opacity-40 group-hover:opacity-100 cursor-pointer ${
                  theme.isDark ? 'hover:bg-white/10' : 'hover:bg-zinc-200/80'
                }`}
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </div>
          );
        })}
      </div>

      {/* File Action Header */}
      <div
        className={`px-2.5 py-1.5 border-b flex items-center justify-between gap-2 shrink-0 ${theme.border}`}
      >
        <span
          className={`text-[10px] font-mono truncate ${theme.mutedText}`}
          title={activeFile.path}
        >
          {activeFile.path}
        </span>
        {canEdit && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (findOpen) {
                  setFindOpen(false);
                  requestAnimationFrame(() => editorHandleRef.current?.focus());
                } else {
                  openFindBar();
                }
              }}
              title="Find in file"
              aria-label="Toggle find in file"
              aria-expanded={findOpen}
              className={`p-1 rounded transition-colors cursor-pointer ${
                findOpen ? theme.activeBtn : theme.subtleBtn
              }`}
            >
              <Search className="w-3 h-3" />
            </button>

            {hasUnsavedChanges && (
              <>
                <button
                  type="button"
                  onClick={() => setOpenFileDraft(activeFile.path, undefined)}
                  disabled={saving}
                  className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-40 ${theme.subtleBtn}`}
                >
                  Discard
                </button>
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving}
                  className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-blue-600 hover:bg-blue-500 text-white cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3 h-3" />
                  <span>{saving ? 'Saving...' : 'Save'}</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Inline Unified Find Bar */}
      {canEdit && findOpen && (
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
          matchCount={findSummary.count}
          activeIndex={Math.max(0, findSummary.activeIndex)}
          error={findSummary.error}
          onPrev={() => handleStepMatch(-1)}
          onNext={() => handleStepMatch(1)}
          onClose={() => {
            setFindOpen(false);
            requestAnimationFrame(() => editorHandleRef.current?.focus());
          }}
          placeholder="Find in file..."
          ariaLabel="Find in file"
        />
      )}

      {/* CodeMirror Body */}
      <div className={`flex-1 min-h-0 overflow-hidden ${theme.codeBg}`}>
        {activeFile.loading ? (
          <div className={`text-xs text-center py-8 ${theme.mutedText}`}>
            Loading {activeFile.name}...
          </div>
        ) : activeFile.error ? (
          <div className="text-xs text-rose-400 p-4 break-words">
            {activeFile.error}
          </div>
        ) : activeFile.isBinary ? (
          <div className={`text-xs text-center py-8 px-4 ${theme.mutedText}`}>
            Binary file ({formatByteSize(activeFile.sizeBytes)}) — preview not
            available.
          </div>
        ) : (
          <CodeMirrorEditor
            key={activeFile.path}
            value={currentContent}
            language={resolvedLanguage}
            themeId={themeId}
            readOnly={false}
            filePath={activeFile.path}
            sessionKey={activeFile.path}
            isActive={isActive}
            shouldPersistSession={() =>
              useWorkspaceStore
                .getState()
                .openFiles.some((f) => f.path === activeFile.path)
            }
            highlightLine={activeFile.highlightLine}
            highlightTick={activeFile.highlightTick}
            search={{
              open: findOpen,
              query: findQuery,
              caseSensitive,
              useRegex,
              activeIndex,
              navTick,
            }}
            onSearchSummary={setFindSummary}
            editorHandleRef={editorHandleRef}
            onChange={(next) => setOpenFileDraft(activeFile.path, next)}
            onSave={() => {
              if (hasUnsavedChanges) {
                void handleSave();
              }
            }}
            onOpenReference={(path, line) => void openFileInInspector(path, line)}
          />
        )}
      </div>

      {/* Footer with Status + Language Selector */}
      <div
        className={`h-7 px-2.5 border-t flex items-center justify-between text-[10px] shrink-0 select-none ${theme.border} ${theme.mutedText}`}
      >
        <span>
          {hasUnsavedChanges ? 'Modified · ' : ''}UTF-8 ·{' '}
          {formatByteSize(activeFile.sizeBytes)}
        </span>

        <div ref={langMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setLangMenuOpen((open) => !open)}
            aria-expanded={langMenuOpen}
            className={`px-1.5 py-0.5 rounded font-mono font-medium bg-blue-500/15 ${theme.accentText} hover:bg-blue-500/25 flex items-center gap-1 cursor-pointer`}
          >
            <span>{getLanguageLabel(resolvedLanguage)}</span>
            <ChevronDown
              className={`w-3 h-3 opacity-70 transition-transform ${
                langMenuOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {langMenuOpen && (
            <DropdownPanel
              theme={theme}
              align="right"
              side="top"
              role="listbox"
              className="w-40"
            >
              <DropdownHeader theme={theme}>Language</DropdownHeader>
              <div className="max-h-56 overflow-y-auto">
                {CODE_LANGUAGES.map((lang) => (
                  <DropdownItem
                    key={lang.id}
                    theme={theme}
                    role="option"
                    label={lang.label}
                    selected={resolvedLanguage === lang.id}
                    onClick={() => {
                      setOpenFileLanguage(activeFile.path, lang.id);
                      setLangMenuOpen(false);
                    }}
                  />
                ))}
              </div>
            </DropdownPanel>
          )}
        </div>
      </div>
    </div>
  );
}
