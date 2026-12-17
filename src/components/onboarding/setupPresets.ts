import type { TerminalTemplate, WorkspaceLayoutConfig } from '../../lib/tauri';

export const SETUP_ACCENT_COLORS = [
  '#3B82F6',
  '#06B6D4',
  '#10B981',
  '#F59E0B',
  '#F43F5E',
] as const;

export interface WorkspacePreset {
  id: string;
  name: string;
  subtitle: string;
  layout: WorkspaceLayoutConfig;
}

export interface ProfileTemplate {
  id: string;
  name: string;
  subtitle: string;
  defaultProfileName: string;
  color: string;
  layout: WorkspaceLayoutConfig;
}

let setupTplCounter = 1;
function nextSetupTplId(): string {
  return `setup-tpl-${++setupTplCounter}-${Date.now()}`;
}

export const DEFAULT_WORKSPACE_PRESETS: WorkspacePreset[] = [
  {
    id: 'solo',
    name: 'Solo',
    subtitle: '1×1 single pane',
    layout: {
      cols: 1,
      rows: 1,
      leftOpen: false,
      rightOpen: false,
      terminals: [
        {
          id: 'preset-solo-1',
          col: 0,
          row: 0,
          colSpan: 1,
          rowSpan: 1,
          label: 'Shell 1',
          cwd: '',
          startupCommand: null,
        },
      ],
    },
  },
  {
    id: 'split',
    name: 'Side by Side',
    subtitle: '2×1 dual panes',
    layout: {
      cols: 2,
      rows: 1,
      leftOpen: false,
      rightOpen: false,
      terminals: [
        {
          id: 'preset-split-1',
          col: 0,
          row: 0,
          colSpan: 1,
          rowSpan: 1,
          label: 'Shell 1',
          cwd: '',
          startupCommand: null,
        },
        {
          id: 'preset-split-2',
          col: 1,
          row: 0,
          colSpan: 1,
          rowSpan: 1,
          label: 'Shell 2',
          cwd: '',
          startupCommand: null,
        },
      ],
    },
  },
  {
    id: 'focus',
    name: 'Focus 1+2',
    subtitle: '2×2 main + 2 stacked',
    layout: {
      cols: 2,
      rows: 2,
      leftOpen: false,
      rightOpen: false,
      terminals: [
        {
          id: 'preset-focus-1',
          col: 0,
          row: 0,
          colSpan: 1,
          rowSpan: 2,
          label: 'Main',
          cwd: '',
          startupCommand: null,
        },
        {
          id: 'preset-focus-2',
          col: 1,
          row: 0,
          colSpan: 1,
          rowSpan: 1,
          label: 'Server',
          cwd: '',
          startupCommand: null,
        },
        {
          id: 'preset-focus-3',
          col: 1,
          row: 1,
          colSpan: 1,
          rowSpan: 1,
          label: 'Shell',
          cwd: '',
          startupCommand: null,
        },
      ],
    },
  },
  {
    id: 'quad',
    name: 'Quad Grid',
    subtitle: '2×2 four panes',
    layout: {
      cols: 2,
      rows: 2,
      leftOpen: false,
      rightOpen: false,
      terminals: [
        {
          id: 'preset-quad-1',
          col: 0,
          row: 0,
          colSpan: 1,
          rowSpan: 1,
          label: 'Shell 1',
          cwd: '',
          startupCommand: null,
        },
        {
          id: 'preset-quad-2',
          col: 1,
          row: 0,
          colSpan: 1,
          rowSpan: 1,
          label: 'Shell 2',
          cwd: '',
          startupCommand: null,
        },
        {
          id: 'preset-quad-3',
          col: 0,
          row: 1,
          colSpan: 1,
          rowSpan: 1,
          label: 'Shell 3',
          cwd: '',
          startupCommand: null,
        },
        {
          id: 'preset-quad-4',
          col: 1,
          row: 1,
          colSpan: 1,
          rowSpan: 1,
          label: 'Shell 4',
          cwd: '',
          startupCommand: null,
        },
      ],
    },
  },
];

