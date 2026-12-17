import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { SetupBanner } from './components/onboarding/SetupBanner';
import { SetupGuideModal } from './components/onboarding/SetupGuideModal';
import { ReleaseNotesModal } from './components/release-notes/ReleaseNotesModal';
import { LeftSidebar } from './components/sidebar-left/LeftSidebar';
import { RightSidebar } from './components/sidebar-right/RightSidebar';
import { SettingsModal } from './components/settings/SettingsModal';
import { GridContainer } from './components/terminal-grid/GridContainer';
import { TopBar } from './components/topbar/TopBar';
import {
  ContextMenuHost,
  closeContextMenu,
  openContextMenu,
} from './components/ui/ContextMenu';
import {
  IS_MAC,
  MOD_LABEL,
  readClipboardText,
  replaceInputSelection,
  writeClipboardText,
} from './lib/clipboard';
import { dispatchFindEvent } from './lib/findEvents';
import {
  LEFT_DEFAULT_WIDTH,
  RIGHT_DEFAULT_WIDTH,
  resolveSidebarWidths,
} from './lib/sidebarBounds';
import { setWindowVibrancy } from './lib/tauri';
import { THEMES } from './lib/themes';
import { useWorkspaceStore } from './stores/workspaceStore';

type ResizingSide = 'left' | 'right' | null;

