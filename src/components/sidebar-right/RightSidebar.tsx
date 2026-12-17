import { useState } from 'react';
import type { ThemeDefinition } from '../../lib/themes';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { ChangesView } from './ChangesView';
import { FileViewer } from './FileViewer';

interface RightSidebarProps {
  theme: ThemeDefinition;
  width: number;
}

export function RightSidebar({ theme, width }: RightSidebarProps) {
  const themeId = useWorkspaceStore((s) => s.themeId);
  const rightTab = useWorkspaceStore((s) => s.rightTab);
  const setRightTab = useWorkspaceStore((s) => s.setRightTab);
  const openFiles = useWorkspaceStore((s) => s.openFiles);

  const [changesCount, setChangesCount] = useState(0);

  return (
    <aside
      data-find-scope="right-sidebar"
      style={{ width: `${width}px` }}
      className={`flex flex-col border-l shrink-0 min-h-0 overflow-hidden ${theme.panelBg}`}
    >
      {/* Segmented Control */}
      <div className={`p-2.5 border-b shrink-0 select-none ${theme.border}`}>
        <div
          className={`grid grid-cols-2 p-0.5 rounded-md border text-[11px] font-medium ${
            theme.border
          } ${theme.isDark ? 'bg-black/20' : 'bg-zinc-100'}`}
        >
          <button
            type="button"
            onClick={() => setRightTab('changes')}
            className={`py-1 rounded transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
              rightTab === 'changes' ? theme.tabActive : theme.mutedText
            }`}
          >
            <span>Changes</span>
            {changesCount > 0 && (
              <span className={`text-[10px] font-mono px-1 rounded bg-blue-500/15 ${theme.accentText}`}>
                {changesCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setRightTab('files')}
            className={`py-1 rounded transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
              rightTab === 'files' ? theme.tabActive : theme.mutedText
            }`}
          >
            <span>Files</span>
            {openFiles.length > 0 && (
              <span className="text-[10px] font-mono px-1 rounded bg-sky-500/15 text-sky-400">
                {openFiles.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Keep ChangesView mounted to preserve selected repo/diff and live count badge. */}
      <div
        className={
          rightTab === 'changes' ? 'flex-1 flex flex-col min-h-0' : 'hidden'
        }
      >
        <ChangesView
          theme={theme}
          themeId={themeId}
          isActive={rightTab === 'changes'}
          onCountChange={setChangesCount}
        />
      </div>

      <div
        className={
          rightTab === 'files' ? 'flex-1 flex flex-col min-h-0 min-w-0' : 'hidden'
        }
      >
        <FileViewer
          theme={theme}
          themeId={themeId}
          isActive={rightTab === 'files'}
        />
      </div>
    </aside>
  );
}