function geometryKey(t: Pick<TerminalTemplate, 'col' | 'row' | 'colSpan' | 'rowSpan'>): string {
  return `${t.col}:${t.row}:${t.colSpan}:${t.rowSpan}`;
}

/**
 * Checks whether `layout` matches a preset's grid dimensions and terminal cell geometry,
 * ignoring sidebar visibility, labels, IDs, and working directories.
 */
export function matchesWorkspacePreset(
  layout: WorkspaceLayoutConfig,
  preset: WorkspaceLayoutConfig,
): boolean {
  if (
    layout.cols !== preset.cols ||
    layout.rows !== preset.rows ||
    layout.terminals.length !== preset.terminals.length
  ) {
    return false;
  }
  const layoutKeys = layout.terminals.map(geometryKey).sort();
  const presetKeys = preset.terminals.map(geometryKey).sort();
  return layoutKeys.every((key, idx) => key === presetKeys[idx]);
}

export const PROFILE_TEMPLATES: ProfileTemplate[] = [
  {
    id: 'single',
    name: 'Single Project',
    subtitle: '1×1 pane + Explorer',
    defaultProfileName: 'My Project',
    color: '#3B82F6',
    layout: {
      cols: 1,
      rows: 1,
      leftOpen: true,
      rightOpen: false,
      terminals: [
        {
          id: 'prof-single-1',
          col: 0,
          row: 0,
          colSpan: 1,
          rowSpan: 1,
          label: 'Shell',
          cwd: '',
          startupCommand: null,
        },
      ],
    },
  },
  {
    id: 'fullstack',
    name: 'Fullstack Dev',
    subtitle: '1+2 panes + Sidebars',
    defaultProfileName: 'Fullstack Dev',
    color: '#06B6D4',
    layout: {
      cols: 2,
      rows: 2,
      leftOpen: true,
      rightOpen: true,
      terminals: [
        {
          id: 'prof-fs-1',
          col: 0,
          row: 0,
          colSpan: 1,
          rowSpan: 2,
          label: 'Dev Server',
          cwd: '',
          startupCommand: null,
        },
        {
          id: 'prof-fs-2',
          col: 1,
          row: 0,
          colSpan: 1,
          rowSpan: 1,
          label: 'Backend',
          cwd: '',
          startupCommand: null,
        },
        {
          id: 'prof-fs-3',
          col: 1,
          row: 1,
          colSpan: 1,
          rowSpan: 1,
          label: 'Shell',
          cwd: '',
          startupCommand: null,
        },
      ],
    },
  },
  {
    id: 'dual',
    name: 'Dual Terminal',
    subtitle: '2×1 side by side',
    defaultProfileName: 'Dev Split',
    color: '#10B981',
    layout: {
      cols: 2,
      rows: 1,
      leftOpen: false,
      rightOpen: false,
      terminals: [
        {
          id: 'prof-dual-1',
          col: 0,
          row: 0,
          colSpan: 1,
          rowSpan: 1,
          label: 'Main',
          cwd: '',
          startupCommand: null,
        },
        {
          id: 'prof-dual-2',
          col: 1,
          row: 0,
          colSpan: 1,
          rowSpan: 1,
          label: 'Runner',
          cwd: '',
          startupCommand: null,
        },
      ],
    },
  },
];

/**
 * Deep-clones a template layout with fresh terminal IDs and shared CWD / startup command.
 */
export function cloneLayoutWithOverrides(
  layout: WorkspaceLayoutConfig,
  cwd: string,
  startupCommand: string,
): WorkspaceLayoutConfig {
  const trimmedCmd = startupCommand.trim();
  return {
    cols: layout.cols,
    rows: layout.rows,
    leftOpen: layout.leftOpen,
    rightOpen: layout.rightOpen,
    terminals: layout.terminals.map((t, index) => ({
      ...t,
      id: nextSetupTplId(),
      cwd,
      startupCommand: index === 0 ? (trimmedCmd || null) : t.startupCommand ?? null,
    })),
  };
}
