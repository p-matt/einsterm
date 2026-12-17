import { useEffect, useRef, type MutableRefObject } from 'react';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  redo,
} from '@codemirror/commands';
import {
  Compartment,
  EditorSelection,
  EditorState,
  StateEffect,
  StateField,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import {
  IS_MAC,
  MOD_LABEL,
  readClipboardText,
  writeClipboardText,
} from '../../lib/clipboard';
import { getLanguageExtension, type CodeLanguageId } from '../../lib/codeLanguages';
import { createCodeMirrorTheme } from '../../lib/codeMirrorTheme';
import { findReferenceAtPos } from '../../lib/codeReferences';
import { getEditorSession, saveEditorSession } from '../../lib/editorSessionCache';
import { findTextMatches, type TextMatchRange } from '../../lib/textSearch';
import { resolveFileReference, type ResolvedReference } from '../../lib/tauri';
import type { ThemeId } from '../../lib/themes';
import { openContextMenu } from '../ui/ContextMenu';

export interface CodeMirrorSearchSpec {
  open: boolean;
  query: string;
  caseSensitive: boolean;
  useRegex: boolean;
  activeIndex: number;
  navTick: number;
}

export interface CodeMirrorSearchSummary {
  count: number;
  activeIndex: number;
  error: string | null;
}

export interface CodeMirrorHandle {
  focus: () => void;
  getSelectedText: () => string;
}

interface CodeMirrorEditorProps {
  value: string;
  language: CodeLanguageId;
  themeId: ThemeId;
  readOnly: boolean;
  filePath?: string;
  sessionKey?: string;
  isActive?: boolean;
  shouldPersistSession?: () => boolean;
  initialLine?: number;
  highlightLine?: number;
  highlightTick?: number;
  search?: CodeMirrorSearchSpec;
  onSearchSummary?: (summary: CodeMirrorSearchSummary) => void;
  editorHandleRef?: MutableRefObject<CodeMirrorHandle | null>;
  onChange?: (next: string) => void;
  onSave?: () => void;
  onOpenReference?: (path: string, lineNumber?: number) => void;
}

const languageComp = new Compartment();
const themeComp = new Compartment();
const readOnlyComp = new Compartment();
const callbacksComp = new Compartment();

const setHighlightLineEffect = StateEffect.define<number | null>();
const setHoverLinkEffect = StateEffect.define<{ from: number; to: number } | null>();
const setSearchMatchesEffect = StateEffect.define<{
  ranges: TextMatchRange[];
  activeIndex: number;
}>();

const highlightLineField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    let next = decorations.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(setHighlightLineEffect)) {
        const lineNum = effect.value;
        if (lineNum && lineNum >= 1 && lineNum <= tr.state.doc.lines) {
          const line = tr.state.doc.line(lineNum);
          next = Decoration.set([
            Decoration.line({ attributes: { class: 'cm-highlighted-line' } }).range(line.from),
          ]);
        } else {
          next = Decoration.none;
        }
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const hoverLinkField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    let next = decorations.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(setHoverLinkEffect)) {
        const range = effect.value;
        if (range && range.from >= 0 && range.to > range.from && range.to <= tr.state.doc.length) {
          next = Decoration.set([
            Decoration.mark({ class: 'cm-ref-link' }).range(range.from, range.to),
          ]);
        } else {
          next = Decoration.none;
        }
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const searchHighlightField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    let next = decorations.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(setSearchMatchesEffect)) {
        const { ranges, activeIndex } = effect.value;
        if (ranges.length === 0) {
          next = Decoration.none;
        } else {
          const docLen = tr.state.doc.length;
          const items = ranges
            .filter((r) => r.from >= 0 && r.to > r.from && r.to <= docLen)
            .map((r, idx) =>
              Decoration.mark({
                class: idx === activeIndex ? 'cm-search-match-active' : 'cm-search-match',
              }).range(r.from, r.to),
            );
          next = Decoration.set(items, true);
        }
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

function isNavModifier(e: MouseEvent | KeyboardEvent): boolean {
  return IS_MAC
    ? e.metaKey && !e.ctrlKey && !e.altKey
    : e.ctrlKey && !e.metaKey && !e.altKey;
}

export function CodeMirrorEditor({
  value,
  language,
  themeId,
  readOnly,
  filePath,
  sessionKey,
  isActive = true,
  shouldPersistSession,
  initialLine,
  highlightLine,
  highlightTick,
  search,
  onSearchSummary,
  editorHandleRef,
  onChange,
  onSave,
  onOpenReference,
}: CodeMirrorEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);

  const languageRef = useRef(language);
  const filePathRef = useRef(filePath);
  const sessionKeyRef = useRef(sessionKey);
  const shouldPersistSessionRef = useRef(shouldPersistSession);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const onOpenReferenceRef = useRef(onOpenReference);
  const onSearchSummaryRef = useRef(onSearchSummary);
  const prevScrollKeyRef = useRef<string>('');
  const lastHandledHighlightTickRef = useRef<number | undefined>(undefined);
  const lastScrollRef = useRef<{ top: number; left: number }>({ top: 0, left: 0 });
  const refCacheRef = useRef<Map<string, ResolvedReference | null>>(new Map());
  languageRef.current = language;
  filePathRef.current = filePath;
  sessionKeyRef.current = sessionKey;
  shouldPersistSessionRef.current = shouldPersistSession;
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;
  onOpenReferenceRef.current = onOpenReference;
  onSearchSummaryRef.current = onSearchSummary;

  // Clear reference resolution cache when file path or document text changes externally.
  useEffect(() => {
    refCacheRef.current.clear();
  }, [filePath, value]);

  // Create or restore EditorView once on mount.
  useEffect(() => {
    const host = containerRef.current;
    if (!host) return;

    let lastCoords: { x: number; y: number } | null = null;
    let activeHover: { from: number; to: number } | null = null;
    let hoverSeq = 0;
    let destroyed = false;

    const setHoverRange = (
      targetView: EditorView,
      next: { from: number; to: number } | null,
    ) => {
      if (
        activeHover?.from === next?.from &&
        activeHover?.to === next?.to
      ) {
        return;
      }
      activeHover = next;
      targetView.dispatch({ effects: setHoverLinkEffect.of(next) });
    };

    const getHitAtCoords = (
      targetView: EditorView,
      coords: { x: number; y: number },
    ) => {
      const pos = targetView.posAtCoords(coords);
      if (pos === null) return null;
      const line = targetView.state.doc.lineAt(pos);
      if (pos === line.to) {
        const endCoords = targetView.coordsAtPos(pos);
        if (endCoords && coords.x > endCoords.right + 8) {
          return null;
        }
      }
      return findReferenceAtPos(
        targetView.state.doc.toString(),
        pos,
        languageRef.current,
      );
    };

    const makeRefCacheKey = (sourceFile: string, kind: string, specifier: string, symbol: string | null) =>
      `${sourceFile}|${kind}|${specifier}|${symbol ?? ''}`;

    const updateHoverAtCoords = (
      targetView: EditorView,
      coords: { x: number; y: number } | null,
      modifierActive: boolean,
    ) => {
      hoverSeq += 1;
      const seq = hoverSeq;
      if (!modifierActive || !coords) {
        setHoverRange(targetView, null);
        return;
      }
      const hit = getHitAtCoords(targetView, coords);
      if (!hit) {
        setHoverRange(targetView, null);
        return;
      }
      if (hit.kind === 'local') {
        setHoverRange(
          targetView,
          hit.localLine ? { from: hit.from, to: hit.to } : null,
        );
        return;
      }
      const sourceFile = filePathRef.current;
      if (!hit.specifier || !sourceFile) {
        setHoverRange(targetView, null);
        return;
      }
      const cacheKey = makeRefCacheKey(sourceFile, hit.kind, hit.specifier, hit.symbol);
      if (refCacheRef.current.has(cacheKey)) {
        const cached = refCacheRef.current.get(cacheKey);
        setHoverRange(targetView, cached?.path ? { from: hit.from, to: hit.to } : null);
        return;
      }

      setHoverRange(targetView, null);
      void resolveFileReference({
        sourceFile,
        specifier: hit.specifier,
        symbol: hit.symbol,
        kind: hit.kind,
      })
        .then((resolved) => {
          const normalized = resolved?.path ? resolved : null;
          refCacheRef.current.set(cacheKey, normalized);
          if (destroyed || hoverSeq !== seq) return;
          setHoverRange(
            targetView,
            normalized ? { from: hit.from, to: hit.to } : null,
          );
        })
        .catch(() => {
          refCacheRef.current.set(cacheKey, null);
          if (!destroyed && hoverSeq === seq) {
            setHoverRange(targetView, null);
          }
        });
    };

    const callbackExtensions = [
      keymap.of([
        {
          key: 'Mod-s',
          run: () => {
            onSaveRef.current?.();
            return true;
          },
        },
      ]),
      EditorView.domEventHandlers({
        mousemove(event, targetView) {
          lastCoords = { x: event.clientX, y: event.clientY };
          updateHoverAtCoords(targetView, lastCoords, isNavModifier(event));
          return false;
        },
        mouseleave(_event, targetView) {
          lastCoords = null;
          setHoverRange(targetView, null);
          return false;
        },
        mousedown(event, targetView) {
          if (event.button !== 0 || !isNavModifier(event)) {
            return false;
          }
          const hit = getHitAtCoords(targetView, {
            x: event.clientX,
            y: event.clientY,
          });
          if (!hit) return false;

          if (hit.kind === 'local') {
            const lineNum = hit.localLine;
            if (!lineNum || lineNum < 1 || lineNum > targetView.state.doc.lines) {
              return false;
            }
            event.preventDefault();
            setHoverRange(targetView, null);
            const line = targetView.state.doc.line(lineNum);
            targetView.dispatch({
              selection: { anchor: line.from },
              effects: [
                setHighlightLineEffect.of(lineNum),
                EditorView.scrollIntoView(line.from, { y: 'center' }),
              ],
            });
            targetView.focus();
            return true;
          }

          if (hit.specifier && filePathRef.current) {
            const sourceFile = filePathRef.current;
            const cacheKey = makeRefCacheKey(
              sourceFile,
              hit.kind,
              hit.specifier,
              hit.symbol,
            );
            if (refCacheRef.current.has(cacheKey)) {
              const cached = refCacheRef.current.get(cacheKey);
              if (!cached?.path) {
                return false;
              }
              event.preventDefault();
              setHoverRange(targetView, null);
              onOpenReferenceRef.current?.(
                cached.path,
                cached.lineNumber ?? undefined,
              );
              return true;
            }

            event.preventDefault();
            setHoverRange(targetView, null);
            void resolveFileReference({
              sourceFile,
              specifier: hit.specifier,
              symbol: hit.symbol,
              kind: hit.kind,
            })
              .then((resolved) => {
                const normalized = resolved?.path ? resolved : null;
                refCacheRef.current.set(cacheKey, normalized);
                if (normalized?.path) {
                  onOpenReferenceRef.current?.(
                    normalized.path,
                    normalized.lineNumber ?? undefined,
                  );
                }
              })
              .catch(() => {
                refCacheRef.current.set(cacheKey, null);
              });
            return true;
          }

          return false;
        },
      }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          onChangeRef.current?.(update.state.doc.toString());
        }
      }),
    ];

    const cached = sessionKeyRef.current
      ? getEditorSession(sessionKeyRef.current)
      : undefined;

    let view: EditorView;
    let restoreScrollRafId: number | null = null;

    if (cached) {
      view = new EditorView({
        state: cached.state,
        parent: host,
      });
      lastHandledHighlightTickRef.current = cached.lastHighlightTick;
      lastScrollRef.current = { top: cached.scrollTop, left: cached.scrollLeft };

      const effects: StateEffect<unknown>[] = [
        callbacksComp.reconfigure(callbackExtensions),
        languageComp.reconfigure(getLanguageExtension(language)),
        themeComp.reconfigure(createCodeMirrorTheme(themeId)),
        readOnlyComp.reconfigure([
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
        ]),
      ];

      const currentDoc = view.state.doc.toString();
      if (currentDoc !== value) {
        view.dispatch({
          changes: { from: 0, to: currentDoc.length, insert: value },
          effects,
        });
      } else {
        view.dispatch({ effects });
      }

      const pendingJump = Boolean(
        highlightLine && highlightTick !== cached.lastHighlightTick,
      );
      if (!pendingJump) {
        view.scrollDOM.scrollTop = cached.scrollTop;
        view.scrollDOM.scrollLeft = cached.scrollLeft;
        restoreScrollRafId = requestAnimationFrame(() => {
          if (!destroyed && viewRef.current === view) {
            view.scrollDOM.scrollTop = cached.scrollTop;
            view.scrollDOM.scrollLeft = cached.scrollLeft;
          }
        });
      }
    } else {
      const state = EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightSpecialChars(),
          history(),
          drawSelection(),
          highlightActiveLine(),
          highlightActiveLineGutter(),
          highlightLineField,
          searchHighlightField,
          hoverLinkField,
          languageComp.of(getLanguageExtension(language)),
          themeComp.of(createCodeMirrorTheme(themeId)),
          readOnlyComp.of([
            EditorState.readOnly.of(readOnly),
            EditorView.editable.of(!readOnly),
          ]),
          keymap.of([
            { key: 'Mod-y', run: redo, preventDefault: true },
            { key: 'Mod-Shift-z', run: redo, preventDefault: true },
            ...defaultKeymap,
            ...historyKeymap,
            indentWithTab,
          ]),
          callbacksComp.of(callbackExtensions),
        ],
      });

      view = new EditorView({
        state,
        parent: host,
      });

      if (initialLine && initialLine >= 1 && initialLine <= view.state.doc.lines) {
        const line = view.state.doc.line(initialLine);
        view.dispatch({
          selection: { anchor: line.from },
          effects: EditorView.scrollIntoView(line.from, { y: 'start' }),
        });
        restoreScrollRafId = requestAnimationFrame(() => {
          if (!destroyed && viewRef.current === view && line.from <= view.state.doc.length) {
            view.dispatch({
              effects: EditorView.scrollIntoView(line.from, { y: 'start' }),
            });
            if (!search?.open) {
              view.focus();
            }
          }
        });
      }
    }

    viewRef.current = view;

    const handleScroll = () => {
      if (view.scrollDOM.clientHeight > 0) {
        lastScrollRef.current = {
          top: view.scrollDOM.scrollTop,
          left: view.scrollDOM.scrollLeft,
        };
      }
    };
    view.scrollDOM.addEventListener('scroll', handleScroll, { passive: true });

    if (editorHandleRef) {
      editorHandleRef.current = {
        focus: () => view.focus(),
        getSelectedText: () => {
          const { from, to } = view.state.selection.main;
          return to > from ? view.state.sliceDoc(from, to) : '';
        },
      };
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isNavModifier(e) && lastCoords) {
        updateHoverAtCoords(view, lastCoords, true);
      }
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      if (!isNavModifier(e)) {
        setHoverRange(view, null);
      }
    };
    const handleBlur = () => {
      lastCoords = null;
      setHoverRange(view, null);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);

    return () => {
      destroyed = true;
      hoverSeq += 1;
      if (restoreScrollRafId !== null) {
        cancelAnimationFrame(restoreScrollRafId);
      }
      view.scrollDOM.removeEventListener('scroll', handleScroll);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
      if (editorHandleRef) {
        editorHandleRef.current = null;
      }

      const activeSessionKey = sessionKeyRef.current;
      const persist = shouldPersistSessionRef.current?.() ?? true;
      if (activeSessionKey && persist) {
        const isVisible = view.scrollDOM.clientHeight > 0;
        saveEditorSession(activeSessionKey, {
          state: view.state,
          scrollTop: isVisible
            ? view.scrollDOM.scrollTop
            : lastScrollRef.current.top,
          scrollLeft: isVisible
            ? view.scrollDOM.scrollLeft
            : lastScrollRef.current.left,
          lastHighlightTick: lastHandledHighlightTickRef.current,
        });
      }

      refCacheRef.current.clear();
      view.destroy();
      viewRef.current = null;
    };
    // Initial configuration is synced dynamically through compartments below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-measure and restore scroll when returning from hidden tab state (`display: none`).
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !isActive) return;
    view.requestMeasure();
    const { top, left } = lastScrollRef.current;
    const rafId = requestAnimationFrame(() => {
      if (viewRef.current === view && view.scrollDOM.clientHeight > 0) {
        view.scrollDOM.scrollTop = top;
        view.scrollDOM.scrollLeft = left;
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [isActive]);

  // Sync external document content without resetting cursor during active typing.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentDoc = view.state.doc.toString();
    if (currentDoc !== value) {
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: value },
      });
    }
  }, [value]);

  // Sync syntax language.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: languageComp.reconfigure(getLanguageExtension(language)),
    });
  }, [language]);

  // Sync active EinsTerm theme.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeComp.reconfigure(createCodeMirrorTheme(themeId)),
    });
  }, [themeId]);

  // Sync readOnly vs editable state.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyComp.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
    });
  }, [readOnly]);

  // Highlight and scroll to requested line (from content search or Go-to-Definition).
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (!highlightLine) {
      lastHandledHighlightTickRef.current = undefined;
      view.dispatch({
        effects: setHighlightLineEffect.of(null),
      });
      return;
    }

    if (highlightTick !== undefined && highlightTick === lastHandledHighlightTickRef.current) {
      return;
    }

    const docLines = view.state.doc.lines;
    if (highlightLine >= 1 && highlightLine <= docLines) {
      lastHandledHighlightTickRef.current = highlightTick;
      const line = view.state.doc.line(highlightLine);
      view.dispatch({
        selection: { anchor: line.from },
        effects: [
          setHighlightLineEffect.of(highlightLine),
          EditorView.scrollIntoView(line.from, { y: 'center' }),
        ],
      });
      const rafId = requestAnimationFrame(() => {
        if (viewRef.current === view && line.from <= view.state.doc.length) {
          view.dispatch({
            effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
          });
        }
      });
      return () => cancelAnimationFrame(rafId);
    }
    view.dispatch({
      effects: setHighlightLineEffect.of(null),
    });
  }, [highlightLine, highlightTick, value]);

  // Sync in-editor FindBar highlights and scroll to active match on search navigation.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    if (!search?.open || !search.query) {
      prevScrollKeyRef.current = '';
      view.dispatch({
        effects: setSearchMatchesEffect.of({ ranges: [], activeIndex: -1 }),
      });
      onSearchSummaryRef.current?.({ count: 0, activeIndex: -1, error: null });
      return;
    }

    const { matches, error } = findTextMatches(
      view.state.doc.toString(),
      search.query,
      {
        caseSensitive: search.caseSensitive,
        useRegex: search.useRegex,
      },
    );

    const activeIdx =
      matches.length > 0
        ? ((search.activeIndex % matches.length) + matches.length) % matches.length
        : -1;

    const scrollKey = `${search.open}|${search.query}|${search.caseSensitive}|${search.useRegex}|${search.activeIndex}|${search.navTick}`;
    const shouldScroll = scrollKey !== prevScrollKeyRef.current && activeIdx >= 0;
    prevScrollKeyRef.current = scrollKey;

    const effects: StateEffect<unknown>[] = [
      setSearchMatchesEffect.of({ ranges: matches, activeIndex: activeIdx }),
    ];
    if (shouldScroll) {
      const target = matches[activeIdx];
      effects.push(
        EditorView.scrollIntoView(EditorSelection.range(target.from, target.to), {
          y: 'center',
        }),
      );
    }

    view.dispatch({ effects });
    onSearchSummaryRef.current?.({
      count: matches.length,
      activeIndex: activeIdx,
      error,
    });
  }, [
    search?.open,
    search?.query,
    search?.caseSensitive,
    search?.useRegex,
    search?.activeIndex,
    search?.navTick,
    value,
  ]);

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();

    const view = viewRef.current;
    if (!view) return;

    const { from, to } = view.state.selection.main;
    const selected = view.state.sliceDoc(from, to);
    const hasSelection = to > from;

    if (!readOnly) {
      openContextMenu(e.clientX, e.clientY, [
        {
          id: 'cm-cut',
          label: 'Cut',
          shortcut: `${MOD_LABEL}X`,
          disabled: !hasSelection,
          onSelect: async () => {
            if (await writeClipboardText(selected)) {
              view.dispatch(view.state.replaceSelection(''));
            }
            view.focus();
          },
        },
        {
          id: 'cm-copy',
          label: 'Copy',
          shortcut: `${MOD_LABEL}C`,
          disabled: !hasSelection,
          onSelect: async () => {
            await writeClipboardText(selected);
            view.focus();
          },
        },
        {
          id: 'cm-paste',
          label: 'Paste',
          shortcut: `${MOD_LABEL}V`,
          onSelect: async () => {
            const text = await readClipboardText();
            if (text !== null && text.length > 0) {
              view.dispatch(view.state.replaceSelection(text));
            }
            view.focus();
          },
        },
        { type: 'separator' },
        {
          id: 'cm-select-all',
          label: 'Select All',
          shortcut: `${MOD_LABEL}A`,
          disabled: view.state.doc.length === 0,
          onSelect: () => {
            view.dispatch({
              selection: { anchor: 0, head: view.state.doc.length },
            });
            view.focus();
          },
        },
      ]);
      return;
    }

    openContextMenu(e.clientX, e.clientY, [
      {
        id: 'cm-copy',
        label: 'Copy',
        shortcut: `${MOD_LABEL}C`,
        disabled: !hasSelection,
        onSelect: async () => {
          await writeClipboardText(selected);
          view.focus();
        },
      },
      { type: 'separator' },
      {
        id: 'cm-select-all',
        label: 'Select All',
        shortcut: `${MOD_LABEL}A`,
        disabled: view.state.doc.length === 0,
        onSelect: () => {
          view.dispatch({
            selection: { anchor: 0, head: view.state.doc.length },
          });
          view.focus();
        },
      },
    ]);
  };

  return (
    <div
      ref={containerRef}
      onContextMenu={handleContextMenu}
      className="w-full h-full min-h-0 overflow-hidden"
    />
  );
}
