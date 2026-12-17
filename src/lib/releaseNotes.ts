export const APP_VERSION = '0.1.0';

export type ReleaseChangeKind = 'new' | 'improved' | 'fixed';

export interface ReleaseChange {
  kind: ReleaseChangeKind;
  text: string;
}

export interface ReleaseNoteEntry {
  version: string;
  date: string;
  title: string;
  summary: string;
  isLatest?: boolean;
  changes: ReleaseChange[];
}

export const RELEASE_NOTES: readonly ReleaseNoteEntry[] = [
  {
    version: '0.1.0',
    date: '2026-12-17',
    title: 'Initial Release',
    summary:
      'Local-first multi-terminal workspace with discrete grid layouts, integrated file/Git inspector, and custom profiles.',
    isLatest: true,
    changes: [
      {
        kind: 'new',
        text: 'Discrete integer terminal grid with drag-and-drop swapping, empty slot cards, and 4-directional resizing.',
      },
      {
        kind: 'new',
        text: 'Workspace tabs and reusable Profile Builder with custom startup commands, working directories, and sidebar defaults.',
      },
      {
        kind: 'new',
        text: 'Collapsible Explorer, Content Search, Git Changes diff viewer, and directly editable CodeMirror 6 tabs with Ctrl/Cmd+Click go-to-definition.',
      },
      {
        kind: 'new',
        text: 'Unified Ctrl/Cmd+F find bar across terminals, open files, diffs, and changed file lists.',
      },
      {
        kind: 'new',
        text: 'Local command history palette and inline ghost suggestions synced with PowerShell, zsh, bash, and fish.',
      },
      {
        kind: 'improved',
        text: 'Four synchronized themes (Obsidian, Paper, Liquid Glass, Midnight) with crisp blue accents and viewport-aware sidebar bounds.',
      },
      {
        kind: 'improved',
        text: 'Active workspace tab reload from the EinsTerm menu to restart terminals/profiles and refresh Explorer, Git, and clean files.',
      },
      {
        kind: 'fixed',
        text: 'Suppressed Windows WebView2 native Ctrl+F accelerator so in-app terminal and editor search takes priority.',
      },
    ],
  },
];
