import { useRef, useState } from 'react';
import { ArrowUpRight, ChevronDown, Layers, Plus } from 'lucide-react';
import { openProfileWindow } from '../../lib/tauri';
import type { ThemeDefinition } from '../../lib/themes';
import {
  MAX_WORKSPACE_TABS,
  useWorkspaceStore,
} from '../../stores/workspaceStore';
import {
  DropdownHeader,
  DropdownPanel,
  useDropdownDismiss,
} from '../ui/Dropdown';
import { WorkspaceGridIcon } from '../ui/WorkspaceGridIcon';

interface SplitNewButtonProps {
  theme: ThemeDefinition;
}

export function SplitNewButton({ theme }: SplitNewButtonProps) {
  const defaultWorkspaceConfig = useWorkspaceStore(
    (s) => s.defaultWorkspaceConfig,
  );
  const profiles = useWorkspaceStore((s) => s.profiles);
  const workspaceCount = useWorkspaceStore((s) => s.workspaces.length);
  const addDefaultWorkspace = useWorkspaceStore((s) => s.addDefaultWorkspace);
  const openProfileInTab = useWorkspaceStore((s) => s.openProfileInTab);
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const refreshProfiles = useWorkspaceStore((s) => s.refreshProfiles);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const atTabLimit = workspaceCount >= MAX_WORKSPACE_TABS;
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuAlign, setMenuAlign] = useState<'left' | 'right'>('left');
  const containerRef = useRef<HTMLDivElement | null>(null);

  useDropdownDismiss(menuOpen, containerRef, () => setMenuOpen(false));

  const toggleMenu = () => {
    setMenuOpen((open) => {
      const next = !open;
      if (next) {
        const rect = containerRef.current?.getBoundingClientRect();
        setMenuAlign(
          rect && rect.left + 264 > window.innerWidth ? 'right' : 'left',
        );
        void refreshProfiles();
      }
      return next;
    });
  };

  return (
    <div ref={containerRef} className="relative flex items-center shrink-0">
      <div className="group/new flex items-center rounded-md overflow-hidden">
        <button
          type="button"
          onClick={addDefaultWorkspace}
          disabled={atTabLimit}
          title={
            atTabLimit
              ? `Maximum ${MAX_WORKSPACE_TABS} tabs reached`
              : `New default workspace (${defaultWorkspaceConfig.cols}×${defaultWorkspaceConfig.rows})`
          }
          aria-label="New default workspace"
          className={`h-[26px] px-1.5 flex items-center justify-center rounded-l-md transition-colors ${
            atTabLimit
              ? 'opacity-35 cursor-not-allowed'
              : `cursor-pointer ${theme.subtleBtn}`
          }`}
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <div
          className={`w-px h-3 transition-colors ${
            theme.isDark
              ? 'bg-white/[0.08] group-hover/new:bg-white/15'
              : 'bg-zinc-300/70 group-hover/new:bg-zinc-300'
          }`}
        />
        <button
          type="button"
          onClick={toggleMenu}
          title="Open saved profile"
          aria-label="Open saved profile menu"
          aria-expanded={menuOpen}
          className={`h-[26px] px-1.5 flex items-center justify-center rounded-r-md transition-colors cursor-pointer ${
            menuOpen ? theme.activeBtn : theme.subtleBtn
          }`}
        >
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform ${
              menuOpen ? 'rotate-180' : ''
            }`}
          />
        </button>
      </div>

      {menuOpen && (
        <DropdownPanel theme={theme} align={menuAlign} className="w-64">
          <DropdownHeader theme={theme}>Profiles</DropdownHeader>

          {profiles.length === 0 ? (
            <div
              className={`mx-2 my-1 px-2.5 py-2.5 rounded-md border border-dashed space-y-2 ${theme.border}`}
            >
              <div className="flex items-center gap-2 text-xs font-medium">
                <Layers className={`w-3.5 h-3.5 ${theme.accentText} shrink-0`} />
                <span>No saved profiles yet</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  openSettings('profiles');
                }}
                className={`w-full py-1 px-2 rounded text-[11px] font-medium bg-blue-500/15 ${theme.accentText} hover:bg-blue-500/25 transition-colors cursor-pointer`}
              >
                Create Profile...
              </button>
            </div>
          ) : (
            <div className="max-h-64 overflow-y-auto">
              {profiles.map((profile) => (
                <div
                  key={profile.id}
                  className={`mx-1 px-2 py-1.5 rounded-md flex items-center justify-between text-xs transition-colors group ${theme.subtleBtn}`}
                >
                  <button
                    type="button"
                    disabled={atTabLimit}
                    onClick={() => {
                      if (openProfileInTab(profile)) {
                        setMenuOpen(false);
                      }
                    }}
                    title={
                      atTabLimit
                        ? `Maximum ${MAX_WORKSPACE_TABS} tabs reached`
                        : undefined
                    }
                    className={`flex items-center gap-2 flex-1 text-left min-w-0 ${
                      atTabLimit
                        ? 'opacity-45 cursor-not-allowed'
                        : 'cursor-pointer'
                    }`}
                  >
                    <WorkspaceGridIcon
                      cols={profile.cols}
                      rows={profile.rows}
                      cells={profile.terminals}
                      accentColor={profile.color}
                      active
                    />
                    <span className="truncate">{profile.name}</span>
                    <span className={`text-[10px] font-mono shrink-0 ${theme.mutedText}`}>
                      {profile.cols}×{profile.rows}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuOpen(false);
                      void openProfileWindow(profile.id)
                        .then(() => {
                          showToast(`Launched "${profile.name}" in new window`);
                        })
                        .catch((err: unknown) => {
                          const msg = err instanceof Error ? err.message : String(err);
                          showToast(`Failed to open window: ${msg}`);
                        });
                    }}
                    title="Open in new window"
                    aria-label={`Open ${profile.name} in new window`}
                    className={`p-1 rounded opacity-0 group-hover:opacity-100 hover:bg-blue-500/20 ${theme.accentText} transition-all shrink-0 cursor-pointer`}
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </DropdownPanel>
      )}
    </div>
  );
}
