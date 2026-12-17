import { useEffect, useMemo, useState } from 'react';
import { Play, Plus, X } from 'lucide-react';
import { canFitAt, getEmptyCells, type TerminalCell } from '../../lib/gridMath';
import type { TerminalTemplate, WorkspaceLayoutConfig } from '../../lib/tauri';
import type { ThemeDefinition } from '../../lib/themes';
import { NumberStepper, ToggleSwitch } from './SettingsControls';
import { WorkingDirectoryInput } from './WorkingDirectoryInput';

interface InteractiveGridPickerProps {
  value: WorkspaceLayoutConfig;
  onChange: (next: WorkspaceLayoutConfig) => void;
  theme: ThemeDefinition;
}

let tplCounter = 100;
const nextTemplateId = (): string => `tpl-${++tplCounter}-${Date.now()}`;

export function InteractiveGridPicker({
  value,
  onChange,
  theme,
}: InteractiveGridPickerProps) {
  const { cols, rows, terminals, leftOpen, rightOpen } = value;
  const [selectedId, setSelectedId] = useState<string | null>(
    terminals[0]?.id ?? null,
  );

  useEffect(() => {
    if (selectedId && !terminals.some((t) => t.id === selectedId)) {
      setSelectedId(terminals[0]?.id ?? null);
    } else if (!selectedId && terminals.length > 0) {
      setSelectedId(terminals[0].id);
    }
  }, [terminals, selectedId]);

  const selectedTerm = terminals.find((t) => t.id === selectedId) ?? null;

  const gridCells = useMemo<TerminalCell[]>(
    () =>
      terminals.map((t) => ({
        id: t.id,
        col: t.col,
        row: t.row,
        colSpan: t.colSpan,
        rowSpan: t.rowSpan,
        label: t.label,
      })),
    [terminals],
  );

  const emptyCells = useMemo(
    () => getEmptyCells(gridCells, cols, rows),
    [gridCells, cols, rows],
  );

  const adjustGridSize = (axis: 'cols' | 'rows', delta: number) => {
    const nextCols =
      axis === 'cols' ? Math.min(4, Math.max(1, cols + delta)) : cols;
    const nextRows =
      axis === 'rows' ? Math.min(4, Math.max(1, rows + delta)) : rows;

    const nextTerminals = terminals
      .filter((t) => t.col < nextCols && t.row < nextRows)
      .map((t) => ({
        ...t,
        colSpan: Math.min(t.colSpan, nextCols - t.col),
        rowSpan: Math.min(t.rowSpan, nextRows - t.row),
      }));

    onChange({
      ...value,
      cols: nextCols,
      rows: nextRows,
      terminals: nextTerminals,
    });
  };

  const addTerminalAt = (col: number, row: number) => {
    const created: TerminalTemplate = {
      id: nextTemplateId(),
      col,
      row,
      colSpan: 1,
      rowSpan: 1,
      label: `Shell ${terminals.length + 1}`,
      cwd: '',
      startupCommand: null,
    };
    onChange({ ...value, terminals: [...terminals, created] });
    setSelectedId(created.id);
  };

  const removeTerminal = (id: string) => {
    onChange({ ...value, terminals: terminals.filter((t) => t.id !== id) });
  };

  const updateSelected = (patch: Partial<TerminalTemplate>) => {
    if (!selectedTerm) return;
    onChange({
      ...value,
      terminals: terminals.map((t) =>
        t.id === selectedTerm.id ? { ...t, ...patch } : t,
      ),
    });
  };

  const adjustSelectedSpan = (axis: 'col' | 'row', delta: number) => {
    if (!selectedTerm) return;
    const nextColSpan =
      axis === 'col' ? selectedTerm.colSpan + delta : selectedTerm.colSpan;
    const nextRowSpan =
      axis === 'row' ? selectedTerm.rowSpan + delta : selectedTerm.rowSpan;

    if (
      canFitAt(
        gridCells,
        selectedTerm.id,
        selectedTerm.col,
        selectedTerm.row,
        nextColSpan,
        nextRowSpan,
        cols,
        rows,
      )
    ) {
      updateSelected({ colSpan: nextColSpan, rowSpan: nextRowSpan });
    }
  };

  const canExpandWidth = selectedTerm
    ? canFitAt(
        gridCells,
        selectedTerm.id,
        selectedTerm.col,
        selectedTerm.row,
        selectedTerm.colSpan + 1,
        selectedTerm.rowSpan,
        cols,
        rows,
      )
    : false;

  const canExpandHeight = selectedTerm
    ? canFitAt(
        gridCells,
        selectedTerm.id,
        selectedTerm.col,
        selectedTerm.row,
        selectedTerm.colSpan,
        selectedTerm.rowSpan + 1,
        cols,
        rows,
      )
    : false;

  return (
    <div className="space-y-3.5">
      {/* Top Toolbar: Hint + Grid Dimension Steppers */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`text-[11px] ${theme.mutedText}`}>
          Click <strong className="font-medium">+</strong> to add, or select a
          terminal to configure.
        </span>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5">
            <span className={`text-[11px] ${theme.mutedText}`}>Cols</span>
            <NumberStepper
              value={cols}
              min={1}
              max={4}
              decrementLabel="Remove column"
              incrementLabel="Add column"
              theme={theme}
              onDecrement={() => adjustGridSize('cols', -1)}
              onIncrement={() => adjustGridSize('cols', 1)}
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className={`text-[11px] ${theme.mutedText}`}>Rows</span>
            <NumberStepper
              value={rows}
              min={1}
              max={4}
              decrementLabel="Remove row"
              incrementLabel="Add row"
              theme={theme}
              onDecrement={() => adjustGridSize('rows', -1)}
              onIncrement={() => adjustGridSize('rows', 1)}
            />
          </div>
        </div>
      </div>

      {/* Grid Canvas */}
      <div
        className={`h-36 rounded-xl border p-2 grid gap-2 ${theme.codeBg} ${theme.border}`}
        style={{
          gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
        }}
      >
        {terminals.map((t) => {
          const isSelected = t.id === selectedId;
          return (
            <div
              key={t.id}
              onClick={() => setSelectedId(t.id)}
              style={{
                gridColumn: `${t.col + 1} / span ${t.colSpan}`,
                gridRow: `${t.row + 1} / span ${t.rowSpan}`,
              }}
              className={`relative rounded-lg border p-2 flex flex-col justify-between cursor-pointer transition-all overflow-hidden ${
                isSelected
                  ? 'border-blue-500 bg-blue-500/15 ring-1 ring-blue-500/35'
                  : theme.id === 'glass'
                    ? 'border-white/[0.14] bg-white/[0.06] hover:border-blue-400/50'
                    : `${theme.border} ${theme.panelBg} hover:border-blue-400/50`
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-semibold truncate">
                  {t.label || 'Shell'}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeTerminal(t.id);
                  }}
                  title="Remove terminal"
                  aria-label={`Remove ${t.label}`}
                  className="p-0.5 rounded opacity-60 hover:opacity-100 hover:bg-rose-500/20 hover:text-rose-400 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
              <div className="space-y-0.5">
                <div className={`text-[10px] font-mono truncate ${theme.mutedText}`}>
                  {t.cwd.trim() || '~'}
                </div>
                {t.startupCommand?.trim() && (
                  <div className="text-[9px] font-mono text-emerald-400 truncate flex items-center gap-1">
                    <Play className="w-2.5 h-2.5 shrink-0" />
                    {t.startupCommand}
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {emptyCells.map(({ col, row }) => (
          <button
            key={`${col},${row}`}
            type="button"
            onClick={() => addTerminalAt(col, row)}
            style={{
              gridColumn: `${col + 1} / span 1`,
              gridRow: `${row + 1} / span 1`,
            }}
            title={`Add terminal at [${col}, ${row}]`}
            className={`rounded-lg border border-dashed flex items-center justify-center transition-colors cursor-pointer ${
              theme.id === 'glass'
                ? 'bg-white/[0.03] border-white/[0.12] hover:border-white/[0.24] hover:bg-white/[0.07]'
                : theme.emptyCardBg
            }`}
          >
            <Plus className="w-4 h-4 opacity-55" />
          </button>
        ))}
      </div>

      {/* Selected Terminal Editor */}
      {selectedTerm ? (
        <div
          className={`p-3 rounded-xl border space-y-2.5 ${theme.border} ${theme.codeBg}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className={`text-xs font-semibold truncate ${theme.accentText}`}>
                {selectedTerm.label || 'Shell'}
              </span>
              <span
                className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${theme.border} ${theme.mutedText}`}
              >
                [{selectedTerm.col}, {selectedTerm.row}]
              </span>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1.5">
                <span className={`text-[11px] ${theme.mutedText}`}>Width</span>
                <NumberStepper
                  value={selectedTerm.colSpan}
                  canDecrement={selectedTerm.colSpan > 1}
                  canIncrement={canExpandWidth}
                  decrementLabel="Decrease width span"
                  incrementLabel="Increase width span"
                  theme={theme}
                  onDecrement={() => adjustSelectedSpan('col', -1)}
                  onIncrement={() => adjustSelectedSpan('col', 1)}
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className={`text-[11px] ${theme.mutedText}`}>Height</span>
                <NumberStepper
                  value={selectedTerm.rowSpan}
                  canDecrement={selectedTerm.rowSpan > 1}
                  canIncrement={canExpandHeight}
                  decrementLabel="Decrease height span"
                  incrementLabel="Increase height span"
                  theme={theme}
                  onDecrement={() => adjustSelectedSpan('row', -1)}
                  onIncrement={() => adjustSelectedSpan('row', 1)}
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className={`block text-[10px] mb-1 ${theme.mutedText}`}>
                Label
              </label>
              <input
                type="text"
                value={selectedTerm.label}
                onChange={(e) => updateSelected({ label: e.target.value })}
                placeholder="Shell"
                className={`w-full h-8 text-xs px-2.5 rounded-md border outline-none ${theme.inputBg}`}
              />
            </div>
            <div>
              <label className={`block text-[10px] mb-1 ${theme.mutedText}`}>
                Working directory
              </label>
              <WorkingDirectoryInput
                value={selectedTerm.cwd}
                onChange={(cwd) => updateSelected({ cwd })}
                theme={theme}
              />
            </div>
          </div>

          <div>
            <label className={`block text-[10px] mb-1 ${theme.mutedText}`}>
              Startup command
            </label>
            <input
              type="text"
              value={selectedTerm.startupCommand ?? ''}
              onChange={(e) =>
                updateSelected({
                  startupCommand: e.target.value ? e.target.value : null,
                })
              }
              placeholder="Optional command on launch, e.g. npm run dev"
              className={`w-full text-xs px-2.5 py-1.5 rounded-md border outline-none font-mono ${theme.inputBg}`}
            />
          </div>
        </div>
      ) : (
        <div
          className={`p-3 rounded-xl border border-dashed text-center text-xs ${theme.border} ${theme.mutedText}`}
        >
          Click any <strong>+</strong> cell above to add and configure a terminal.
        </div>
      )}

      {/* Default Sidebars */}
      <div className="grid grid-cols-2 gap-3 pt-1">
        <div
          className={`px-3 py-2 rounded-lg border flex items-center justify-between gap-2 ${theme.border}`}
        >
          <span className="text-xs">Explorer sidebar</span>
          <ToggleSwitch
            checked={leftOpen}
            label="Open Explorer sidebar by default"
            theme={theme}
            onChange={(next) => onChange({ ...value, leftOpen: next })}
          />
        </div>
        <div
          className={`px-3 py-2 rounded-lg border flex items-center justify-between gap-2 ${theme.border}`}
        >
          <span className="text-xs">Inspector sidebar</span>
          <ToggleSwitch
            checked={rightOpen}
            label="Open Inspector sidebar by default"
            theme={theme}
            onChange={(next) => onChange({ ...value, rightOpen: next })}
          />
        </div>
      </div>
    </div>
  );
}
