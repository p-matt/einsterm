export const TERMINAL_DRAG_MIME = 'application/x-einsterm-terminal';

export interface TerminalCell {
  id: string;
  col: number;
  row: number;
  colSpan: number;
  rowSpan: number;
  label: string;
  cwd?: string;
  shell?: string;
  startupCommand?: string;
}

export type ResizeEdge = 'top' | 'bottom' | 'left' | 'right';
export type ResizeAction = 'expand' | 'shrink';

export interface GridCoord {
  col: number;
  row: number;
}

export function getOccupiedMatrix(
  terminals: TerminalCell[],
  cols: number,
  rows: number,
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const term of terminals) {
    for (let c = term.col; c < term.col + term.colSpan; c += 1) {
      for (let r = term.row; r < term.row + term.rowSpan; r += 1) {
        if (c >= 0 && r >= 0 && c < cols && r < rows) {
          map[`${c},${r}`] = term.id;
        }
      }
    }
  }
  return map;
}

export function canFitAt(
  terminals: TerminalCell[],
  ignoreId: string | null,
  col: number,
  row: number,
  colSpan: number,
  rowSpan: number,
  cols: number,
  rows: number,
): boolean {
  if (
    col < 0 ||
    row < 0 ||
    colSpan < 1 ||
    rowSpan < 1 ||
    col + colSpan > cols ||
    row + rowSpan > rows
  ) {
    return false;
  }

  const others = ignoreId ? terminals.filter((t) => t.id !== ignoreId) : terminals;
  const occ = getOccupiedMatrix(others, cols, rows);

  for (let c = col; c < col + colSpan; c += 1) {
    for (let r = row; r < row + rowSpan; r += 1) {
      if (occ[`${c},${r}`]) {
        return false;
      }
    }
  }
  return true;
}

export function getEmptyCells(
  terminals: TerminalCell[],
  cols: number,
  rows: number,
): GridCoord[] {
  const occ = getOccupiedMatrix(terminals, cols, rows);
  const list: GridCoord[] = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if (!occ[`${c},${r}`]) {
        list.push({ col: c, row: r });
      }
    }
  }
  return list;
}

export function computeResize(
  terminals: TerminalCell[],
  termId: string,
  edge: ResizeEdge,
  action: ResizeAction,
  cols: number,
  rows: number,
): TerminalCell[] | null {
  const target = terminals.find((item) => item.id === termId);
  if (!target) return null;

  let { col, row, colSpan, rowSpan } = target;

  if (edge === 'right') {
    colSpan += action === 'expand' ? 1 : -1;
  } else if (edge === 'left') {
    if (action === 'expand') {
      col -= 1;
      colSpan += 1;
    } else {
      col += 1;
      colSpan -= 1;
    }
  } else if (edge === 'bottom') {
    rowSpan += action === 'expand' ? 1 : -1;
  } else if (edge === 'top') {
    if (action === 'expand') {
      row -= 1;
      rowSpan += 1;
    } else {
      row += 1;
      rowSpan -= 1;
    }
  }

  if (!canFitAt(terminals, termId, col, row, colSpan, rowSpan, cols, rows)) {
    return null;
  }

  return terminals.map((item) =>
    item.id === termId ? { ...item, col, row, colSpan, rowSpan } : item,
  );
}

export function computeDropOnEmpty(
  terminals: TerminalCell[],
  draggedId: string,
  col: number,
  row: number,
  cols: number,
  rows: number,
): TerminalCell[] {
  const dragged = terminals.find((t) => t.id === draggedId);
  if (!dragged) return terminals;

  const fitsWithSpan = canFitAt(
    terminals,
    dragged.id,
    col,
    row,
    dragged.colSpan,
    dragged.rowSpan,
    cols,
    rows,
  );

  if (!fitsWithSpan && !canFitAt(terminals, dragged.id, col, row, 1, 1, cols, rows)) {
    return terminals;
  }

  return terminals.map((t) =>
    t.id === dragged.id
      ? {
          ...t,
          col,
          row,
          colSpan: fitsWithSpan ? t.colSpan : 1,
          rowSpan: fitsWithSpan ? t.rowSpan : 1,
        }
      : t,
  );
}

export function computeSwapTerminals(
  terminals: TerminalCell[],
  sourceId: string,
  targetId: string,
): TerminalCell[] {
  if (sourceId === targetId) return terminals;

  const source = terminals.find((t) => t.id === sourceId);
  const target = terminals.find((t) => t.id === targetId);
  if (!source || !target) return terminals;

  return terminals.map((t) => {
    if (t.id === source.id) {
      return {
        ...t,
        col: target.col,
        row: target.row,
        colSpan: target.colSpan,
        rowSpan: target.rowSpan,
      };
    }
    if (t.id === target.id) {
      return {
        ...t,
        col: source.col,
        row: source.row,
        colSpan: source.colSpan,
        rowSpan: source.rowSpan,
      };
    }
    return t;
  });
}
