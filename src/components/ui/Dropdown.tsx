import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { ThemeDefinition, ThemeId } from '../../lib/themes';

export const MENU_SURFACE_CLASSES: Record<ThemeId, string> = {
  obsidian: 'bg-[#161920] border-[#2A2E39] text-zinc-200',
  paper: 'bg-white border-zinc-200 text-zinc-800',
  glass: 'bg-[#121624]/92 backdrop-blur-xl border-white/[0.16] text-white',
  midnight: 'bg-[#1A1E2E] border-[#2E3550] text-[#C8D3F5]',
};

/** Dismisses an open dropdown on outside pointer down or Escape key. */
export function useDropdownDismiss(
  isOpen: boolean,
  containerRef: RefObject<HTMLElement | null>,
  onClose: () => void,
): void {
  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        onClose();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, containerRef, onClose]);
}

interface DropdownPanelProps {
  theme: ThemeDefinition;
  align?: 'left' | 'right' | 'stretch';
  side?: 'bottom' | 'top';
  role?: 'menu' | 'listbox';
  className?: string;
  children: ReactNode;
}

export function DropdownPanel({
  theme,
  align = 'left',
  side = 'bottom',
  role = 'menu',
  className = '',
  children,
}: DropdownPanelProps) {
  const alignClass =
    align === 'right'
      ? 'right-0'
      : align === 'stretch'
        ? 'inset-x-0'
        : 'left-0';
  const sideClass = side === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5';
  const shadowClass = theme.isDark
    ? 'shadow-md shadow-black/30'
    : 'shadow-sm shadow-black/10';

  return (
    <div
      role={role}
      className={`absolute ${alignClass} ${sideClass} rounded-lg border py-1.5 z-50 ${shadowClass} ${
        MENU_SURFACE_CLASSES[theme.id]
      } ${className}`}
    >
      {children}
    </div>
  );
}

interface DropdownHeaderProps {
  theme: ThemeDefinition;
  children: ReactNode;
}

export function DropdownHeader({ theme, children }: DropdownHeaderProps) {
  return (
    <div
      className={`px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider ${theme.mutedText}`}
    >
      {children}
    </div>
  );
}

interface DropdownItemProps {
  theme: ThemeDefinition;
  onClick: () => void;
  icon?: ReactNode;
  label: string;
  badge?: string;
  selected?: boolean;
  role?: 'menuitem' | 'option';
  title?: string;
  className?: string;
}

export function DropdownItem({
  theme,
  onClick,
  icon,
  label,
  badge,
  selected = false,
  role = 'menuitem',
  title,
  className = '',
}: DropdownItemProps) {
  return (
    <button
      type="button"
      role={role}
      aria-selected={role === 'option' ? selected : undefined}
      title={title}
      onClick={onClick}
      className={`w-full px-2.5 py-1.5 text-xs flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
        theme.subtleBtn
      } ${className}`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {icon}
        <span className={`truncate ${selected ? 'font-medium' : ''}`}>
          {label}
        </span>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {badge && (
          <span className={`text-[10px] font-mono ${theme.mutedText}`}>
            {badge}
          </span>
        )}
        {selected && (
          <Check
            className={`w-3 h-3 shrink-0 ${
              theme.isDark ? 'text-zinc-200' : 'text-zinc-800'
            }`}
          />
        )}
      </div>
    </button>
  );
}

export interface DropdownSelectOption {
  value: string;
  label: string;
  badge?: string;
  title?: string;
}

interface DropdownSelectProps {
  theme: ThemeDefinition;
  value: string;
  options: DropdownSelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  header?: string;
  className?: string;
}

export function DropdownSelect({
  theme,
  value,
  options,
  onChange,
  ariaLabel,
  header,
  className = '',
}: DropdownSelectProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useDropdownDismiss(open, containerRef, () => setOpen(false));

  const selectedOption = options.find((opt) => opt.value === value) ?? options[0];
  const openTriggerClass = theme.isDark
    ? 'bg-white/[0.07] text-zinc-100'
    : 'bg-zinc-200/70 text-zinc-900';

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={selectedOption?.title ?? selectedOption?.label}
        className={`w-full h-7 px-2 rounded-md border text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer outline-none ${
          theme.inputBg
        } ${open ? openTriggerClass : ''}`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="truncate">{selectedOption?.label ?? ''}</span>
          {selectedOption?.badge && (
            <span className={`text-[10px] font-mono shrink-0 ${theme.mutedText}`}>
              {selectedOption.badge}
            </span>
          )}
        </div>
        <ChevronDown
          className={`w-3.5 h-3.5 opacity-60 shrink-0 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <DropdownPanel theme={theme} align="stretch" role="listbox">
          {header && <DropdownHeader theme={theme}>{header}</DropdownHeader>}
          <div className="max-h-56 overflow-y-auto">
            {options.map((option) => (
              <DropdownItem
                key={option.value}
                theme={theme}
                role="option"
                label={option.label}
                badge={option.badge}
                title={option.title}
                selected={option.value === value}
                onClick={() => {
                  onChange(option.value);
                  setOpen(false);
                }}
              />
            ))}
          </div>
        </DropdownPanel>
      )}
    </div>
  );
}
