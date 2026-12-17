import { Minus, Plus } from 'lucide-react';
import type { ThemeDefinition } from '../../lib/themes';

interface ToggleSwitchProps {
  checked: boolean;
  label: string;
  theme: ThemeDefinition;
  onChange: (next: boolean) => void;
}

/**
 * Sober pill toggle switch styled with the active blue accent.
 */
export function ToggleSwitch({ checked, label, theme, onChange }: ToggleSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative w-9 h-5 rounded-full transition-colors cursor-pointer shrink-0 ${
        checked
          ? theme.isDark
            ? 'bg-blue-500'
            : 'bg-blue-600'
          : theme.isDark
            ? 'bg-white/15 hover:bg-white/20'
            : 'bg-zinc-300 hover:bg-zinc-400/80'
      }`}
    >
      <span
        className={`block w-3.5 h-3.5 rounded-full bg-white shadow-xs transition-transform ${
          checked ? 'translate-x-[18px]' : 'translate-x-[3px]'
        }`}
      />
    </button>
  );
}

interface SegmentedControlProps<T extends string | number> {
  value: T;
  options: { value: T; label: string }[];
  theme: ThemeDefinition;
  onChange: (next: T) => void;
}

/**
 * Compact segmented control pill bar.
 */
export function SegmentedControl<T extends string | number>({
  value,
  options,
  theme,
  onChange,
}: SegmentedControlProps<T>) {
  return (
    <div
      className={`inline-flex items-center p-0.5 rounded-lg border ${theme.tabRailBg}`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
              active
                ? `${theme.workspaceTabActive} border`
                : `border border-transparent ${theme.mutedText} ${
                    theme.isDark ? 'hover:text-zinc-200' : 'hover:text-zinc-800'
                  }`
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

interface NumberStepperProps {
  value: number;
  displayValue?: string;
  min?: number;
  max?: number;
  canDecrement?: boolean;
  canIncrement?: boolean;
  decrementLabel: string;
  incrementLabel: string;
  theme: ThemeDefinition;
  onDecrement: () => void;
  onIncrement: () => void;
}

/**
 * Compact - / + stepper pill for numeric settings and grid dimensions.
 */
export function NumberStepper({
  value,
  displayValue,
  min,
  max,
  canDecrement,
  canIncrement,
  decrementLabel,
  incrementLabel,
  theme,
  onDecrement,
  onIncrement,
}: NumberStepperProps) {
  const decrementAllowed =
    canDecrement ?? (min !== undefined ? value > min : true);
  const incrementAllowed =
    canIncrement ?? (max !== undefined ? value < max : true);

  return (
    <div
      className={`inline-flex items-center rounded-lg border p-0.5 ${theme.tabRailBg}`}
    >
      <button
        type="button"
        aria-label={decrementLabel}
        disabled={!decrementAllowed}
        onClick={onDecrement}
        className={`p-1 rounded-md transition-colors ${
          !decrementAllowed
            ? 'opacity-30 cursor-not-allowed'
            : `cursor-pointer ${theme.subtleBtn}`
        }`}
      >
        <Minus className="w-3 h-3" />
      </button>
      <span className="px-2 text-[11px] font-mono font-medium tabular-nums min-w-[28px] text-center">
        {displayValue ?? value}
      </span>
      <button
        type="button"
        aria-label={incrementLabel}
        disabled={!incrementAllowed}
        onClick={onIncrement}
        className={`p-1 rounded-md transition-colors ${
          !incrementAllowed
            ? 'opacity-30 cursor-not-allowed'
            : `cursor-pointer ${theme.subtleBtn}`
        }`}
      >
        <Plus className="w-3 h-3" />
      </button>
    </div>
  );
}