export function App() {
  const configLoaded = useWorkspaceStore((s) => s.configLoaded);
  const initializeFromConfig = useWorkspaceStore((s) => s.initializeFromConfig);
  const themeId = useWorkspaceStore((s) => s.themeId);
  const workspaces = useWorkspaceStore((s) => s.workspaces);
  const activeWorkspaceId = useWorkspaceStore((s) => s.activeWorkspaceId);
  const leftOpen = useWorkspaceStore((s) => s.leftOpen);
  const rightOpen = useWorkspaceStore((s) => s.rightOpen);
  const leftWidth = useWorkspaceStore((s) => s.leftWidth);
  const rightWidth = useWorkspaceStore((s) => s.rightWidth);
  const settingsOpen = useWorkspaceStore((s) => s.settingsOpen);
  const releaseNotesOpen = useWorkspaceStore((s) => s.releaseNotesOpen);
  const setupGuideOpen = useWorkspaceStore((s) => s.setupGuideOpen);
  const onboardingDismissed = useWorkspaceStore((s) => s.onboardingDismissed);
  const isProfileWindow = useWorkspaceStore((s) => s.isProfileWindow);
  const profilesCount = useWorkspaceStore((s) => s.profiles.length);
  const toast = useWorkspaceStore((s) => s.toast);
  const showToast = useWorkspaceStore((s) => s.showToast);
  const setLeftWidth = useWorkspaceStore((s) => s.setLeftWidth);
  const setRightWidth = useWorkspaceStore((s) => s.setRightWidth);

  const [resizingPanel, setResizingPanel] = useState<ResizingSide>(null);
  const [isMaximized, setIsMaximized] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1200,
  );

  const theme = THEMES[themeId];
  const { leftWidth: effectiveLeftWidth, rightWidth: effectiveRightWidth } =
    resolveSidebarWidths({
      viewportWidth,
      leftOpen,
      rightOpen,
      leftWidth,
      rightWidth,
    });

  useEffect(() => {
    void initializeFromConfig();
  }, [initializeFromConfig]);

  // Disable the native browser/WebView context menu across the app.
  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };
    document.addEventListener('contextmenu', handleContextMenu, { capture: true });
    return () => {
      document.removeEventListener('contextmenu', handleContextMenu, { capture: true });
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => showToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast, showToast]);

  // Intercept Ctrl+F / Cmd+F globally so the native WebView find bar never opens,
  // and route the shortcut to the active context (right sidebar, left sidebar, or terminal).
  useEffect(() => {
    const handleGlobalFind = (e: KeyboardEvent) => {
      const mod = IS_MAC
        ? e.metaKey && !e.ctrlKey
        : e.ctrlKey && !e.metaKey;
      const isFindKey = e.key.toLowerCase() === 'f' || e.code === 'KeyF';
      if (!mod || e.altKey || e.shiftKey || !isFindKey) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      const state = useWorkspaceStore.getState();
      if (state.settingsOpen || state.releaseNotesOpen || state.setupGuideOpen) {
        return;
      }

      const activeEl = document.activeElement as HTMLElement | null;
      const scopedEl = activeEl?.closest<HTMLElement>('[data-find-scope]');
      const scope = scopedEl?.dataset.findScope;

      if (scope === 'right-sidebar') {
        dispatchFindEvent({ scope: 'right-sidebar' });
        return;
      }
      if (scope === 'left-sidebar') {
        dispatchFindEvent({ scope: 'left-sidebar' });
        return;
      }
      if (scope === 'terminal' && scopedEl?.dataset.terminalId) {
        dispatchFindEvent({
          scope: 'terminal',
          terminalId: scopedEl.dataset.terminalId,
        });
        return;
      }

      const activeWs = state.workspaces.find(
        (w) => w.id === state.activeWorkspaceId,
      );
      const targetTermId =
        activeWs?.activeTerminalId ?? activeWs?.terminals[0]?.id;
      if (targetTermId) {
        dispatchFindEvent({ scope: 'terminal', terminalId: targetTermId });
      } else if (state.rightOpen) {
        dispatchFindEvent({ scope: 'right-sidebar' });
      } else if (state.leftOpen) {
        dispatchFindEvent({ scope: 'left-sidebar' });
      }
    };

    window.addEventListener('keydown', handleGlobalFind, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleGlobalFind, { capture: true });
    };
  }, []);

  // Sync HTML theme attribute, color-scheme class, and native window vibrancy.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = themeId;
    root.classList.toggle('dark', theme.isDark);
    void setWindowVibrancy(themeId === 'glass').catch(() => {});
  }, [themeId, theme.isDark]);

  // Track window maximized state for subtle outer border when unmaximized.
  useEffect(() => {
    const appWindow = getCurrentWindow();
    let active = true;

    void appWindow
      .isMaximized()
      .then((max) => {
        if (active) setIsMaximized(max);
      })
      .catch(() => {});

    let unlisten: (() => void) | undefined;
    void appWindow
      .onResized(async () => {
        try {
          const max = await appWindow.isMaximized();
          if (active) setIsMaximized(max);
        } catch {
          // Ignore teardown errors.
        }
      })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // Track viewport width so sidebar bounds adapt across window resizes and fullscreen.
  useEffect(() => {
    const handleResize = () => {
      setViewportWidth(window.innerWidth);
    };
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  // Width resizing for (a) Left Sidebar and (c) Right Sidebar.
  useEffect(() => {
    if (!resizingPanel) return;

    const handleMouseMove = (e: MouseEvent) => {
      const vw = window.innerWidth;
      if (resizingPanel === 'left') {
        setLeftWidth(e.clientX, vw);
      } else {
        setRightWidth(vw - e.clientX, vw);
      }
    };

    const handleMouseUp = () => {
      setResizingPanel(null);
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [resizingPanel, setLeftWidth, setRightWidth]);

  const NON_TEXT_INPUT_TYPES = new Set([
    'checkbox',
    'radio',
    'range',
    'button',
    'submit',
    'reset',
    'color',
    'file',
  ]);

  const handleGlobalContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (!target) {
      closeContextMenu();
      return;
    }

    const inputEl = target.closest('input, textarea') as
      | HTMLInputElement
      | HTMLTextAreaElement
      | null;

    if (
      inputEl &&
      (inputEl instanceof HTMLTextAreaElement ||
        !NON_TEXT_INPUT_TYPES.has(inputEl.type.toLowerCase()))
    ) {
      const isEditable = !inputEl.readOnly && !inputEl.disabled;
      const start = inputEl.selectionStart ?? 0;
      const end = inputEl.selectionEnd ?? 0;
      const hasSelection = end > start;
      const selectedText = inputEl.value.slice(start, end);

      if (isEditable) {
        openContextMenu(e.clientX, e.clientY, [
          {
            id: 'cut',
            label: 'Cut',
            shortcut: `${MOD_LABEL}X`,
            disabled: !hasSelection,
            onSelect: async () => {
              if (await writeClipboardText(selectedText)) {
                replaceInputSelection(inputEl, '');
              }
            },
          },
          {
            id: 'copy',
            label: 'Copy',
            shortcut: `${MOD_LABEL}C`,
            disabled: !hasSelection,
            onSelect: () => {
              void writeClipboardText(selectedText);
            },
          },
          {
            id: 'paste',
            label: 'Paste',
            shortcut: `${MOD_LABEL}V`,
            onSelect: async () => {
              const text = await readClipboardText();
              if (text !== null) {
                replaceInputSelection(inputEl, text);
              }
            },
          },
          { type: 'separator' },
          {
            id: 'select-all',
            label: 'Select All',
            shortcut: `${MOD_LABEL}A`,
            disabled: inputEl.value.length === 0,
            onSelect: () => {
              inputEl.focus();
              inputEl.select();
            },
          },
        ]);
      } else {
        openContextMenu(e.clientX, e.clientY, [
          {
            id: 'copy',
            label: 'Copy',
            shortcut: `${MOD_LABEL}C`,
            disabled: !hasSelection,
            onSelect: () => {
              void writeClipboardText(selectedText);
            },
          },
          { type: 'separator' },
          {
            id: 'select-all',
            label: 'Select All',
            shortcut: `${MOD_LABEL}A`,
            disabled: inputEl.value.length === 0,
            onSelect: () => {
              inputEl.focus();
              inputEl.select();
            },
          },
        ]);
      }
      return;
    }

    const domSelection = window.getSelection()?.toString() ?? '';
    if (domSelection.length > 0) {
      openContextMenu(e.clientX, e.clientY, [
        {
          id: 'copy-selection',
          label: 'Copy',
          shortcut: `${MOD_LABEL}C`,
          onSelect: () => {
            void writeClipboardText(domSelection);
          },
        },
      ]);
      return;
    }

    closeContextMenu();
  };

  return (
    <div
      onContextMenu={handleGlobalContextMenu}
      className={`h-screen w-screen flex flex-col overflow-hidden relative font-sans ${
        theme.appBg
      } ${!isMaximized ? `border ${theme.border}` : ''}`}
    >
      {/* Liquid Glass Aurora Mesh Backdrop */}
      {themeId === 'glass' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden z-0"
          style={{
            backgroundImage: [
              'radial-gradient(620px circle at 12% 8%, rgba(37, 99, 235, 0.22), transparent 70%)',
              'radial-gradient(560px circle at 88% 42%, rgba(14, 165, 233, 0.15), transparent 70%)',
              'radial-gradient(600px circle at 48% 96%, rgba(6, 182, 212, 0.15), transparent 70%)',
            ].join(', '),
          }}
        />
      )}

      {/* (d) Top Bar */}
      <TopBar theme={theme} />

      {configLoaded &&
        !isProfileWindow &&
        !onboardingDismissed &&
        profilesCount === 0 &&
        !setupGuideOpen && <SetupBanner theme={theme} />}

      {/* Main Body: (a) Left + (b) Center Grid + (c) Right */}
      <div className="flex-1 flex min-h-0 overflow-hidden z-10">
        {leftOpen && (
          <>
            <LeftSidebar theme={theme} width={effectiveLeftWidth} />
            <div
              role="separator"
              aria-orientation="vertical"
              title="Drag to resize, double-click to reset"
              onMouseDown={() => setResizingPanel('left')}
              onDoubleClick={() => setLeftWidth(LEFT_DEFAULT_WIDTH, viewportWidth)}
              className="w-1 cursor-col-resize hover:bg-blue-500/60 transition-colors shrink-0"
            />
          </>
        )}

        {/* (b) Center Discrete Terminal Grid */}
        <main className="flex-1 min-w-0 min-h-0 p-3 overflow-hidden">
          {configLoaded &&
            workspaces.map((ws) => (
              <GridContainer
                key={ws.id}
                workspace={ws}
                isActive={ws.id === activeWorkspaceId}
                theme={theme}
              />
            ))}
        </main>

        {rightOpen && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              title="Drag to resize, double-click to reset"
              onMouseDown={() => setResizingPanel('right')}
              onDoubleClick={() => setRightWidth(RIGHT_DEFAULT_WIDTH, viewportWidth)}
              className="w-1 cursor-col-resize hover:bg-blue-500/60 transition-colors shrink-0"
            />
            <RightSidebar theme={theme} width={effectiveRightWidth} />
          </>
        )}
      </div>

      {settingsOpen && <SettingsModal theme={theme} />}
      {releaseNotesOpen && <ReleaseNotesModal theme={theme} />}
      {setupGuideOpen && <SetupGuideModal theme={theme} />}

      <ContextMenuHost theme={theme} />

      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 px-3.5 py-2 rounded-lg border shadow-2xl text-xs font-medium flex items-center gap-2 ${theme.panelBg}`}
        >
          <span className="w-2 h-2 rounded-full bg-blue-400" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}

export default App;
