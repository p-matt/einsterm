import { Plus } from 'lucide-react';
import { TERMINAL_DRAG_MIME } from '../../lib/gridMath';
import type { ThemeDefinition } from '../../lib/themes';

interface EmptySlotCardProps {
  col: number;
  row: number;
  isDraggingAny: boolean;
  isDropOver: boolean;
  theme: ThemeDefinition;
  onSpawn: () => void;
  onDragOver: () => void;
  onDragLeave: () => void;
  onDrop: (draggedId?: string) => void;
}

export function EmptySlotCard({
  col,
  row,
  isDraggingAny,
  isDropOver,
  theme,
  onSpawn,
  onDragOver,
  onDragLeave,
  onDrop,
}: EmptySlotCardProps) {
  const handleDragEnterOrOver = (e: React.DragEvent<HTMLButtonElement>) => {
    const isTerminalDrag =
      isDraggingAny || e.dataTransfer.types.includes(TERMINAL_DRAG_MIME);
    if (!isTerminalDrag) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    onDragOver();
  };

  return (
    <button
      type="button"
      style={{
        gridColumn: `${col + 1} / span 1`,
        gridRow: `${row + 1} / span 1`,
      }}
      onClick={onSpawn}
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
        if (!isTerminalDrag) return;
        e.preventDefault();
        const draggedId =
          e.dataTransfer.getData(TERMINAL_DRAG_MIME) ||
          e.dataTransfer.getData('text/plain') ||
          undefined;
        onDrop(draggedId);
      }}
      className={`rounded-xl border border-dashed flex flex-col items-center justify-center gap-1.5 transition-all group cursor-pointer ${
        isDropOver
          ? theme.isDark
            ? 'border-zinc-400/75 bg-white/[0.06] ring-1 ring-zinc-400/30'
            : 'border-zinc-500/75 bg-zinc-900/[0.05] ring-1 ring-zinc-500/25'
          : theme.emptyCardBg
      }`}
    >
      <div
        className={`pointer-events-none w-8 h-8 rounded-full flex items-center justify-center border transition-colors ${
          theme.border
        } ${
          isDropOver
            ? theme.isDark
              ? 'bg-white/15 text-zinc-100 border-zinc-400/60'
              : 'bg-zinc-900/10 text-zinc-900 border-zinc-500/60'
            : theme.isDark
              ? 'group-hover:bg-white/[0.05] group-hover:border-white/[0.18]'
              : 'group-hover:bg-zinc-900/[0.04] group-hover:border-zinc-300'
        }`}
      >
        <Plus className="w-3.5 h-3.5 opacity-55 group-hover:opacity-90 transition-opacity" />
      </div>
      <span
        className={`pointer-events-none text-[11px] font-medium opacity-75 group-hover:opacity-100 transition-opacity ${theme.mutedText}`}
      >
        {isDropOver ? 'Drop terminal here' : 'New terminal'}
      </span>
    </button>
  );
}
