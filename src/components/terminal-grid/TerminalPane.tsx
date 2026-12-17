import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal } from '@xterm/xterm';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  GripVertical,
  History,
  RotateCw,
  Search,
  X,
} from 'lucide-react';
import {
  IS_MAC,
  MOD_LABEL,
  readClipboardText,
  writeClipboardText,
} from '../../lib/clipboard';
import { onFindEvent } from '../../lib/findEvents';
import {
  findTerminalMatches,
  selectTerminalMatch,
  type TerminalMatch,
} from '../../lib/terminalSearch';
import {
  TERMINAL_DRAG_MIME,
  type ResizeAction,
  type ResizeEdge,
  type TerminalCell,
} from '../../lib/gridMath';
import {
  killPty,
  queryHistory,
  recordHistory,
  resizePty,
  spawnPty,
  writePty,
  type HistoryEntry,
  type HistoryPaletteScope,
  type PtyEvent,
} from '../../lib/tauri';
import type { ThemeDefinition } from '../../lib/themes';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { openContextMenu } from '../ui/ContextMenu';
import { FindBar } from '../ui/FindBar';
import { HistoryPalette } from './HistoryPalette';
import {
  filterPromptHistoryEntries,
  PromptHistoryPopover,
  type PromptPopoverAnchor,
} from './PromptHistoryPopover';

interface CanExpandFlags {
  top: boolean;
  bottom: boolean;
  left: boolean;
  right: boolean;
}

interface TerminalPaneProps {
  cell: TerminalCell;
  profileId: string | null;
  profileName: string | null;
  isFocused: boolean;
  isWorkspaceActive: boolean;
  isDraggingAny: boolean;
  isDraggingSelf: boolean;
  isDropOver: boolean;
  canExpand: CanExpandFlags;
  theme: ThemeDefinition;
  onFocus: () => void;
  onClose: () => void;
  onResize4Dir: (edge: ResizeEdge, action: ResizeAction) => void;
  onMetaChange: (patch: { shell?: string; cwd?: string }) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOver: () => void;
  onDragLeave: () => void;
  onDrop: (draggedId?: string) => void;
}

type SessionStatus = 'connecting' | 'running' | 'exited' | 'error';

interface GhostState {
  suffix: string;
  cursorX: number;
  cursorY: number;
  screenLeft: number;
  screenTop: number;
  cssWidth: number;
  cssHeight: number;
  deviceWidth: number;
  deviceHeight: number;
  deviceCellWidth: number;
  deviceCellHeight: number;
  deviceCharLeft: number;
  deviceCharTop: number;
  deviceCharHeight: number;
  dpr: number;
}

interface XtermRenderDimensions {
  css: {
    canvas: { width: number; height: number };
    cell: { width: number; height: number };
  };
  device: {
    canvas: { width: number; height: number };
    cell: { width: number; height: number };
    char: { width: number; height: number; left: number; top: number };
  };
}

function getXtermDimensions(terminal: Terminal): XtermRenderDimensions | null {
  const core = (
    terminal as unknown as {
      _core?: { _renderService?: { dimensions?: XtermRenderDimensions } };
    }
  )._core;
  const dims = core?._renderService?.dimensions;
  if (
    !dims ||
    dims.css.canvas.width <= 0 ||
    dims.css.canvas.height <= 0 ||
    dims.device.canvas.width <= 0 ||
    dims.device.canvas.height <= 0 ||
    dims.device.cell.width <= 0 ||
    dims.device.cell.height <= 0
  ) {
    return null;
  }
  return dims;
}

const DEFAULT_SCROLLBACK = 5000;
const TERMINAL_FONT_FAMILY =
  '"Cascadia Code", "JetBrains Mono", "Fira Code", "SF Mono", Menlo, Monaco, Consolas, "Courier New", monospace';
const TERMINAL_PROTOCOL_REPLY_RE =
  /^(?:\x1b\[[\d;?]*[Rcn]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\))+$/;

function findBestGhostMatch(pool: string[], typed: string): string | null {
  for (const cmd of pool) {
    if (
      !cmd.includes('\n') &&
      !cmd.includes('\r') &&
      cmd.length > typed.length &&
      cmd.startsWith(typed)
    ) {
      return cmd;
    }
  }
  const typedLower = typed.toLowerCase();
  for (const cmd of pool) {
    if (
      !cmd.includes('\n') &&
      !cmd.includes('\r') &&
      cmd.length > typed.length &&
      cmd.toLowerCase().startsWith(typedLower)
    ) {
      return cmd;
    }
  }
  return null;
}

function clearTerminalScrollback(terminal: Terminal, fallback = DEFAULT_SCROLLBACK): void {
  const prev = terminal.options.scrollback ?? fallback;
  terminal.options.scrollback = 0;
  terminal.options.scrollback = prev;
}

function isDefaultShellLabel(label: string): boolean {
  return /^shell\s+\d+$/i.test(label.trim());
}

function formatCwdDisplay(rawCwd: string): {
  folder: string;
  parent: string;
  sep: string;
} {
  const trimmed = rawCwd.trim();
  if (!trimmed) return { folder: '', parent: '', sep: '' };

  const isRoot = trimmed === '/' || /^[A-Za-z]:[\\/]?$/.test(trimmed);
  let normalized = isRoot ? trimmed : trimmed.replace(/[\\/]+$/, '');

  const homeMatch = normalized.match(
    /^([A-Za-z]:\\Users\\[^\\]+|\/Users\/[^/]+|\/home\/[^/]+)(?=[\\/]|$)/i,
  );
  if (homeMatch) {
    const rest = normalized.slice(homeMatch[0].length).replace(/\\/g, '/');
    normalized = rest ? `~${rest}` : '~';
  }

  if (normalized === '~' || normalized === '/' || /^[A-Za-z]:[\\/]?$/.test(normalized)) {
    return { folder: normalized, parent: '', sep: '' };
  }

  const lastSep = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'));
  if (lastSep < 0) {
    return { folder: normalized, parent: '', sep: '' };
  }

  const rawParent = normalized.slice(0, lastSep);
  const parent =
    lastSep === 0
      ? '/'
      : /^[A-Za-z]:$/.test(rawParent)
        ? normalized.slice(0, lastSep + 1)
        : rawParent;
  const folder = normalized.slice(lastSep + 1);
  const sep =
    !parent || parent.endsWith('/') || parent.endsWith('\\')
      ? ''
      : parent.includes('/') || parent.startsWith('~')
        ? '/'
        : '\\';
  return { folder, parent, sep };
}

interface TerminalStatusIconProps {
  status: SessionStatus;
  isFocused: boolean;
  className?: string;
}

function TerminalStatusIcon({
  status,
  isFocused,
  className = 'w-3.5 h-3.5 shrink-0',
}: TerminalStatusIconProps) {
  const maskId = useId();

  if (status === 'connecting') {
    return (
      <svg
        viewBox="0 0 16 16"
        aria-hidden="true"
        className={`${className} text-amber-400 animate-pulse`}
      >
        <rect
          x="1.5"
          y="2.25"
          width="13"
          height="11.5"
          rx="2.5"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.3}
          strokeOpacity={0.85}
        />
        <path
          d="M4.75 6L7.25 8L4.75 10"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.35}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (status === 'error') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true" className={`${className} text-rose-400`}>
        <rect
          x="1.5"
          y="2.25"
          width="13"
          height="11.5"
          rx="2.5"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.3}
          strokeOpacity={0.85}
        />
        <path
          d="M6 6L10 10M10 6L6 10"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.35}
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (status === 'exited') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true" className={`${className} opacity-50`}>
        <rect
          x="1.5"
          y="2.25"
          width="13"
          height="11.5"
          rx="2.5"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.3}
        />
        <path
          d="M5.5 8H10.5"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.35}
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (isFocused) {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true" className={className}>
        <defs>
          <mask id={maskId}>
            <rect x="0" y="0" width="16" height="16" fill="white" />
            <path
              d="M4.5 5.75L7.25 8L4.5 10.25"
              fill="none"
              stroke="black"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <rect x="8.25" y="9.5" width="3.25" height="1.35" rx="0.5" fill="black" />
          </mask>
        </defs>
        <rect
          x="1.5"
          y="2.25"
          width="13"
          height="11.5"
          rx="2.5"
          fill="currentColor"
          mask={`url(#${maskId})`}
        />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className={className}>
      <rect
        x="1.5"
        y="2.25"
        width="13"
        height="11.5"
        rx="2.5"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.3}
        strokeOpacity={0.75}
      />
      <path
        d="M4.75 6L7.25 8L4.75 10"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.35}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeOpacity={0.85}
      />
    </svg>
  );
}

