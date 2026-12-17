import { useRef, useState } from 'react';
import {
  ChevronDown,
  FileText,
  RefreshCw,
  Settings,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { APP_VERSION } from '../../lib/releaseNotes';
import type { ThemeDefinition } from '../../lib/themes';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import {
  DropdownHeader,
  DropdownItem,
  DropdownPanel,
  useDropdownDismiss,
} from '../ui/Dropdown';

interface AppMenuButtonProps {
  theme: ThemeDefinition;
}

export function AppMenuButton({ theme }: AppMenuButtonProps) {
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const setSetupGuideOpen = useWorkspaceStore((s) => s.setSetupGuideOpen);
  const reloadActiveWorkspace = useWorkspaceStore(
    (s) => s.reloadActiveWorkspace,
  );
  const setReleaseNotesOpen = useWorkspaceStore((s) => s.setReleaseNotesOpen);
  const [menuOpen, setMenuOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useDropdownDismiss(menuOpen, containerRef, () => setMenuOpen(false));

  return (
    <div ref={containerRef} className="relative flex items-center shrink-0">
      <button
        type="button"
        onClick={() => setMenuOpen((v) => !v)}
        title="EinsTerm Menu"
        aria-label="EinsTerm Menu"
        aria-expanded={menuOpen}
        className={`h-7 px-1.5 rounded-md flex items-center gap-1 transition-colors cursor-pointer ${
          menuOpen ? theme.activeBtn : theme.subtleBtn
        }`}
      >
        <div className="w-5 h-5 rounded-md bg-blue-500/15 border border-blue-500/30 flex items-center justify-center shrink-0">
          <Terminal className={`w-3 h-3 ${theme.accentText}`} />
        </div>
        <ChevronDown
          className={`w-3 h-3 opacity-60 transition-transform ${
            menuOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {menuOpen && (
        <DropdownPanel theme={theme} className="w-52">
          <DropdownHeader theme={theme}>EinsTerm</DropdownHeader>
          <DropdownItem
            theme={theme}
            icon={<Settings className="w-3.5 h-3.5 opacity-75 shrink-0" />}
            label="Settings"
            onClick={() => {
              setMenuOpen(false);
              openSettings('general');
            }}
          />
          <DropdownItem
            theme={theme}
            icon={<Sparkles className="w-3.5 h-3.5 opacity-75 shrink-0" />}
            label="Setup Guide"
            onClick={() => {
              setMenuOpen(false);
              setSetupGuideOpen(true);
            }}
          />
          <DropdownItem
            theme={theme}
            icon={<RefreshCw className="w-3.5 h-3.5 opacity-75 shrink-0" />}
            label="Reload Current Tab"
            title="Restart active workspace terminals, Explorer, and Git status"
            onClick={() => {
              setMenuOpen(false);
              void reloadActiveWorkspace();
            }}
          />
          <div className={`my-1 border-t ${theme.border}`} />
          <DropdownItem
            theme={theme}
            icon={<FileText className="w-3.5 h-3.5 opacity-75 shrink-0" />}
            label="Release Notes"
            badge={`v${APP_VERSION}`}
            onClick={() => {
              setMenuOpen(false);
              setReleaseNotesOpen(true);
            }}
          />
        </DropdownPanel>
      )}
    </div>
  );
}
