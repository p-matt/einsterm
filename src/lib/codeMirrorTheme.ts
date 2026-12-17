import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import type { ThemeId } from './themes';

interface CodePalette {
  isDark: boolean;
  foreground: string;
  muted: string;
  caret: string;
  selection: string;
  activeLine: string;
  gutterBg: string;
  gutterBorder: string;
  highlightedLine: string;
  keyword: string;
  string: string;
  number: string;
  comment: string;
  func: string;
  type: string;
  variable: string;
  operator: string;
  property: string;
}

const PALETTES: Record<ThemeId, CodePalette> = {
  obsidian: {
    isDark: true,
    foreground: '#E4E4E7',
    muted: '#71717A',
    caret: '#60A5FA',
    selection: 'rgba(59, 130, 246, 0.28)',
    activeLine: 'rgba(255, 255, 255, 0.03)',
    gutterBg: '#0B0C0E',
    gutterBorder: '#22252D',
    highlightedLine: 'rgba(59, 130, 246, 0.20)',
    keyword: '#C084FC',
    string: '#34D399',
    number: '#FBBF24',
    comment: '#6B7280',
    func: '#60A5FA',
    type: '#22D3EE',
    variable: '#E4E4E7',
    operator: '#93C5FD',
    property: '#FCA5A5',
  },
  paper: {
    isDark: false,
    foreground: '#18181B',
    muted: '#9CA3AF',
    caret: '#2563EB',
    selection: 'rgba(37, 99, 235, 0.16)',
    activeLine: 'rgba(24, 24, 27, 0.03)',
    gutterBg: '#FAFAFC',
    gutterBorder: '#E4E4E7',
    highlightedLine: 'rgba(37, 99, 235, 0.10)',
    keyword: '#7E22CE',
    string: '#047857',
    number: '#B45309',
    comment: '#9CA3AF',
    func: '#1D4ED8',
    type: '#0E7490',
    variable: '#18181B',
    operator: '#2563EB',
    property: '#BE123C',
  },
  glass: {
    isDark: true,
    foreground: '#F4F4F5',
    muted: 'rgba(255, 255, 255, 0.45)',
    caret: '#38BDF8',
    selection: 'rgba(56, 189, 248, 0.28)',
    activeLine: 'rgba(255, 255, 255, 0.05)',
    gutterBg: '#0A0D16',
    gutterBorder: 'rgba(255, 255, 255, 0.10)',
    highlightedLine: 'rgba(56, 189, 248, 0.22)',
    keyword: '#E879F9',
    string: '#6EE7B7',
    number: '#FDE68A',
    comment: 'rgba(255, 255, 255, 0.45)',
    func: '#7DD3FC',
    type: '#67E8F9',
    variable: '#FFFFFF',
    operator: '#93C5FD',
    property: '#FDA4AF',
  },
  midnight: {
    isDark: true,
    foreground: '#C8D3F5',
    muted: '#565F89',
    caret: '#82AAFF',
    selection: 'rgba(56, 189, 248, 0.24)',
    activeLine: 'rgba(130, 170, 255, 0.06)',
    gutterBg: '#0F111A',
    gutterBorder: '#252A3F',
    highlightedLine: 'rgba(130, 170, 255, 0.20)',
    keyword: '#C099FF',
    string: '#C3E88D',
    number: '#FFC777',
    comment: '#565F89',
    func: '#82AAFF',
    type: '#86E1FC',
    variable: '#C8D3F5',
    operator: '#89DDFF',
    property: '#FF757F',
  },
};

export function createCodeMirrorTheme(themeId: ThemeId): Extension {
  const p = PALETTES[themeId];

  const editorTheme = EditorView.theme(
    {
      '&': {
        backgroundColor: 'transparent',
        color: p.foreground,
        height: '100%',
      },
      '.cm-scroller': {
        overflow: 'auto',
        lineHeight: '1.55',
      },
      '.cm-content': {
        caretColor: p.caret,
        padding: '8px 0',
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: p.caret,
      },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
        backgroundColor: p.selection,
      },
      '.cm-gutters': {
        backgroundColor: p.gutterBg,
        color: p.muted,
        borderRight: `1px solid ${p.gutterBorder}`,
        userSelect: 'none',
      },
      '.cm-activeLine': {
        backgroundColor: p.activeLine,
      },
      '.cm-activeLineGutter': {
        backgroundColor: 'transparent',
        color: p.foreground,
      },
      '.cm-highlighted-line': {
        backgroundColor: `${p.highlightedLine} !important`,
      },
      '.cm-search-match': {
        backgroundColor: p.isDark ? 'rgba(250, 204, 21, 0.22)' : 'rgba(234, 179, 8, 0.26)',
        borderRadius: '2px',
      },
      '.cm-search-match-active': {
        backgroundColor: p.isDark ? 'rgba(59, 130, 246, 0.45)' : 'rgba(37, 99, 235, 0.30)',
        outline: `1px solid ${p.caret}`,
        borderRadius: '2px',
      },
      '.cm-ref-link': {
        textDecoration: 'underline',
        textUnderlineOffset: '2px',
        cursor: 'pointer',
        color: p.caret,
      },
      '&.cm-focused': {
        outline: 'none',
      },
    },
    { dark: p.isDark },
  );

  const highlightStyle = HighlightStyle.define([
    { tag: [tags.keyword, tags.modifier, tags.controlKeyword], color: p.keyword },
    { tag: [tags.string, tags.special(tags.string)], color: p.string },
    { tag: [tags.number, tags.bool, tags.null, tags.atom], color: p.number },
    { tag: [tags.comment, tags.lineComment, tags.blockComment], color: p.comment, fontStyle: 'italic' },
    { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: p.func },
    { tag: [tags.typeName, tags.className, tags.namespace], color: p.type },
    { tag: [tags.variableName, tags.definition(tags.variableName)], color: p.variable },
    { tag: [tags.propertyName, tags.attributeName], color: p.property },
    { tag: [tags.operator, tags.punctuation], color: p.operator },
    { tag: tags.heading, color: p.func, fontWeight: '600' },
  ]);

  return [editorTheme, syntaxHighlighting(highlightStyle)];
}