interface EdgeResizePillProps {
  edge: ResizeEdge;
  canExpand: boolean;
  canShrink: boolean;
  theme: ThemeDefinition;
  onResize: (edge: ResizeEdge, action: ResizeAction) => void;
}

const EDGE_LABELS: Record<
  ResizeEdge,
  { expandTitle: string; expandAria: string; shrinkTitle: string; shrinkAria: string }
> = {
  top: {
    expandTitle: 'Expand Up (+1 row)',
    expandAria: 'Expand Up',
    shrinkTitle: 'Shrink from Top (-1 row)',
    shrinkAria: 'Shrink from Top',
  },
  bottom: {
    expandTitle: 'Expand Down (+1 row)',
    expandAria: 'Expand Down',
    shrinkTitle: 'Shrink from Bottom (-1 row)',
    shrinkAria: 'Shrink from Bottom',
  },
  left: {
    expandTitle: 'Expand Left (+1 col)',
    expandAria: 'Expand Left',
    shrinkTitle: 'Shrink from Left (-1 col)',
    shrinkAria: 'Shrink from Left',
  },
  right: {
    expandTitle: 'Expand Right (+1 col)',
    expandAria: 'Expand Right',
    shrinkTitle: 'Shrink from Right (-1 col)',
    shrinkAria: 'Shrink from Right',
  },
};

const EDGE_ICONS: Record<
  ResizeEdge,
  {
    Expand: typeof ChevronUp;
    Shrink: typeof ChevronDown;
  }
> = {
  top: { Expand: ChevronUp, Shrink: ChevronDown },
  bottom: { Expand: ChevronDown, Shrink: ChevronUp },
  left: { Expand: ChevronLeft, Shrink: ChevronRight },
  right: { Expand: ChevronRight, Shrink: ChevronLeft },
};

function EdgeResizePill({
  edge,
  canExpand,
  canShrink,
  theme,
  onResize,
}: EdgeResizePillProps) {
  if (!canExpand && !canShrink) return null;

  const hasBoth = canExpand && canShrink;
  const isHorizontal = edge === 'top' || edge === 'bottom';
  const labels = EDGE_LABELS[edge];
  const { Expand: ExpandIcon, Shrink: ShrinkIcon } = EDGE_ICONS[edge];

  const themeClasses =
    theme.id === 'paper'
      ? {
          pill: 'bg-white/95 border-zinc-300 text-zinc-500 shadow-sm shadow-zinc-900/10',
          divider: 'bg-zinc-200',
          btnHover: 'hover:text-zinc-900 hover:bg-zinc-100',
        }
      : theme.id === 'glass'
        ? {
            pill: 'bg-[#141928]/85 backdrop-blur-md border-white/[0.18] text-white/70 shadow-md shadow-black/40',
            divider: 'bg-white/[0.16]',
            btnHover: 'hover:text-white hover:bg-white/[0.14]',
          }
        : theme.id === 'midnight'
          ? {
              pill: 'bg-[#20263B]/95 border-[#384166] text-[#95A3DE] shadow-md shadow-black/40',
              divider: 'bg-[#384166]',
              btnHover: 'hover:text-[#E2E8F0] hover:bg-white/[0.09]',
            }
          : {
              pill: 'bg-[#1B1F2A]/95 border-[#32384A] text-zinc-400 shadow-md shadow-black/40',
              divider: 'bg-[#32384A]',
              btnHover: 'hover:text-zinc-100 hover:bg-white/[0.09]',
            };

  const hotZoneClass =
    edge === 'top'
      ? '-top-1.5 inset-x-10 h-2.5 flex items-center justify-center'
      : edge === 'bottom'
        ? '-bottom-1.5 inset-x-8 h-3 flex items-center justify-center'
        : edge === 'left'
          ? '-left-1.5 top-10 bottom-4 w-3 flex items-center justify-center'
          : '-right-1.5 top-10 bottom-4 w-3 flex items-center justify-center';

  const pillPosClass =
    edge === 'top'
      ? '-top-1 h-[18px] flex-row'
      : edge === 'bottom'
        ? '-bottom-1 h-[18px] flex-row'
        : edge === 'left'
          ? '-left-1 w-[18px] flex-col'
          : '-right-1 w-[18px] flex-col';

  const btnSizeClass = isHorizontal
    ? hasBoth
      ? 'w-6 h-full'
      : 'w-9 h-full'
    : hasBoth
      ? 'h-6 w-full'
      : 'h-9 w-full';

  return (
    <div className={`group/edge absolute z-20 ${hotZoneClass}`}>
      <div
        className={`absolute flex items-center justify-center rounded-full border overflow-hidden opacity-0 scale-90 pointer-events-none group-hover/edge:opacity-100 group-hover/edge:scale-100 group-hover/edge:pointer-events-auto focus-within:opacity-100 focus-within:scale-100 focus-within:pointer-events-auto transition-all duration-150 ease-out ${pillPosClass} ${themeClasses.pill}`}
      >
        {canExpand && (
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onResize(edge, 'expand');
            }}
            title={labels.expandTitle}
            aria-label={labels.expandAria}
            className={`flex items-center justify-center transition-colors cursor-pointer ${btnSizeClass} ${themeClasses.btnHover}`}
          >
            <ExpandIcon className="w-3 h-3" strokeWidth={2} />
          </button>
        )}
        {hasBoth && (
          <span
            aria-hidden="true"
            className={`${isHorizontal ? 'w-px h-2.5' : 'h-px w-2.5'} shrink-0 ${themeClasses.divider}`}
          />
        )}
        {canShrink && (
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onResize(edge, 'shrink');
            }}
            title={labels.shrinkTitle}
            aria-label={labels.shrinkAria}
            className={`flex items-center justify-center transition-colors cursor-pointer ${btnSizeClass} ${themeClasses.btnHover}`}
          >
            <ShrinkIcon className="w-3 h-3" strokeWidth={2} />
          </button>
        )}
      </div>
    </div>
  );
}

