import type { Terminal } from '@xterm/xterm';
import { findTextMatches } from './textSearch';

export interface TerminalMatch {
  row: number;
  col: number;
  length: number;
}

export interface TerminalSearchResult {
  matches: TerminalMatch[];
  error: string | null;
}

/**
 * Scans the active xterm.js buffer (joining soft-wrapped rows) and maps matches to buffer coordinates.
 */
export function findTerminalMatches(
  terminal: Terminal,
  query: string,
  options: { caseSensitive: boolean; useRegex: boolean },
): TerminalSearchResult {
  if (!query) {
    return { matches: [], error: null };
  }

  const buffer = terminal.buffer.active;
  const cols = Math.max(1, terminal.cols);
  const matches: TerminalMatch[] = [];
  let row = 0;

  while (row < buffer.length) {
    const baseRow = row;
    let logicalText = '';
    let first = true;

    while (row < buffer.length) {
      const line = buffer.getLine(row);
      if (!line) break;
      if (!first && !line.isWrapped) break;

      const rowStr = line.translateToString(false);
      // Pad non-final wrapped rows to `cols` so offsets map cleanly back to row/col.
      const nextLine = row + 1 < buffer.length ? buffer.getLine(row + 1) : null;
      const isFollowedByWrapped = Boolean(nextLine?.isWrapped);
      logicalText += isFollowedByWrapped ? rowStr.padEnd(cols, ' ') : line.translateToString(true);

      first = false;
      row += 1;
    }

    if (!logicalText) continue;

    const { matches: lineMatches, error } = findTextMatches(logicalText, query, {
      caseSensitive: options.caseSensitive,
      useRegex: options.useRegex,
      maxMatches: 2000,
    });

    if (error) {
      return { matches: [], error };
    }

    for (const m of lineMatches) {
      matches.push({
        row: baseRow + Math.floor(m.from / cols),
        col: m.from % cols,
        length: m.to - m.from,
      });
      if (matches.length >= 5000) {
        return { matches, error: null };
      }
    }
  }

  return { matches, error: null };
}

/**
 * Highlights and centers a match inside an xterm.js terminal viewport.
 */
export function selectTerminalMatch(terminal: Terminal, match: TerminalMatch): void {
  terminal.select(match.col, match.row, match.length);
  const targetTop = Math.max(0, match.row - Math.floor(terminal.rows / 2));
  terminal.scrollToLine(targetTop);
}
