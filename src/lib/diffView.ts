import type { DiffLine } from './tauri';

export type DiffRenderItem =
  | { kind: 'line'; line: DiffLine; index: number }
  | { kind: 'expander'; start: number; end: number; count: number; key: string };

/**
 * Collapses long unchanged context runs into clickable GitHub-style expander rows
 * while preserving `contextLines` of surrounding context around every change.
 */
export function buildDiffRenderItems(
  lines: DiffLine[],
  expandedRanges: Record<string, boolean>,
  contextLines = 3,
): DiffRenderItem[] {
  if (lines.length === 0) return [];

  const hasChanges = lines.some((l) => l.kind !== 'ctx');
  if (!hasChanges) {
    return lines.map((line, index) => ({ kind: 'line', line, index }));
  }

  const visible = new Array<boolean>(lines.length).fill(false);

  for (let i = 0; i < lines.length; i++) {
    if (lines[i].kind !== 'ctx') {
      const from = Math.max(0, i - contextLines);
      const to = Math.min(lines.length - 1, i + contextLines);
      for (let k = from; k <= to; k++) {
        visible[k] = true;
      }
    }
  }

  for (const [rangeKey, isExpanded] of Object.entries(expandedRanges)) {
    if (!isExpanded) continue;
    const [startStr, endStr] = rangeKey.split('-');
    const start = Number(startStr);
    const end = Number(endStr);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    for (let k = Math.max(0, start); k <= Math.min(lines.length - 1, end); k++) {
      visible[k] = true;
    }
  }

  const items: DiffRenderItem[] = [];
  let idx = 0;
  while (idx < lines.length) {
    if (visible[idx]) {
      items.push({ kind: 'line', line: lines[idx], index: idx });
      idx++;
    } else {
      const start = idx;
      while (idx < lines.length && !visible[idx]) idx++;
      const end = idx - 1;
      items.push({
        kind: 'expander',
        start,
        end,
        count: end - start + 1,
        key: `${start}-${end}`,
      });
    }
  }

  return items;
}