export function TerminalPane({
  cell,
  profileId,
  profileName,
  isFocused,
  isWorkspaceActive,
  isDraggingAny,
  isDraggingSelf,
  isDropOver,
  canExpand,
  theme,
  onFocus,
  onClose,
  onResize4Dir,
  onMetaChange,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragLeave,
  onDrop,
}: TerminalPaneProps) {
  const generalSettings = useWorkspaceStore((s) => s.generalSettings);
  const historyRevision = useWorkspaceStore((s) => s.historyRevision);

  const viewportWrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const ptyIdRef = useRef<string | null>(null);
  const pendingScrollbackTrimUntilRef = useRef<number>(0);
  const initialThemeRef = useRef(theme.xtermTheme);
  const initialThemeIdRef = useRef(theme.id);
  const webglAddonRef = useRef<WebglAddon | null>(null);
  const generalSettingsRef = useRef(generalSettings);
  generalSettingsRef.current = generalSettings;
  const profileIdRef = useRef(profileId);
  profileIdRef.current = profileId;
  const cwdRef = useRef(cell.cwd ?? '');
  const onMetaChangeRef = useRef(onMetaChange);
  onMetaChangeRef.current = onMetaChange;

  const [sessionGeneration, setSessionGeneration] = useState(0);
  const [status, setStatus] = useState<SessionStatus>('connecting');
  const [shellName, setShellName] = useState<string>(cell.shell ?? 'shell');
  const [cwd, setCwd] = useState<string>(cell.cwd ?? '');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyInitialQuery, setHistoryInitialQuery] = useState('');
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [findUseRegex, setFindUseRegex] = useState(false);
  const [findMatches, setFindMatches] = useState<TerminalMatch[]>([]);
  const [findActiveIndex, setFindActiveIndex] = useState(0);
  const [findError, setFindError] = useState<string | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const [arrowPopup, setArrowPopup] = useState<{
    anchor: PromptPopoverAnchor;
    filterQuery: string;
    selectedIndex: number;
  } | null>(null);
  const [ghostState, setGhostState] = useState<GhostState | null>(null);

  const isFocusedRef = useRef(isFocused);
  isFocusedRef.current = isFocused;
  const historyOpenRef = useRef(historyOpen);
  historyOpenRef.current = historyOpen;
  const arrowPopupRef = useRef(arrowPopup);
  arrowPopupRef.current = arrowPopup;
  const suggestionPoolRef = useRef<string[]>([]);
  const arrowHistoryPoolRef = useRef<{
    entries: HistoryEntry[];
    effectiveScope: HistoryPaletteScope;
    fallbackToGlobal: boolean;
  }>({
    entries: [],
    effectiveScope: 'global',
    fallbackToGlobal: false,
  });
  const arrowDisplayEntries = useMemo(
    () =>
      arrowPopup
        ? filterPromptHistoryEntries(
            arrowHistoryPoolRef.current.entries,
            arrowPopup.filterQuery,
          )
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [arrowPopup?.filterQuery, arrowPopup !== null, historyRevision, cwd, profileId],
  );
  const arrowDisplayEntriesRef = useRef<HistoryEntry[]>([]);
  arrowDisplayEntriesRef.current = arrowDisplayEntries;
  const selectArrowHistoryCommandRef = useRef<
    (command: string, execute: boolean) => void
  >(() => {});
  const atPromptRef = useRef(false);
  const userTypedSincePromptRef = useRef(false);
  const promptAbsRowRef = useRef(0);
  const promptColRef = useRef(0);
  const ghostSuffixRef = useRef('');
  const ghostStateRef = useRef<GhostState | null>(null);
  const ghostCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recomputeGhostRef = useRef<() => void>(() => {});

  cwdRef.current = cwd;

  const clearGhost = useCallback(() => {
    ghostSuffixRef.current = '';
    if (ghostStateRef.current !== null) {
      ghostStateRef.current = null;
      setGhostState(null);
    }
  }, []);

  const detachWebglAddon = useCallback(() => {
    const active = webglAddonRef.current;
    webglAddonRef.current = null;
    active?.dispose();
  }, []);

  const attachWebglAddon = useCallback((terminal: Terminal) => {
    if (webglAddonRef.current) return;
    try {
      const candidate = new WebglAddon();
      candidate.onContextLoss(() => {
        candidate.dispose();
        if (webglAddonRef.current === candidate) {
          webglAddonRef.current = null;
        }
      });
      terminal.loadAddon(candidate);
      webglAddonRef.current = candidate;
    } catch {
      webglAddonRef.current = null;
    }
  }, []);

  const refreshHistoryPools = useCallback(async () => {
    const needGhost = generalSettings.inlineSuggestions;
    const needArrowPopup = generalSettings.historyArrowMode === 'popup';

    if (!needGhost) {
      suggestionPoolRef.current = [];
      clearGhost();
    }
    if (!needArrowPopup) {
      arrowHistoryPoolRef.current = {
        entries: [],
        effectiveScope: generalSettings.historyDefaultScope,
        fallbackToGlobal: false,
      };
    }
    if (!needGhost && !needArrowPopup) {
      return;
    }

    try {
      const [ghostResp, arrowResp] = await Promise.all([
        needGhost
          ? queryHistory({
              query: '',
              scope: 'global',
              cwd: cwd || null,
              profileId,
              includeNativeShell: generalSettings.includeNativeShellHistory,
              limit: 400,
            })
          : Promise.resolve(null),
        needArrowPopup
          ? queryHistory({
              query: '',
              scope: generalSettings.historyDefaultScope,
              cwd: cwd || null,
              profileId,
              includeNativeShell: generalSettings.includeNativeShellHistory,
              limit: 200,
              sortMode: 'recent',
            })
          : Promise.resolve(null),
      ]);

      if (ghostResp) {
        suggestionPoolRef.current = ghostResp.entries.map((entry) => entry.command);
        recomputeGhostRef.current();
      }
      if (arrowResp) {
        arrowHistoryPoolRef.current = {
          entries: arrowResp.entries,
          effectiveScope: arrowResp.effectiveScope,
          fallbackToGlobal: arrowResp.fallbackToGlobal,
        };
      }
    } catch {
      // Ignore transient history query errors.
    }
  }, [
    generalSettings.inlineSuggestions,
    generalSettings.historyArrowMode,
    generalSettings.historyDefaultScope,
    generalSettings.includeNativeShellHistory,
    cwd,
    profileId,
    clearGhost,
  ]);

  const refreshHistoryPoolsRef = useRef(refreshHistoryPools);
  refreshHistoryPoolsRef.current = refreshHistoryPools;

  useEffect(() => {
    if (status === 'running') {
      void refreshHistoryPools();
    }
  }, [status, historyRevision, refreshHistoryPools]);

  useEffect(() => {
    if (
      !isFocused ||
      historyOpen ||
      arrowPopup !== null ||
      !generalSettings.inlineSuggestions
    ) {
      clearGhost();
    } else {
      recomputeGhostRef.current();
    }
  }, [isFocused, historyOpen, arrowPopup, generalSettings.inlineSuggestions, clearGhost]);

  useEffect(() => {
    if (
      !isFocused ||
      historyOpen ||
      status !== 'running' ||
      generalSettings.historyArrowMode !== 'popup'
    ) {
      setArrowPopup(null);
    }
  }, [isFocused, historyOpen, status, generalSettings.historyArrowMode]);

  useEffect(() => {
    const canvas = ghostCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (!ghostState || !isFocused || historyOpen || arrowPopup !== null) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    if (canvas.width !== ghostState.deviceWidth) {
      canvas.width = ghostState.deviceWidth;
    }
    if (canvas.height !== ghostState.deviceHeight) {
      canvas.height = ghostState.deviceHeight;
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.font = `400 ${generalSettings.fontSize * ghostState.dpr}px ${TERMINAL_FONT_FAMILY}`;
    ctx.textBaseline =
      typeof navigator !== 'undefined' && /Firefox/i.test(navigator.userAgent)
        ? 'bottom'
        : 'ideographic';
    ctx.fillStyle =
      theme.xtermTheme.foreground ?? (theme.isDark ? '#E4E4E7' : '#18181B');
    ctx.globalAlpha = 0.38;

    const chars = Array.from(ghostState.suffix);
    const y =
      ghostState.cursorY * ghostState.deviceCellHeight +
      ghostState.deviceCharTop +
      ghostState.deviceCharHeight;
    for (let idx = 0; idx < chars.length; idx++) {
      const x =
        (ghostState.cursorX + idx) * ghostState.deviceCellWidth +
        ghostState.deviceCharLeft;
      ctx.fillText(chars[idx], x, y);
    }
    ctx.restore();
  }, [ghostState, isFocused, historyOpen, arrowPopup, generalSettings.fontSize, theme]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let frameId: number | null = null;
    let startupTimer: number | null = null;
    let startupDispatched = false;
    let syncedCols = 0;
    let syncedRows = 0;
    let suppressedKey: string | null = null;
    const pendingWrites: string[] = [];
    let writeChain: Promise<void> = Promise.resolve();

    const enqueueWrite = (data: string) => {
      if (disposed || !data) return;
      const activeId = ptyIdRef.current;
      if (!activeId) {
        pendingWrites.push(data);
        return;
      }
      writeChain = writeChain
        .then(() => {
          if (disposed || ptyIdRef.current !== activeId) return;
          return writePty(activeId, data);
        })
        .catch(() => {});
    };

    const flushPendingWrites = () => {
      if (disposed || pendingWrites.length === 0 || !ptyIdRef.current) return;
      const combined = pendingWrites.splice(0).join('');
      enqueueWrite(combined);
    };

    const syncPtySize = () => {
      const activeId = ptyIdRef.current;
      if (!activeId || disposed) return;
      const cols = Math.max(2, terminal.cols);
      const rows = Math.max(1, terminal.rows);
      if (cols === syncedCols && rows === syncedRows) return;
      syncedCols = cols;
      syncedRows = rows;
      void resizePty(activeId, cols, rows);
    };

    const pendingStartup = cell.startupCommand?.trim() ?? '';

    setStatus('connecting');
    setErrorMessage(null);

    const initialSettings = generalSettingsRef.current;

    const terminal = new Terminal({
      theme: initialThemeRef.current,
      fontFamily: TERMINAL_FONT_FAMILY,
      fontSize: initialSettings.fontSize,
      lineHeight: 1.35,
      cursorBlink: initialSettings.cursorBlink,
      cursorStyle: initialSettings.cursorStyle,
      scrollback: initialSettings.scrollbackLines,
      allowTransparency: initialThemeIdRef.current === 'glass',
      allowProposedApi: true,
    });

    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);

    const recomputeGhost = () => {
      if (disposed) return;
      if (
        !generalSettingsRef.current.inlineSuggestions ||
        !isFocusedRef.current ||
        historyOpenRef.current ||
        arrowPopupRef.current !== null ||
        !atPromptRef.current ||
        terminal.buffer.active.type !== 'normal' ||
        terminal.hasSelection()
      ) {
        clearGhost();
        return;
      }

      const buf = terminal.buffer.active;
      if (buf.viewportY !== buf.baseY) {
        clearGhost();
        return;
      }

      if (!userTypedSincePromptRef.current) {
        promptAbsRowRef.current = buf.baseY + buf.cursorY;
        promptColRef.current = buf.cursorX;
        clearGhost();
        return;
      }

      if (
        buf.baseY + buf.cursorY !== promptAbsRowRef.current ||
        buf.cursorX <= promptColRef.current
      ) {
        clearGhost();
        return;
      }

      const lineStr =
        buf.getLine(promptAbsRowRef.current)?.translateToString(false) ?? '';
      if (lineStr.slice(buf.cursorX).trim().length > 0) {
        clearGhost();
        return;
      }

      const typed = lineStr.slice(promptColRef.current, buf.cursorX);
      if (!typed || typed.startsWith(' ') || typed.startsWith('\t') || !typed.trim()) {
        clearGhost();
        return;
      }

      const match = findBestGhostMatch(suggestionPoolRef.current, typed);
      if (!match) {
        clearGhost();
        return;
      }

      const remainingCols = Math.max(0, terminal.cols - buf.cursorX);
      const suffix = match.slice(typed.length, typed.length + remainingCols);
      if (!suffix) {
        clearGhost();
        return;
      }

      const wrapper = viewportWrapperRef.current;
      const screenEl = container.querySelector('.xterm-screen') as HTMLElement | null;
      if (!wrapper || !screenEl || terminal.cols <= 0 || terminal.rows <= 0) {
        clearGhost();
        return;
      }

      const wrapperRect = wrapper.getBoundingClientRect();
      const screenRect = screenEl.getBoundingClientRect();
      if (screenRect.width <= 0 || screenRect.height <= 0) {
        clearGhost();
        return;
      }

      const screenLeft = screenRect.left - wrapperRect.left;
      const screenTop = screenRect.top - wrapperRect.top;
      const dims = getXtermDimensions(terminal);
      const fallbackDpr =
        typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      const dpr = dims
        ? dims.device.canvas.width / dims.css.canvas.width
        : fallbackDpr;
      const cssWidth = dims ? dims.css.canvas.width : screenRect.width;
      const cssHeight = dims ? dims.css.canvas.height : screenRect.height;
      const deviceWidth = dims
        ? dims.device.canvas.width
        : Math.max(1, Math.round(cssWidth * dpr));
      const deviceHeight = dims
        ? dims.device.canvas.height
        : Math.max(1, Math.round(cssHeight * dpr));
      const deviceCellWidth = dims
        ? dims.device.cell.width
        : Math.max(1, Math.round((cssWidth / terminal.cols) * dpr));
      const deviceCellHeight = dims
        ? dims.device.cell.height
        : Math.max(1, Math.round((cssHeight / terminal.rows) * dpr));
      const deviceCharHeight = dims
        ? dims.device.char.height
        : Math.ceil(generalSettingsRef.current.fontSize * dpr);
      const centeredCharTop = Math.max(
        0,
        Math.round((deviceCellHeight - deviceCharHeight) / 2),
      );
      const deviceCharTop =
        dims && dims.device.char.top > 0 ? dims.device.char.top : centeredCharTop;
      const deviceCharLeft = dims ? dims.device.char.left : 0;

      const next: GhostState = {
        suffix,
        cursorX: buf.cursorX,
        cursorY: buf.cursorY,
        screenLeft,
        screenTop,
        cssWidth,
        cssHeight,
        deviceWidth,
        deviceHeight,
        deviceCellWidth,
        deviceCellHeight,
        deviceCharLeft,
        deviceCharTop,
        deviceCharHeight,
        dpr,
      };

      const prev = ghostStateRef.current;
      if (
        prev &&
        prev.suffix === next.suffix &&
        prev.cursorX === next.cursorX &&
        prev.cursorY === next.cursorY &&
        Math.abs(prev.screenLeft - next.screenLeft) < 0.25 &&
        Math.abs(prev.screenTop - next.screenTop) < 0.25 &&
        prev.deviceWidth === next.deviceWidth &&
        prev.deviceHeight === next.deviceHeight &&
        prev.deviceCellWidth === next.deviceCellWidth &&
        prev.deviceCellHeight === next.deviceCellHeight &&
        prev.deviceCharTop === next.deviceCharTop &&
        prev.deviceCharHeight === next.deviceCharHeight
      ) {
        return;
      }

      ghostSuffixRef.current = suffix;
      ghostStateRef.current = next;
      setGhostState(next);
    };

    recomputeGhostRef.current = recomputeGhost;

    const syncArrowPopupFromPrompt = () => {
      if (disposed || arrowPopupRef.current === null) return;
      if (
        !isFocusedRef.current ||
        historyOpenRef.current ||
        !atPromptRef.current ||
        terminal.buffer.active.type !== 'normal' ||
        terminal.hasSelection() ||
        generalSettingsRef.current.historyArrowMode !== 'popup'
      ) {
        setArrowPopup(null);
        return;
      }

      const buf = terminal.buffer.active;
      if (buf.viewportY !== buf.baseY) {
        setArrowPopup(null);
        return;
      }

      if (!userTypedSincePromptRef.current) {
        promptAbsRowRef.current = buf.baseY + buf.cursorY;
        promptColRef.current = buf.cursorX;
      }

      const lineStr =
        buf.getLine(promptAbsRowRef.current)?.translateToString(false) ?? '';
      const sameLine = buf.baseY + buf.cursorY === promptAbsRowRef.current;
      const afterPrompt = buf.cursorX >= promptColRef.current;
      const trailingEmpty = lineStr.slice(buf.cursorX).trim().length === 0;
      if (!sameLine || !afterPrompt || !trailingEmpty) {
        setArrowPopup(null);
        return;
      }

      const wrapper = viewportWrapperRef.current;
      const screenEl = container.querySelector('.xterm-screen') as HTMLElement | null;
      if (!wrapper || !screenEl || terminal.rows <= 0) {
        setArrowPopup(null);
        return;
      }

      const wrapperRect = wrapper.getBoundingClientRect();
      const screenRect = screenEl.getBoundingClientRect();
      if (screenRect.height <= 0 || wrapperRect.height <= 0) {
        setArrowPopup(null);
        return;
      }

      const dims = getXtermDimensions(terminal);
      const cssCellHeight = dims
        ? dims.css.cell.height
        : screenRect.height / terminal.rows;
      const screenTop = screenRect.top - wrapperRect.top;
      const promptTop = screenTop + buf.cursorY * cssCellHeight;
      const promptBottom = promptTop + cssCellHeight;
      const typed = userTypedSincePromptRef.current
        ? lineStr.slice(promptColRef.current, buf.cursorX)
        : '';

      setArrowPopup((prev) => {
        if (!prev) return prev;
        const anchorMoved =
          Math.abs(prev.anchor.promptTop - promptTop) >= 0.5 ||
          Math.abs(prev.anchor.promptBottom - promptBottom) >= 0.5 ||
          Math.abs(prev.anchor.wrapperHeight - wrapperRect.height) >= 0.5;
        if (prev.filterQuery === typed && !anchorMoved) {
          return prev;
        }
        const nextEntries = filterPromptHistoryEntries(
          arrowHistoryPoolRef.current.entries,
          typed,
        );
        return {
          anchor: {
            promptTop,
            promptBottom,
            wrapperHeight: wrapperRect.height,
          },
          filterQuery: typed,
          selectedIndex:
            prev.filterQuery !== typed
              ? Math.max(0, nextEntries.length - 1)
              : Math.min(prev.selectedIndex, Math.max(0, nextEntries.length - 1)),
        };
      });
    };

    const handleTerminalUiSync = () => {
      syncArrowPopupFromPrompt();
      recomputeGhost();
    };

    const handlePromptOsc = (data: string): boolean => {
      const code = data.split(';', 1)[0];
      if (code === 'B') {
        atPromptRef.current = true;
        userTypedSincePromptRef.current = false;
        const buf = terminal.buffer.active;
        promptAbsRowRef.current = buf.baseY + buf.cursorY;
        promptColRef.current = buf.cursorX;
        clearGhost();
        if (!startupDispatched && pendingStartup && ptyIdRef.current) {
          if (startupTimer !== null) {
            window.clearTimeout(startupTimer);
          }
          startupTimer = window.setTimeout(dispatchStartupCommand, 40);
        }
      } else if (code === 'C') {
        atPromptRef.current = false;
        userTypedSincePromptRef.current = false;
        clearGhost();
        setArrowPopup(null);
      }
      return false;
    };

    const osc633Disposable = terminal.parser.registerOscHandler(633, handlePromptOsc);
    const osc133Disposable = terminal.parser.registerOscHandler(133, handlePromptOsc);
    const writeParsedDisposable = terminal.onWriteParsed(handleTerminalUiSync);
    const cursorMoveDisposable = terminal.onCursorMove(handleTerminalUiSync);
    const scrollDisposable = terminal.onScroll(handleTerminalUiSync);
    const selectionDisposable = terminal.onSelectionChange(handleTerminalUiSync);
    const resizeDisposable = terminal.onResize(handleTerminalUiSync);

    terminal.attachCustomKeyEventHandler((e) => {
      if (e.type === 'keydown') {
        suppressedKey = null;
      } else if (suppressedKey !== null && e.key === suppressedKey) {
        e.preventDefault();
        e.stopPropagation();
        if (e.type === 'keyup') {
          suppressedKey = null;
        }
        return false;
      }

      const isCopyKey = e.key.toLowerCase() === 'c' || e.code === 'KeyC';
      if (isCopyKey && !e.altKey) {
        if (!IS_MAC && e.ctrlKey && !e.metaKey && !e.shiftKey && terminal.hasSelection()) {
          e.preventDefault();
          e.stopPropagation();
          if (e.type === 'keydown') {
            suppressedKey = e.key;
            const selection = terminal.getSelection();
            if (selection) {
              void writeClipboardText(selection);
            }
            terminal.clearSelection();
          }
          return false;
        }

        if (!IS_MAC && e.ctrlKey && e.shiftKey && !e.metaKey) {
          e.preventDefault();
          e.stopPropagation();
          if (e.type === 'keydown') {
            suppressedKey = e.key;
            if (terminal.hasSelection()) {
              const selection = terminal.getSelection();
              if (selection) {
                void writeClipboardText(selection);
              }
            }
          }
          return false;
        }

        if (IS_MAC && e.metaKey && !e.ctrlKey && !e.shiftKey && terminal.hasSelection()) {
          e.preventDefault();
          e.stopPropagation();
          if (e.type === 'keydown') {
            suppressedKey = e.key;
            const selection = terminal.getSelection();
            if (selection) {
              void writeClipboardText(selection);
            }
          }
          return false;
        }
      }

      if (
        (IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        (e.key.toLowerCase() === 'f' || e.code === 'KeyF')
      ) {
        e.preventDefault();
        e.stopPropagation();
        if (e.type === 'keydown') {
          suppressedKey = e.key;
        }
        return false;
      }

      if (
        e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === 'r'
      ) {
        if (terminal.buffer.active.type === 'alternate') {
          return true;
        }
        e.preventDefault();
        e.stopPropagation();
        if (e.type === 'keydown') {
          suppressedKey = e.key;
          const activeFilter = arrowPopupRef.current?.filterQuery ?? '';
          setArrowPopup(null);
          setHistoryInitialQuery(activeFilter);
          setHistoryOpen(true);
        }
        return false;
      }

      if (arrowPopupRef.current !== null && !historyOpenRef.current) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if (e.type === 'keydown') {
            suppressedKey = e.key;
            setArrowPopup(null);
            requestAnimationFrame(() => recomputeGhostRef.current());
          }
          return false;
        }

        if (e.key === 'ArrowUp' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          if (e.type === 'keydown') {
            suppressedKey = e.key;
            setArrowPopup((prev) =>
              prev ? { ...prev, selectedIndex: Math.max(0, prev.selectedIndex - 1) } : prev,
            );
          }
          return false;
        }

        if (e.key === 'ArrowDown' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          if (e.type === 'keydown') {
            suppressedKey = e.key;
            const entriesLen = arrowDisplayEntriesRef.current.length;
            const currentIdx = arrowPopupRef.current?.selectedIndex ?? 0;
            if (entriesLen === 0 || currentIdx >= entriesLen - 1) {
              setArrowPopup(null);
              requestAnimationFrame(() => recomputeGhostRef.current());
            } else {
              setArrowPopup((prev) =>
                prev
                  ? {
                      ...prev,
                      selectedIndex: Math.min(entriesLen - 1, prev.selectedIndex + 1),
                    }
                  : prev,
              );
            }
          }
          return false;
        }

        if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const currentIdx = arrowPopupRef.current?.selectedIndex ?? 0;
          const selected = arrowDisplayEntriesRef.current[currentIdx];
          if (selected) {
            e.preventDefault();
            e.stopPropagation();
            if (e.type === 'keydown') {
              suppressedKey = e.key;
              selectArrowHistoryCommandRef.current(selected.command, e.shiftKey);
            }
            return false;
          }
          if (e.type === 'keydown') {
            setArrowPopup(null);
          }
          return true;
        }

        if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
          const currentIdx = arrowPopupRef.current?.selectedIndex ?? 0;
          const selected = arrowDisplayEntriesRef.current[currentIdx];
          if (selected) {
            e.preventDefault();
            e.stopPropagation();
            if (e.type === 'keydown') {
              suppressedKey = e.key;
              selectArrowHistoryCommandRef.current(selected.command, false);
            }
            return false;
          }
          if (e.type === 'keydown') {
            setArrowPopup(null);
          }
          return true;
        }

        return true;
      }

      if (
        generalSettingsRef.current.historyArrowMode === 'popup' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        e.key === 'ArrowUp' &&
        terminal.buffer.active.type === 'normal' &&
        !historyOpenRef.current &&
        !arrowPopupRef.current &&
        atPromptRef.current
      ) {
        const buf = terminal.buffer.active;
        if (buf.viewportY === buf.baseY) {
          if (!userTypedSincePromptRef.current) {
            promptAbsRowRef.current = buf.baseY + buf.cursorY;
            promptColRef.current = buf.cursorX;
          }
          const lineStr =
            buf.getLine(promptAbsRowRef.current)?.translateToString(false) ?? '';
          const sameLine = buf.baseY + buf.cursorY === promptAbsRowRef.current;
          const afterPrompt = buf.cursorX >= promptColRef.current;
          const trailingEmpty = lineStr.slice(buf.cursorX).trim().length === 0;

          if (
            sameLine &&
            afterPrompt &&
            trailingEmpty &&
            arrowHistoryPoolRef.current.entries.length > 0
          ) {
            const wrapper = viewportWrapperRef.current;
            const screenEl = container.querySelector('.xterm-screen') as HTMLElement | null;
            if (wrapper && screenEl && terminal.rows > 0) {
              const wrapperRect = wrapper.getBoundingClientRect();
              const screenRect = screenEl.getBoundingClientRect();
              if (screenRect.height > 0 && wrapperRect.height > 0) {
                const dims = getXtermDimensions(terminal);
                const cssCellHeight = dims
                  ? dims.css.cell.height
                  : screenRect.height / terminal.rows;
                const screenTop = screenRect.top - wrapperRect.top;
                const promptTop = screenTop + buf.cursorY * cssCellHeight;
                const promptBottom = promptTop + cssCellHeight;
                const initialTyped = userTypedSincePromptRef.current
                  ? lineStr.slice(promptColRef.current, buf.cursorX)
                  : '';

                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown') {
                  suppressedKey = e.key;
                  clearGhost();
                  const initialEntries = filterPromptHistoryEntries(
                    arrowHistoryPoolRef.current.entries,
                    initialTyped,
                  );
                  setArrowPopup({
                    anchor: {
                      promptTop,
                      promptBottom,
                      wrapperHeight: wrapperRect.height,
                    },
                    filterQuery: initialTyped,
                    selectedIndex: Math.max(0, initialEntries.length - 1),
                  });
                }
                return false;
              }
            }
          }
        }
      }

      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        terminal.buffer.active.type === 'normal'
      ) {
        const acceptKey = generalSettingsRef.current.suggestionAcceptKey;
        const isTabAccept =
          e.key === 'Tab' && (acceptKey === 'tab' || acceptKey === 'both');
        const isRightAccept =
          e.key === 'ArrowRight' && (acceptKey === 'right' || acceptKey === 'both');
        if ((isTabAccept || isRightAccept) && ghostSuffixRef.current) {
          e.preventDefault();
          e.stopPropagation();
          if (e.type === 'keydown') {
            const suffix = ghostSuffixRef.current;
            clearGhost();
            enqueueWrite(suffix);
          }
          return false;
        }
      }

      return true;
    });

    terminal.open(container);

    terminalRef.current = terminal;
    fitAddonRef.current = fitAddon;

    if (!IS_MAC && initialThemeIdRef.current !== 'glass') {
      attachWebglAddon(terminal);
    }

    fitAddon.fit();
    if (isFocused) {
      terminal.focus();
    }

    const initialCols = Math.max(2, terminal.cols);
    const initialRows = Math.max(1, terminal.rows);
    syncedCols = initialCols;
    syncedRows = initialRows;

    const dispatchStartupCommand = () => {
      if (startupDispatched || disposed || !pendingStartup) return;
      if (!ptyIdRef.current) return;
      startupDispatched = true;
      if (startupTimer !== null) {
        window.clearTimeout(startupTimer);
        startupTimer = null;
      }
      enqueueWrite(`${pendingStartup}\r`);
    };

    const dataDisposable = terminal.onData((data) => {
      if (!TERMINAL_PROTOCOL_REPLY_RE.test(data)) {
        if (data.includes('\r') || data.includes('\n') || data.includes('\x03')) {
          atPromptRef.current = false;
          userTypedSincePromptRef.current = false;
          clearGhost();
          setArrowPopup(null);
        } else if (data === '\x0c') {
          userTypedSincePromptRef.current = false;
          clearGhost();
          setArrowPopup(null);
        } else if (atPromptRef.current) {
          userTypedSincePromptRef.current = true;
        }
      }

      enqueueWrite(data);
    });

    const handlePtyEvent = (event: PtyEvent) => {
      if (disposed) return;

      if (event.event === 'data') {
        if (pendingScrollbackTrimUntilRef.current > 0) {
          const withinWindow =
            performance.now() <= pendingScrollbackTrimUntilRef.current;
          if (withinWindow && /\x1b\[(?:2J|3J|H|1;1H)/.test(event.data.chunk)) {
            pendingScrollbackTrimUntilRef.current = 0;
            terminal.write(event.data.chunk, () => {
              if (!disposed) {
                clearTerminalScrollback(
                  terminal,
                  generalSettingsRef.current.scrollbackLines,
                );
              }
            });
          } else {
            if (!withinWindow) {
              pendingScrollbackTrimUntilRef.current = 0;
            }
            terminal.write(event.data.chunk);
          }
        } else {
          terminal.write(event.data.chunk);
        }
        return;
      }

      if (event.event === 'cwdChanged') {
        cwdRef.current = event.data.cwd;
        setCwd(event.data.cwd);
        onMetaChangeRef.current({ cwd: event.data.cwd });
        return;
      }

      if (event.event === 'commandExecuted') {
        const settings = generalSettingsRef.current;
        void recordHistory({
          command: event.data.command,
          cwd: event.data.cwd || cwdRef.current,
          profileId: profileIdRef.current,
          exitCode: event.data.exitCode,
          maxEntries: settings.historyMaxEntries,
          ignoreSpacePrefixed: settings.ignoreSpacePrefixed,
        })
          .then(() => {
            if (!disposed) {
              void refreshHistoryPoolsRef.current();
            }
          })
          .catch(() => {});
        return;
      }

      if (event.event === 'exit') {
        ptyIdRef.current = null;
        setStatus('exited');
        const codeLabel =
          event.data.exitCode !== null ? String(event.data.exitCode) : 'unknown';
        terminal.write(
          `\r\n\x1b[90m[Process exited with code ${codeLabel}]\x1b[0m\r\n`,
        );
      }
    };

    void spawnPty(
      {
        cols: initialCols,
        rows: initialRows,
        cwd: cell.cwd,
        inlineSuggestions: initialSettings.inlineSuggestions,
        prefixHistoryArrows: initialSettings.historyArrowMode === 'prefix',
      },
      handlePtyEvent,
    )
      .then((response) => {
        if (disposed) {
          void killPty(response.id);
          return;
        }

        ptyIdRef.current = response.id;
        flushPendingWrites();
        cwdRef.current = response.cwd;
        setShellName(response.shell);
        setCwd(response.cwd);
        setStatus('running');
        onMetaChangeRef.current({ shell: response.shell, cwd: response.cwd });

        if (!startupDispatched && pendingStartup && startupTimer === null) {
          startupTimer = window.setTimeout(dispatchStartupCommand, 1800);
        }

        fitAddon.fit();
        syncPtySize();
      })
      .catch((err: unknown) => {
        if (disposed) return;
        const message = err instanceof Error ? err.message : String(err);
        setStatus('error');
        setErrorMessage(message);
        terminal.write(`\r\n\x1b[31m[Failed to start shell: ${message}]\x1b[0m\r\n`);
      });

    const scheduleResize = () => {
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
      }
      frameId = requestAnimationFrame(() => {
        frameId = null;
        if (disposed) return;

        fitAddon.fit();
        syncPtySize();
      });
    };

    const resizeObserver = new ResizeObserver(scheduleResize);
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      pendingWrites.length = 0;
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
      }
      if (startupTimer !== null) {
        window.clearTimeout(startupTimer);
      }
      resizeObserver.disconnect();
      dataDisposable.dispose();
      osc633Disposable.dispose();
      osc133Disposable.dispose();
      writeParsedDisposable.dispose();
      cursorMoveDisposable.dispose();
      scrollDisposable.dispose();
      selectionDisposable.dispose();
      resizeDisposable.dispose();
      recomputeGhostRef.current = () => {};
      atPromptRef.current = false;
      userTypedSincePromptRef.current = false;
      clearGhost();
      detachWebglAddon();
      terminal.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;

      const activeId = ptyIdRef.current;
      ptyIdRef.current = null;
      pendingScrollbackTrimUntilRef.current = 0;
      if (activeId) {
        void killPty(activeId);
      }
    };
    // Intentionally respawn PTY only on explicit Restart (`sessionGeneration`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionGeneration]);

  // Apply theme changes live without restarting the PTY.
  useEffect(() => {
    initialThemeRef.current = theme.xtermTheme;
    initialThemeIdRef.current = theme.id;
    const terminal = terminalRef.current;
    if (!terminal) return;
    const isGlass = theme.id === 'glass';
    const useWebgl = !IS_MAC && !isGlass;
    terminal.options.allowTransparency = isGlass;
    if (!useWebgl) {
      detachWebglAddon();
    } else if (!webglAddonRef.current) {
      attachWebglAddon(terminal);
    }
    terminal.options.theme = theme.xtermTheme;
    if (terminal.rows > 0) {
      terminal.refresh(0, terminal.rows - 1);
    }
    recomputeGhostRef.current();
  }, [theme, attachWebglAddon, detachWebglAddon]);

  // Apply terminal appearance/behavior settings live without restarting the PTY.
  useEffect(() => {
    const terminal = terminalRef.current;
    const fitAddon = fitAddonRef.current;
    if (!terminal) return;

    const fontChanged = terminal.options.fontSize !== generalSettings.fontSize;
    terminal.options.fontSize = generalSettings.fontSize;
    terminal.options.cursorStyle = generalSettings.cursorStyle;
    terminal.options.cursorBlink = generalSettings.cursorBlink;
    terminal.options.scrollback = generalSettings.scrollbackLines;

    if (fontChanged && fitAddon) {
      const id = requestAnimationFrame(() => {
        fitAddon.fit();
        const cols = Math.max(2, terminal.cols);
        const rows = Math.max(1, terminal.rows);
        if (ptyIdRef.current) {
          void resizePty(ptyIdRef.current, cols, rows);
        }
        recomputeGhostRef.current();
      });
      return () => cancelAnimationFrame(id);
    }

    if (terminal.rows > 0) {
      terminal.refresh(0, terminal.rows - 1);
    }
  }, [
    generalSettings.fontSize,
    generalSettings.cursorStyle,
    generalSettings.cursorBlink,
    generalSettings.scrollbackLines,
  ]);

  // Refit xterm and sync PTY dimensions when switching back to this workspace tab.
  useEffect(() => {
    if (!isWorkspaceActive) return;
    const id = requestAnimationFrame(() => {
      const terminal = terminalRef.current;
      const fitAddon = fitAddonRef.current;
      if (!terminal || !fitAddon) return;
      fitAddon.fit();
      const cols = Math.max(2, terminal.cols);
      const rows = Math.max(1, terminal.rows);
      if (ptyIdRef.current) {
        void resizePty(ptyIdRef.current, cols, rows);
      }
    });
    return () => cancelAnimationFrame(id);
  }, [isWorkspaceActive]);

  const customLabel =
    cell.label.trim() && !isDefaultShellLabel(cell.label) ? cell.label.trim() : null;
  const cwdParts = formatCwdDisplay(cwd);

  const handleDragEnterOrOver = (e: React.DragEvent<HTMLElement>) => {
    const isTerminalDrag =
      isDraggingAny || e.dataTransfer.types.includes(TERMINAL_DRAG_MIME);
    if (!isTerminalDrag || isDraggingSelf) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    onDragOver();
  };

  const closeHistoryPalette = () => {
    setHistoryOpen(false);
    setHistoryInitialQuery('');
    requestAnimationFrame(() => {
      terminalRef.current?.focus();
      recomputeGhostRef.current();
    });
  };

  const handleSelectHistoryCommand = (command: string, execute: boolean) => {
    setHistoryOpen(false);
    setHistoryInitialQuery('');
    const id = ptyIdRef.current;
    if (id) {
      void writePty(id, execute ? `${command}\r` : command);
      const isPowerShell =
        shellName.toLowerCase() === 'powershell' || shellName.toLowerCase() === 'pwsh';
      if (execute && !isPowerShell) {
        void recordHistory({
          command,
          cwd: cwdRef.current,
          profileId: profileIdRef.current,
          exitCode: null,
          maxEntries: generalSettingsRef.current.historyMaxEntries,
          ignoreSpacePrefixed: generalSettingsRef.current.ignoreSpacePrefixed,
        })
          .then(() => {
            void refreshHistoryPoolsRef.current();
          })
          .catch(() => {});
      } else if (!execute && atPromptRef.current) {
        userTypedSincePromptRef.current = true;
      }
    }
    requestAnimationFrame(() => {
      terminalRef.current?.focus();
    });
  };

  const closeArrowPopup = () => {
    setArrowPopup(null);
    requestAnimationFrame(() => {
      terminalRef.current?.focus();
      recomputeGhostRef.current();
    });
  };

  const handleSelectArrowHistoryCommand = (command: string, execute: boolean) => {
    let currentTyped = arrowPopupRef.current?.filterQuery ?? '';
    const terminal = terminalRef.current;
    if (terminal && atPromptRef.current && userTypedSincePromptRef.current) {
      const buf = terminal.buffer.active;
      if (
        buf.baseY + buf.cursorY === promptAbsRowRef.current &&
        buf.cursorX >= promptColRef.current
      ) {
        const lineStr =
          buf.getLine(promptAbsRowRef.current)?.translateToString(false) ?? '';
        currentTyped = lineStr.slice(promptColRef.current, buf.cursorX);
      }
    }

    setArrowPopup(null);
    clearGhost();

    let payload: string;
    if (!currentTyped) {
      payload = command;
    } else if (command.startsWith(currentTyped)) {
      payload = command.slice(currentTyped.length);
    } else {
      payload = '\x7f'.repeat(Array.from(currentTyped).length) + command;
    }

    const id = ptyIdRef.current;
    if (id) {
      if (execute) {
        atPromptRef.current = false;
        userTypedSincePromptRef.current = false;
      } else if (atPromptRef.current) {
        userTypedSincePromptRef.current = true;
      }

      void writePty(id, execute ? `${payload}\r` : payload);

      const isPowerShell =
        shellName.toLowerCase() === 'powershell' || shellName.toLowerCase() === 'pwsh';
      if (execute && !isPowerShell) {
        void recordHistory({
          command,
          cwd: cwdRef.current,
          profileId: profileIdRef.current,
          exitCode: null,
          maxEntries: generalSettingsRef.current.historyMaxEntries,
          ignoreSpacePrefixed: generalSettingsRef.current.ignoreSpacePrefixed,
        })
          .then(() => {
            void refreshHistoryPoolsRef.current();
          })
          .catch(() => {});
      }
    }

    requestAnimationFrame(() => {
      terminalRef.current?.focus();
    });
  };
  selectArrowHistoryCommandRef.current = handleSelectArrowHistoryCommand;

  const handleUpgradeArrowPopupToPalette = (query: string) => {
    setArrowPopup(null);
    setHistoryInitialQuery(query);
    setHistoryOpen(true);
  };

  const openFindBar = useCallback(() => {
    onFocus();
    setArrowPopup(null);
    setHistoryOpen(false);
    const selected = terminalRef.current?.getSelection() ?? '';
    if (selected && !selected.includes('\n') && selected.length <= 120) {
      setFindQuery(selected);
    }
    setFindOpen(true);
    requestAnimationFrame(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    });
  }, [onFocus]);

  const closeFindBar = useCallback(() => {
    setFindOpen(false);
    terminalRef.current?.clearSelection();
    requestAnimationFrame(() => {
      terminalRef.current?.focus();
    });
  }, []);

  useEffect(() => {
    return onFindEvent((detail) => {
      if (!isWorkspaceActive) return;
      if (detail.scope !== 'terminal' || detail.terminalId !== cell.id) return;
      openFindBar();
    });
  }, [isWorkspaceActive, cell.id, openFindBar]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!findOpen || !terminal || !findQuery) {
      setFindMatches([]);
      setFindActiveIndex(0);
      setFindError(null);
      if (findOpen && !findQuery) {
        terminal?.clearSelection();
      }
      return;
    }

    const res = findTerminalMatches(terminal, findQuery, {
      caseSensitive: findCaseSensitive,
      useRegex: findUseRegex,
    });
    setFindMatches(res.matches);
    setFindError(res.error);

    if (res.matches.length > 0) {
      const idx = res.matches.length - 1;
      setFindActiveIndex(idx);
      selectTerminalMatch(terminal, res.matches[idx]);
    } else {
      setFindActiveIndex(0);
      terminal.clearSelection();
    }
  }, [findOpen, findQuery, findCaseSensitive, findUseRegex]);

  const stepTerminalMatch = (delta: number) => {
    const terminal = terminalRef.current;
    if (!terminal || !findQuery) return;
    const res = findTerminalMatches(terminal, findQuery, {
      caseSensitive: findCaseSensitive,
      useRegex: findUseRegex,
    });
    setFindMatches(res.matches);
    setFindError(res.error);
    if (res.matches.length === 0) {
      setFindActiveIndex(0);
      terminal.clearSelection();
      return;
    }
    const nextIdx =
      (findActiveIndex + delta + res.matches.length) % res.matches.length;
    setFindActiveIndex(nextIdx);
    selectTerminalMatch(terminal, res.matches[nextIdx]);
  };

  return (
    <section
      data-find-scope="terminal"
      data-terminal-id={cell.id}
      style={{
        gridColumn: `${cell.col + 1} / span ${cell.colSpan}`,
        gridRow: `${cell.row + 1} / span ${cell.rowSpan}`,
      }}
      onClick={() => {
        onFocus();
        terminalRef.current?.focus();
      }}
      onDragEnter={handleDragEnterOrOver}
      onDragOver={handleDragEnterOrOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          onDragLeave();
        }
      }}
      onDrop={(e) => {
        const isTerminalDrag =
          isDraggingAny || e.dataTransfer.types.includes(TERMINAL_DRAG_MIME);
        if (!isTerminalDrag || isDraggingSelf) return;
        e.preventDefault();
        const draggedId =
          e.dataTransfer.getData(TERMINAL_DRAG_MIME) ||
          e.dataTransfer.getData('text/plain') ||
          undefined;
        onDrop(draggedId);
      }}
      className={`group/term relative flex flex-col min-h-0 min-w-0 ${
        isDraggingSelf ? 'opacity-60' : ''
      }`}
    >
      <div
        className={`relative flex-1 flex flex-col rounded-xl border overflow-hidden transition-all min-h-0 min-w-0 ${
          theme.termBg
        } ${
          isDropOver
            ? 'border-zinc-400/80 ring-1 ring-zinc-400/35 scale-[0.99]'
            : theme.border
        }`}
      >
        {/* Draggable Header Bar */}
        <header
          draggable
          onDragStart={(e) => {
            if ((e.target as HTMLElement | null)?.closest('button')) {
              e.preventDefault();
              return;
            }
            e.dataTransfer.setData(TERMINAL_DRAG_MIME, cell.id);
            e.dataTransfer.setData('text/plain', cell.id);
            e.dataTransfer.effectAllowed = 'move';
            onDragStart();
          }}
          onDragEnd={onDragEnd}
          className={`group/header relative h-8 pl-4 pr-2 flex items-center justify-between gap-2 border-b shrink-0 select-none cursor-grab active:cursor-grabbing transition-colors ${
            isFocused ? theme.termHeaderFocusedBg : theme.termHeaderBg
          }`}
        >
          <GripVertical className="pointer-events-none absolute left-0.5 top-1/2 -translate-y-1/2 w-3 h-3 opacity-0 group-hover/header:opacity-60 transition-opacity" />

          <div
            className={`flex items-center gap-2 min-w-0 transition-opacity ${
              isFocused ? 'opacity-100' : 'opacity-55 group-hover/term:opacity-85'
            }`}
          >
            <span className="flex items-center shrink-0" title={`${shellName} (${status})`}>
              <TerminalStatusIcon status={status} isFocused={isFocused} />
            </span>

            {customLabel && (
              <>
                <span className="text-[11px] font-semibold shrink-0">{customLabel}</span>
                {cwdParts.folder && (
                  <span
                    aria-hidden="true"
                    className={`text-[11px] shrink-0 ${theme.mutedText}`}
                  >
                    ·
                  </span>
                )}
              </>
            )}

            {cwdParts.folder ? (
              <div
                className="flex items-baseline min-w-0 font-mono text-[11px]"
                title={cwd}
              >
                {cwdParts.parent ? (
                  <>
                    <span className={`truncate min-w-0 ${theme.mutedText}`}>
                      {cwdParts.parent}
                    </span>
                    {cwdParts.sep && (
                      <span className={`shrink-0 ${theme.mutedText}`}>
                        {cwdParts.sep}
                      </span>
                    )}
                    <span className="font-medium truncate shrink-0 max-w-[calc(100%-10px)]">
                      {cwdParts.folder}
                    </span>
                  </>
                ) : (
                  <span className="font-medium truncate">
                    {cwdParts.folder}
                  </span>
                )}
              </div>
            ) : (
              !customLabel && (
                <span className={`text-[11px] font-mono truncate ${theme.mutedText}`}>
                  {shellName}
                </span>
              )
            )}

            {errorMessage && (
              <span className="text-[11px] text-rose-400 truncate">{errorMessage}</span>
            )}
          </div>

        <div className="flex items-center gap-1 shrink-0">
          {(status === 'exited' || status === 'error') && (
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                setSessionGeneration((g) => g + 1);
              }}
              title="Restart shell"
              className={`flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-blue-500/15 hover:bg-blue-500/25 transition-colors cursor-pointer ${
                theme.isDark ? 'text-blue-300' : 'text-blue-700'
              }`}
            >
              <RotateCw className="w-3 h-3" />
              Restart
            </button>
          )}
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              if (findOpen) {
                closeFindBar();
              } else {
                openFindBar();
              }
            }}
            title={`Find in terminal (${MOD_LABEL}F)`}
            aria-label="Find in terminal"
            aria-expanded={findOpen}
            className={`p-1 rounded transition-all cursor-pointer ${
              findOpen
                ? theme.activeBtn
                : `${theme.subtleBtn} opacity-0 group-hover/term:opacity-100 ${
                    isFocused ? 'opacity-70' : ''
                  }`
            }`}
          >
            <Search className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onFocus();
                setArrowPopup(null);
                setHistoryInitialQuery('');
                setHistoryOpen((prev) => {
                  const next = !prev;
                  if (!next) {
                    requestAnimationFrame(() => terminalRef.current?.focus());
                  }
                  return next;
                });
              }}
            title="Command History (Ctrl+R)"
            aria-label="Toggle command history"
            aria-expanded={historyOpen}
            className={`p-1 rounded transition-all cursor-pointer ${
              historyOpen
                ? theme.activeBtn
                : `${theme.subtleBtn} opacity-0 group-hover/term:opacity-100 ${
                    isFocused ? 'opacity-70' : ''
                  }`
            }`}
          >
            <History className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            title="Close terminal"
            aria-label={`Close ${cell.label}`}
            className={`p-1 rounded transition-colors cursor-pointer ${theme.subtleBtn}`}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* xterm.js Viewport */}
      <div
        ref={viewportWrapperRef}
        className="relative flex-1 min-h-0 min-w-0 p-2"
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const terminal = terminalRef.current;
          if (!terminal || terminal.modes.mouseTrackingMode !== 'none') {
            return;
          }

          const selection = terminal.getSelection();
          openContextMenu(e.clientX, e.clientY, [
            {
              id: 'term-copy',
              label: 'Copy',
              shortcut: `${MOD_LABEL}C`,
              disabled: selection.length === 0,
              onSelect: async () => {
                await writeClipboardText(selection);
                terminal.focus();
              },
            },
            {
              id: 'term-paste',
              label: 'Paste',
              shortcut: `${MOD_LABEL}V`,
              onSelect: async () => {
                const text = await readClipboardText();
                if (text) {
                  terminal.paste(text);
                }
                terminal.focus();
              },
            },
            { type: 'separator' },
            {
              id: 'term-history',
              label: 'Command History',
              shortcut: 'Ctrl+R',
              disabled: terminal.buffer.active.type === 'alternate',
              onSelect: () => {
                setArrowPopup(null);
                setHistoryInitialQuery('');
                setHistoryOpen(true);
              },
            },
            { type: 'separator' },
            {
              id: 'term-select-all',
              label: 'Select All',
              shortcut: `${MOD_LABEL}A`,
              onSelect: () => {
                terminal.selectAll();
                terminal.focus();
              },
            },
            {
              id: 'term-clear',
              label: 'Clear Terminal',
              disabled: terminal.buffer.active.type === 'alternate',
              onSelect: () => {
                terminal.clearSelection();
                userTypedSincePromptRef.current = false;
                clearGhost();
                const ptyId = ptyIdRef.current;
                if (!ptyId) {
                  terminal.clear();
                } else {
                  clearTerminalScrollback(
                    terminal,
                    generalSettingsRef.current.scrollbackLines,
                  );
                  pendingScrollbackTrimUntilRef.current = performance.now() + 400;
                  const clearSeq = shellName.toLowerCase() === 'cmd' ? '\x1bcls\r' : '\x0c';
                  void writePty(ptyId, clearSeq);
                }
                terminal.focus();
              },
            },
            { type: 'separator' },
            {
              id: 'term-restart',
              label: 'Restart Shell',
              onSelect: () => {
                setSessionGeneration((g) => g + 1);
              },
            },
          ]);
        }}
      >
        <div ref={containerRef} className="w-full h-full" />
        {findOpen && (
          <div className="absolute top-2 right-3 z-20 w-[330px] max-w-[calc(100%-24px)]">
            <FindBar
              theme={theme}
              variant="floating"
              inputRef={findInputRef}
              query={findQuery}
              onQueryChange={setFindQuery}
              caseSensitive={findCaseSensitive}
              onToggleCaseSensitive={() => setFindCaseSensitive((v) => !v)}
              useRegex={findUseRegex}
              onToggleRegex={() => setFindUseRegex((v) => !v)}
              matchCount={findMatches.length}
              activeIndex={findActiveIndex}
              error={findError}
              onPrev={() => stepTerminalMatch(-1)}
              onNext={() => stepTerminalMatch(1)}
              onClose={closeFindBar}
              placeholder="Find in terminal..."
              ariaLabel="Find in terminal"
            />
          </div>
        )}
        {ghostState && isFocused && !historyOpen && arrowPopup === null && (
          <canvas
            ref={ghostCanvasRef}
            aria-hidden="true"
            style={{
              left: `${ghostState.screenLeft}px`,
              top: `${ghostState.screenTop}px`,
              width: `${ghostState.cssWidth}px`,
              height: `${ghostState.cssHeight}px`,
            }}
            className="pointer-events-none select-none absolute z-10"
          />
        )}
        {arrowPopup && isFocused && !historyOpen && (
          <PromptHistoryPopover
            entries={arrowDisplayEntries}
            selectedIndex={arrowPopup.selectedIndex}
            highlightQuery={arrowPopup.filterQuery}
            effectiveScope={arrowHistoryPoolRef.current.effectiveScope}
            fallbackToGlobal={arrowHistoryPoolRef.current.fallbackToGlobal}
            anchor={arrowPopup.anchor}
            theme={theme}
            onHoverIndex={(idx) =>
              setArrowPopup((prev) =>
                prev && prev.selectedIndex !== idx
                  ? { ...prev, selectedIndex: idx }
                  : prev,
              )
            }
            onSelect={handleSelectArrowHistoryCommand}
            onOpenFullPalette={() =>
              handleUpgradeArrowPopupToPalette(arrowPopup.filterQuery)
            }
            onClose={closeArrowPopup}
          />
        )}
      </div>

      {historyOpen && (
        <HistoryPalette
          cwd={cwd}
          profileId={profileId}
          profileName={profileName}
          initialQuery={historyInitialQuery}
          theme={theme}
          generalSettings={generalSettings}
          onSelect={handleSelectHistoryCommand}
          onClose={closeHistoryPalette}
        />
      )}
      </div>

      {/* Inter-Shell 4-Directional Step-1 Resize Pills */}
      {!isDraggingAny && (
        <>
          <EdgeResizePill
            edge="top"
            canExpand={canExpand.top}
            canShrink={cell.rowSpan > 1}
            theme={theme}
            onResize={onResize4Dir}
          />
          <EdgeResizePill
            edge="bottom"
            canExpand={canExpand.bottom}
            canShrink={cell.rowSpan > 1}
            theme={theme}
            onResize={onResize4Dir}
          />
          <EdgeResizePill
            edge="left"
            canExpand={canExpand.left}
            canShrink={cell.colSpan > 1}
            theme={theme}
            onResize={onResize4Dir}
          />
          <EdgeResizePill
            edge="right"
            canExpand={canExpand.right}
            canShrink={cell.colSpan > 1}
            theme={theme}
            onResize={onResize4Dir}
          />
        </>
      )}
    </section>
  );
}
