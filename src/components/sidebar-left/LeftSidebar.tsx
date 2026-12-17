import { useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Folder } from 'lucide-react';
import { onFindEvent } from '../../lib/findEvents';
import { unwatchDir, watchDir, type FsChangedEvent } from '../../lib/tauri';
import type { ThemeDefinition } from '../../lib/themes';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { DropdownSelect } from '../ui/Dropdown';
import { ContentSearch } from './ContentSearch';
import { FileExplorer } from './FileExplorer';

interface LeftSidebarProps {
  theme: ThemeDefinition;
  width: number;
}

export function LeftSidebar({ theme, width }: LeftSidebarProps) {
  const workspaces = useWorkspaceStore((s) => s.workspaces);
  const activeWorkspaceId = useWorkspaceStore((s) => s.activeWorkspaceId);
  const fsRefreshTick = useWorkspaceStore((s) => s.fsRefreshTick);

  const asideRef = useRef<HTMLElement | null>(null);
  const [tab, setTab] = useState<'files' | 'search'>('files');
  const [contextMode, setContextMode] = useState<string>('follow');
  const [refreshTick, setRefreshTick] = useState(0);

  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId);
  const activeTerm = activeWs?.terminals.find(
    (t) => t.id === activeWs.activeTerminalId,
  );

  const uniqueCwds = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const term of activeWs?.terminals ?? []) {
      if (term.cwd && !seen.has(term.cwd)) {
        seen.add(term.cwd);
        list.push(term.cwd);
      }
    }
    return list;
  }, [activeWs?.terminals]);

  const activeTerminalCwd = activeTerm?.cwd ?? uniqueCwds[0] ?? '';
  const effectiveRoot =
    contextMode === 'follow' || !uniqueCwds.includes(contextMode)
      ? activeTerminalCwd
      : contextMode;

  useEffect(() => {
    if (contextMode !== 'follow' && !uniqueCwds.includes(contextMode)) {
      setContextMode('follow');
    }
  }, [contextMode, uniqueCwds]);

  // Watch the active root directory for live FS changes and refresh Explorer automatically.
  useEffect(() => {
    if (!effectiveRoot) {
      void unwatchDir().catch(() => {});
      return;
    }

    let disposed = false;
    let unlisten: (() => void) | undefined;

    void watchDir(effectiveRoot).catch(() => {});

    void getCurrentWindow()
      .listen<FsChangedEvent>('fs-changed', () => {
        if (!disposed) {
          setRefreshTick((t) => t + 1);
        }
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});

    return () => {
      disposed = true;
      unlisten?.();
      void unwatchDir().catch(() => {});
    };
  }, [effectiveRoot]);

  const activeDirLabel =
    activeTerminalCwd.split(/[\\/]/).filter(Boolean).pop() || 'None';

  const contextOptions = useMemo(
    () => [
      {
        value: 'follow',
        label: `Follow active terminal (${activeDirLabel})`,
        title: activeTerminalCwd || undefined,
      },
      ...uniqueCwds.map((cwd) => ({
        value: cwd,
        label: cwd,
        title: cwd,
      })),
    ],
    [activeDirLabel, activeTerminalCwd, uniqueCwds],
  );

  useEffect(() => {
    return onFindEvent((detail) => {
      if (detail.scope !== 'left-sidebar') return;
      const input = asideRef.current?.querySelector<HTMLInputElement>(
        'input[type="text"], input:not([type])',
      );
      if (input) {
        input.focus();
        input.select();
      }
    });
  }, []);

  return (
    <aside
      ref={asideRef}
      data-find-scope="left-sidebar"
      style={{ width: `${width}px` }}
      className={`flex flex-col border-r shrink-0 min-h-0 select-none ${theme.panelBg}`}
    >
      <div className="p-2.5 space-y-2 shrink-0">
        <DropdownSelect
          theme={theme}
          value={contextMode}
          options={contextOptions}
          onChange={setContextMode}
          ariaLabel="Explorer directory context"
          header="Directory Context"
        />

        <div
          className={`grid grid-cols-2 p-0.5 rounded-md border text-[11px] font-medium ${
            theme.border
          } ${theme.isDark ? 'bg-black/20' : 'bg-zinc-100'}`}
        >
          <button
            type="button"
            onClick={() => setTab('files')}
            className={`py-1 rounded transition-colors cursor-pointer ${
              tab === 'files' ? theme.tabActive : theme.mutedText
            }`}
          >
            Files
          </button>
          <button
            type="button"
            onClick={() => setTab('search')}
            className={`py-1 rounded transition-colors cursor-pointer ${
              tab === 'search' ? theme.tabActive : theme.mutedText
            }`}
          >
            Search
          </button>
        </div>
      </div>

      {!effectiveRoot ? (
        <div className="flex-1 flex flex-col items-center justify-center p-5 text-center gap-2">
          <div
            className={`w-9 h-9 rounded-xl border flex items-center justify-center ${theme.border}`}
          >
            <Folder className={`w-4 h-4 ${theme.accentText}`} />
          </div>
          <p className={`text-xs ${theme.mutedText}`}>
            Open a terminal in the grid to explore its working directory.
          </p>
        </div>
      ) : tab === 'files' ? (
        <FileExplorer
          rootPath={effectiveRoot}
          refreshTick={refreshTick + fsRefreshTick}
          theme={theme}
        />
      ) : (
        <ContentSearch rootPath={effectiveRoot} theme={theme} />
      )}
    </aside>
  );
}
