export interface GridIconCell {
  col: number;
  row: number;
  colSpan: number;
  rowSpan: number;
}

interface WorkspaceGridIconProps {
  cols: number;
  rows: number;
  cells: GridIconCell[];
  accentColor?: string;
  active?: boolean;
  className?: string;
}

/**
 * Compact geometric preview of a workspace's terminal grid layout.
 */
export function WorkspaceGridIcon({
  cols,
  rows,
  cells,
  accentColor,
  active = false,
  className = 'w-3.5 h-3.5 shrink-0',
}: WorkspaceGridIconProps) {
  const safeCols = Math.max(1, Math.min(4, cols));
  const safeRows = Math.max(1, Math.min(4, rows));

  const origin = 3.25;
  const innerSpan = 9.5;
  const maxDim = Math.max(safeCols, safeRows);
  const gap = maxDim >= 4 ? 0.75 : maxDim === 3 ? 1.0 : 1.15;
  const cellW = (innerSpan - gap * (safeCols - 1)) / safeCols;
  const cellH = (innerSpan - gap * (safeRows - 1)) / safeRows;
  const radius = maxDim >= 4 ? 0.55 : maxDim === 3 ? 0.8 : 1.1;

  const occupied = new Set<string>();
  const normalizedCells: GridIconCell[] = [];

  for (const cell of cells) {
    const col = Math.max(0, Math.min(safeCols - 1, cell.col));
    const row = Math.max(0, Math.min(safeRows - 1, cell.row));
    const colSpan = Math.max(1, Math.min(safeCols - col, cell.colSpan));
    const rowSpan = Math.max(1, Math.min(safeRows - row, cell.rowSpan));

    normalizedCells.push({ col, row, colSpan, rowSpan });
    for (let c = col; c < col + colSpan; c += 1) {
      for (let r = row; r < row + rowSpan; r += 1) {
        occupied.add(`${c},${r}`);
      }
    }
  }

  const emptySlots: Array<{ col: number; row: number }> = [];
  for (let r = 0; r < safeRows; r += 1) {
    for (let c = 0; c < safeCols; c += 1) {
      if (!occupied.has(`${c},${r}`)) {
        emptySlots.push({ col: c, row: r });
      }
    }
  }

  const isSingle = safeCols === 1 && safeRows === 1;
  const occupiedFill = accentColor ?? 'currentColor';
  const occupiedOpacity = isSingle
    ? accentColor
      ? active
        ? 0.55
        : 0.38
      : active
        ? 0.24
        : 0.16
    : accentColor
      ? active
        ? 0.82
        : 0.58
      : active
        ? 0.68
        : 0.45;

  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className={className}>
      <rect
        x={1.25}
        y={1.25}
        width={13.5}
        height={13.5}
        rx={2.5}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.25}
        strokeOpacity={active ? 0.78 : 0.52}
      />

      {emptySlots.map(({ col, row }) => (
        <rect
          key={`empty-${col}-${row}`}
          x={origin + col * (cellW + gap)}
          y={origin + row * (cellH + gap)}
          width={cellW}
          height={cellH}
          rx={radius}
          fill="currentColor"
          fillOpacity={0.11}
        />
      ))}

      {normalizedCells.map((cell, index) => (
        <rect
          key={`cell-${cell.col}-${cell.row}-${index}`}
          x={origin + cell.col * (cellW + gap)}
          y={origin + cell.row * (cellH + gap)}
          width={cell.colSpan * cellW + (cell.colSpan - 1) * gap}
          height={cell.rowSpan * cellH + (cell.rowSpan - 1) * gap}
          rx={radius}
          fill={occupiedFill}
          fillOpacity={occupiedOpacity}
        />
      ))}
    </svg>
  );
}
