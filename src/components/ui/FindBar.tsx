import type { RefObject } from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import type { ThemeDefinition } from '../../lib/themes';

interface FindBarProps {
  theme: ThemeDefinition;
  variant: 'floating' | 'inline';
  query: string;
  onQueryChange: (next: string) => void;
  onClose: () => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  placeholder?: string;
  ariaLabel?: string;
  caseSensitive?: boolean;
  onToggleCaseSensitive?: () => void;
  useRegex?: boolean;
  onToggleRegex?: () => void;
  matchCount?: number;
  activeIndex?: number;
  statusText?: string;
  error?: string | null;
  onPrev?: () => void;
  onNext?: () => void;
  className?: string;
}

/**
 * Unified, sober find/filter bar shared across terminal panes, files, diffs, and changes.
 */
export function FindBar({
  theme,
  variant,
  query,
  onQueryChange,
  onClose,
  inputRef,
  placeholder = 'Find...',
  ariaLabel = 'Find',
  caseSensitive,
  onToggleCaseSensitive,
  useRegex,
  onToggleRegex,
  matchCount,
  activeIndex = 0,
  statusText,
  error,
  onPrev,
  onNext,
  className = '',
}: FindBarProps) {
  const showNav = Boolean(onPrev || onNext);
  const hasQuery = query.length > 0;
  const hasMatchInfo = matchCount !== undefined && hasQuery;
  const noMatches = hasMatchInfo && matchCount === 0 && !error;
  const displayCount =
    error
      ? 'Invalid'
      : statusText
        ? statusText
        : hasMatchInfo
          ? matchCount > 0
            ? `${activeIndex + 1}/${matchCount}`
            : '0/0'
          : null;

  const containerClass =
    variant === 'floating'
      ? `px-2 py-1.5 rounded-lg border shadow-xl flex items-center gap-1.5 ${theme.panelBg}`
      : `px-2.5 py-1.5 border-b flex items-center gap-1.5 shrink-0 ${theme.border} ${
          theme.isDark ? 'bg-black/15' : 'bg-zinc-50/80'
        }`;

  return (
    <div
      role="search"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className={`${containerClass} ${className}`}
    >
      <div
        className={`flex-1 min-w-0 flex items-center gap-1 rounded-md border px-2 py-0.5 ${theme.inputBg}`}
      >
        <Search className={`w-3 h-3 shrink-0 ${theme.mutedText}`} />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            } else if (e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              if (e.shiftKey) {
                onPrev?.();
              } else {
                onNext?.();
              }
            }
          }}
          placeholder={placeholder}
          aria-label={ariaLabel}
          className="flex-1 min-w-0 bg-transparent text-xs outline-none placeholder:opacity-60"
        />

        {hasQuery && (
          <button
            type="button"
            onClick={() => {
              onQueryChange('');
              inputRef?.current?.focus();
            }}
            aria-label="Clear search"
            className="p-0.5 rounded opacity-50 hover:opacity-100 cursor-pointer shrink-0"
          >
            <X className="w-2.5 h-2.5" />
          </button>
        )}
      </div>

      {onToggleCaseSensitive && (
        <button
          type="button"
          onClick={onToggleCaseSensitive}
          title="Match Case"
          aria-label="Match Case"
          aria-pressed={Boolean(caseSensitive)}
          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold transition-colors cursor-pointer shrink-0 ${
            caseSensitive
              ? `bg-blue-500/15 ${theme.accentText}`
              : `${theme.mutedText} ${theme.subtleBtn}`
          }`}
        >
          Aa
        </button>
      )}

      {onToggleRegex && (
        <button
          type="button"
          onClick={onToggleRegex}
          title="Use Regular Expression"
          aria-label="Use Regular Expression"
          aria-pressed={Boolean(useRegex)}
          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold transition-colors cursor-pointer shrink-0 ${
            useRegex
              ? `bg-blue-500/15 ${theme.accentText}`
              : `${theme.mutedText} ${theme.subtleBtn}`
          }`}
        >
          .*
        </button>
      )}

      {displayCount !== null && (
        <span
          title={error ?? undefined}
          className={`text-[10px] font-mono tabular-nums px-1 shrink-0 ${
            error || noMatches ? 'text-rose-400' : theme.mutedText
          }`}
        >
          {displayCount}
        </span>
      )}

      {showNav && (
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onPrev}
            disabled={!matchCount}
            title="Previous Match (Shift+Enter)"
            aria-label="Previous Match"
            className={`p-1 rounded transition-colors ${
              matchCount
                ? `cursor-pointer ${theme.subtleBtn}`
                : 'opacity-30 cursor-not-allowed'
            }`}
          >
            <ChevronUp className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onNext}
            disabled={!matchCount}
            title="Next Match (Enter)"
            aria-label="Next Match"
            className={`p-1 rounded transition-colors ${
              matchCount
                ? `cursor-pointer ${theme.subtleBtn}`
                : 'opacity-30 cursor-not-allowed'
            }`}
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={onClose}
        title="Close (Escape)"
        aria-label="Close find bar"
        className={`p-1 rounded transition-colors cursor-pointer shrink-0 ${theme.subtleBtn}`}
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
