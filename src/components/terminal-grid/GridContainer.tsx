import { useMemo } from 'react';
import { canFitAt, getEmptyCells } from '../../lib/gridMath';
import type { ThemeDefinition } from '../../lib/themes';
import { useWorkspaceStore, type Workspace } from '../../stores/workspaceStore';
import { EmptySlotCard } from './EmptySlotCard';
import { TerminalPane } from './TerminalPane';

interface GridContainerProps {
  workspace: Workspace;
  isActive: boolean;
  theme: ThemeDefinition;
}

export function GridContainer({ workspace, isActive, theme }: GridContainerProps) {
  const draggingTerminalId = useWorkspaceStore((s) => s.draggingTerminalId);
  const dropTarget = useWorkspaceStore((s) => s.dropTarget);
  const setActiveTerminal = useWorkspaceStore((s) => s.setActiveTerminal);
  const spawnTerminalAt = useWorkspaceStore((s) => s.spawnTerminalAt);
  const closeTerminal = useWorkspaceStore((s) => s.closeTerminal);
  const updateTerminalMeta = useWorkspaceStore((s) => s.updateTerminalMeta);
  const resizeTerminal4Dir = useWorkspaceStore((s) => s.resizeTerminal4Dir);
  const dropOnEmpty = useWorkspaceStore((s) => s.dropOnEmpty);
  const dropOnTerminal = useWorkspaceStore((s) => s.dropOnTerminal);
  const setDraggingTerminalId = useWorkspaceStore((s) => s.setDraggingTerminalId);
  const setDropTarget = useWorkspaceStore((s) => s.setDropTarget);
  const clearDropTarget = useWorkspaceStore((s) => s.clearDropTarget);

  const emptyCells = useMemo(
    () => getEmptyCells(workspace.terminals, workspace.cols, workspace.rows),
    [workspace.terminals, workspace.cols, workspace.rows],
  );

  return (
    <div
      className={isActive ? 'w-full h-full grid gap-3' : 'hidden'}
      style={{
        gridTemplateColumns: `repeat(${workspace.cols}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${workspace.rows}, minmax(0, 1fr))`,
      }}
    >
      {workspace.terminals.map((cell) => {
        const canExpand = {
          top: canFitAt(
            workspace.terminals,
            cell.id,
            cell.col,
            cell.row - 1,
            cell.colSpan,
            cell.rowSpan + 1,
            workspace.cols,
            workspace.rows,
          ),
          bottom: canFitAt(
            workspace.terminals,
            cell.id,
            cell.col,
            cell.row,
            cell.colSpan,
            cell.rowSpan + 1,
            workspace.cols,
            workspace.rows,
          ),
          left: canFitAt(
            workspace.terminals,
            cell.id,
            cell.col - 1,
            cell.row,
            cell.colSpan + 1,
            cell.rowSpan,
            workspace.cols,
            workspace.rows,
          ),
          right: canFitAt(
            workspace.terminals,
            cell.id,
            cell.col,
            cell.row,
            cell.colSpan + 1,
            cell.rowSpan,
            workspace.cols,
            workspace.rows,
          ),
        };

        return (
          <TerminalPane
            key={cell.id}
            cell={cell}
            profileId={workspace.profileId}
            profileName={workspace.profileId ? workspace.name : null}
            isFocused={workspace.activeTerminalId === cell.id}
            isWorkspaceActive={isActive}
            isDraggingAny={draggingTerminalId !== null}
            isDraggingSelf={draggingTerminalId === cell.id}
            isDropOver={dropTarget === cell.id && draggingTerminalId !== cell.id}
            canExpand={canExpand}
            theme={theme}
            onFocus={() => setActiveTerminal(workspace.id, cell.id)}
            onClose={() => closeTerminal(workspace.id, cell.id)}
            onResize4Dir={(edge, action) =>
              resizeTerminal4Dir(workspace.id, cell.id, edge, action)
            }
            onMetaChange={(patch) =>
              updateTerminalMeta(workspace.id, cell.id, patch)
            }
            onDragStart={() => setDraggingTerminalId(cell.id)}
            onDragEnd={() => {
              setDraggingTerminalId(null);
              setDropTarget(null);
            }}
            onDragOver={() => setDropTarget(cell.id)}
            onDragLeave={() => clearDropTarget(cell.id)}
            onDrop={(draggedId) => dropOnTerminal(workspace.id, cell.id, draggedId)}
          />
        );
      })}

      {emptyCells.map(({ col, row }) => {
        const key = `${col},${row}`;
        return (
          <EmptySlotCard
            key={key}
            col={col}
            row={row}
            isDraggingAny={draggingTerminalId !== null}
            isDropOver={dropTarget === key}
            theme={theme}
            onSpawn={() => spawnTerminalAt(workspace.id, col, row)}
            onDragOver={() => setDropTarget(key)}
            onDragLeave={() => clearDropTarget(key)}
            onDrop={(draggedId) => dropOnEmpty(workspace.id, col, row, draggedId)}
          />
        );
      })}
    </div>
  );
}
