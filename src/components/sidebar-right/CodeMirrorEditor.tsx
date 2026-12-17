import { useEffect, useRef, type MutableRefObject } from 'react';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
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
import { findLocalSymbolLine, findReferenceAtPos } from '../../lib/codeReferences';
import { findTextMatches, type TextMatchRange } from '../../lib/textSearch';
import { resolveFileReference } from '../../lib/tauri';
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
  highlightLine?: number;
  highlightTick?: number;
  search?: CodeMirrorSearchSpec;
  onSearchSummary?: (summary: CodeMirrorSearchSummary) => void;
  editorHandleRef?: MutableRefObject<CodeMirrorHandle | null>;
  onChange?: (next: string) => void;
  onSave?: () => void;
  onOpenReference?: (path: string, lineNumber?: number) => void;
}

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

  const languageCompRef = useRef(new Compartment());
  const themeCompRef = useRef(new Compartment());
  const readOnlyCompRef = useRef(new Compartment());

  const languageRef = useRef(language);
  const filePathRef = useRef(filePath);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const onOpenReferenceRef = useRef(onOpenReference);
  const onSearchSummaryRef = useRef(onSearchSummary);
  const prevScrollKeyRef = useRef<string>('');
  languageRef.current = language;
  filePathRef.current = filePath;
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;
  onOpenReferenceRef.current = onOpenReference;
  onSearchSummaryRef.current = onSearchSummary;

  // Create EditorView once on mount.
  useEffect(() => {
    const host = containerRef.current;
    if (!host) return;

    const languageComp = languageCompRef.current;
    const themeComp = themeCompRef.current;
    const readOnlyComp = readOnlyCompRef.current;

    let lastCoords: { x: number; y: number } | null = null;
    let activeHover: { from: number; to: number } | null = null;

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

    const updateHoverAtCoords = (
      targetView: EditorView,
      coords: { x: number; y: number } | null,
      modifierActive: boolean,
    ) => {
      if (!modifierActive || !coords) {
        setHoverRange(targetView, null);
        return;
      }
      const pos = targetView.posAtCoords(coords);
      if (pos === null) {
        setHoverRange(targetView, null);
        return;
      }
      const hit = findReferenceAtPos(
        targetView.state.doc.toString(),
        pos,
        languageRef.current,
      );
      setHoverRange(targetView, hit ? { from: hit.from, to: hit.to } : null);
    };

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
          ...defaultKeymap,
          ...historyKeymap,
          indentWithTab,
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
            const pos = targetView.posAtCoords({
              x: event.clientX,
              y: event.clientY,
            });
            if (pos === null) return false;

            const docText = targetView.state.doc.toString();
            const hit = findReferenceAtPos(docText, pos, languageRef.current);
            if (!hit) return false;

            event.preventDefault();
            setHoverRange(targetView, null);

            if (hit.kind === 'local') {
              if (hit.symbol) {
                const lineNum = findLocalSymbolLine(
                  docText,
                  hit.symbol,
                  languageRef.current,
                );
                if (lineNum && lineNum >= 1 && lineNum <= targetView.state.doc.lines) {
                  const line = targetView.state.doc.line(lineNum);
                  targetView.dispatch({
                    selection: { anchor: line.from },
                    effects: [
                      setHighlightLineEffect.of(lineNum),
                      EditorView.scrollIntoView(line.from, { y: 'center' }),
                    ],
                  });
                  targetView.focus();
                }
              }
              return true;
            }

            if (hit.specifier && filePathRef.current) {
              const sourceFile = filePathRef.current;
              void resolveFileReference({
                sourceFile,
                specifier: hit.specifier,
                symbol: hit.symbol,
                kind: hit.kind,
              })
                .then((resolved) => {
                  if (resolved?.path) {
                    onOpenReferenceRef.current?.(
                      resolved.path,
                      resolved.lineNumber ?? undefined,
                    );
                  }
                })
                .catch(() => {});
            }

            return true;
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current?.(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: host,
    });
    viewRef.current = view;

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
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
      if (editorHandleRef) {
        editorHandleRef.current = null;
      }
      view.destroy();
      viewRef.current = null;
    };
    // Initial configuration is synced dynamically through compartments below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
      effects: languageCompRef.current.reconfigure(getLanguageExtension(language)),
    });
  }, [language]);

  // Sync active EinsTerm theme.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompRef.current.reconfigure(createCodeMirrorTheme(themeId)),
    });
  }, [themeId]);

  // Sync readOnly vs editable state.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompRef.current.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
    });
  }, [readOnly]);

  // Highlight and scroll to requested line (from content search or Go-to-Definition).
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const docLines = view.state.doc.lines;
    if (highlightLine && highlightLine >= 1 && highlightLine <= docLines) {
      const line = view.state.doc.line(highlightLine);
      view.dispatch({
        effects: [
          setHighlightLineEffect.of(highlightLine),
          EditorView.scrollIntoView(line.from, { y: 'center' }),
        ],
      });
    } else {
      view.dispatch({
        effects: setHighlightLineEffect.of(null),
      });
    }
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
