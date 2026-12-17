import { getCurrentWindow } from '@tauri-apps/api/window';
import type { ThemeDefinition } from '../../lib/themes';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { AppMenuButton } from './AppMenuButton';
import { SplitNewButton } from './SplitNewButton';
import { WindowControls } from './WindowControls';
import { WorkspaceTabs } from './WorkspaceTabs';

interface TopBarProps {
  theme: ThemeDefinition;
}

interface PanelToggleIconProps {
  side: 'left' | 'right';
  active: boolean;
  className?: string;
}

function PanelToggleIcon({
  side,
  active,
  className = 'w-4 h-4',
}: PanelToggleIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      {side === 'left' ? (
        <>
          {active && (
            <path
              d="M5 3h4v18H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"
              fill="currentColor"
              stroke="none"
            />
          )}
          <line x1="9" y1="3" x2="9" y2="21" />
        </>
      ) : (
        <>
          {active && (
            <path
              d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4V3Z"
              fill="currentColor"
              stroke="none"
            />
          )}
          <line x1="15" y1="3" x2="15" y2="21" />
        </>
      )}
    </svg>
  );
}

const isMacOS =
  typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgent);

export function TopBar({ theme }: TopBarProps) {
  const leftOpen = useWorkspaceStore((s) => s.leftOpen);
  const rightOpen = useWorkspaceStore((s) => s.rightOpen);
  const toggleLeft = useWorkspaceStore((s) => s.toggleLeft);
  const toggleRight = useWorkspaceStore((s) => s.toggleRight);

  return (
    <header
      className={`h-10 px-2.5 flex items-center border-b shrink-0 z-20 select-none ${
        isMacOS ? 'pl-[76px]' : ''
      } ${theme.topbarBg}`}
    >
      {/* Far Left: App Menu Dropdown + Left Panel (a) Toggle */}
      <div className="flex items-center gap-1 shrink-0">
        <AppMenuButton theme={theme} />

        <button
          type="button"
          onClick={toggleLeft}
          title="Toggle Left Panel (Explorer & Search)"
          aria-label="Toggle Left Panel"
          aria-pressed={leftOpen}
          className={`p-1.5 rounded-md transition-colors cursor-pointer ${theme.subtleBtn}`}
        >
          <PanelToggleIcon side="left" active={leftOpen} className="w-4 h-4" />
        </button>
      </div>

      {/* Center-Left: Recessed Tab Rail (Workspace Tabs + Split New Button) */}
      <div
        className={`flex items-center gap-0.5 rounded-lg p-0.5 border min-w-0 ml-3 mr-2 ${theme.tabRailBg}`}
      >
        <WorkspaceTabs theme={theme} />
        <SplitNewButton theme={theme} />
      </div>

      {/* Native Window Drag Region */}
      <div
        data-tauri-drag-region
        onDoubleClick={() => void getCurrentWindow().toggleMaximize()}
        className="flex-1 h-full min-w-12"
      />

      {/* Far Right: Right Panel (c) Toggle + Window Controls */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={toggleRight}
          title="Toggle Right Panel (Changes & Files)"
          aria-label="Toggle Right Panel"
          aria-pressed={rightOpen}
          className={`p-1.5 rounded-md transition-colors cursor-pointer ${theme.subtleBtn}`}
        >
          <PanelToggleIcon side="right" active={rightOpen} className="w-4 h-4" />
        </button>

        {!isMacOS && <WindowControls theme={theme} />}
      </div>
    </header>
  );
}
