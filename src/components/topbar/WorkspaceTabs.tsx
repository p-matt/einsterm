import { X } from 'lucide-react';
import type { ThemeDefinition } from '../../lib/themes';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { WorkspaceGridIcon } from '../ui/WorkspaceGridIcon';

interface WorkspaceTabsProps {
  theme: ThemeDefinition;
}

export function WorkspaceTabs({ theme }: WorkspaceTabsProps) {
  const workspaces = useWorkspaceStore((s) => s.workspaces);
  const activeWorkspaceId = useWorkspaceStore((s) => s.activeWorkspaceId);
  const setActiveWorkspace = useWorkspaceStore((s) => s.setActiveWorkspace);
  const closeWorkspace = useWorkspaceStore((s) => s.closeWorkspace);

  return (
    <div
      role="tablist"
      aria-label="Workspaces"
      className="flex items-center gap-0.5 overflow-x-auto no-scrollbar min-w-0"
    >
      {workspaces.map((ws) => {
        const isActive = ws.id === activeWorkspaceId;

        return (
          <div
            key={ws.id}
            role="tab"
            aria-selected={isActive}
            onClick={() => setActiveWorkspace(ws.id)}
            className={`group flex items-center gap-2 h-[26px] px-2.5 rounded-md border text-xs font-medium cursor-pointer transition-colors shrink-0 ${
              isActive ? theme.workspaceTabActive : theme.tabIdle
            }`}
          >
            <WorkspaceGridIcon
              cols={ws.cols}
              rows={ws.rows}
              cells={ws.terminals}
              accentColor={ws.profileId ? ws.color : undefined}
              active={isActive}
            />
            <span className="truncate max-w-[130px]">{ws.name}</span>
            {workspaces.length > 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  closeWorkspace(ws.id);
                }}
                title={`Close ${ws.name}`}
                aria-label={`Close ${ws.name}`}
                className={`p-0.5 rounded transition-opacity ${
                  theme.isDark ? 'hover:bg-white/10' : 'hover:bg-zinc-200/80'
                } ${
                  isActive
                    ? 'opacity-50 group-hover:opacity-100'
                    : 'opacity-0 group-hover:opacity-100'
                }`}
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
