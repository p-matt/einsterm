interface EinsLoaderProps {
  size?: 'xs' | 'sm' | 'md';
  label?: string;
  layout?: 'inline' | 'stacked';
  className?: string;
  labelClassName?: string;
}

const GRID_SIZE_CLASSES: Record<NonNullable<EinsLoaderProps['size']>, string> = {
  xs: 'w-2.5 h-2.5 gap-[1.5px]',
  sm: 'w-3.5 h-3.5 gap-[2px]',
  md: 'w-5 h-5 gap-[2.5px]',
};

const CELL_RADIUS_CLASSES: Record<NonNullable<EinsLoaderProps['size']>, string> = {
  xs: 'rounded-[1px]',
  sm: 'rounded-[1.5px]',
  md: 'rounded-[2px]',
};

// Clockwise cell orbit: Top-Left -> Top-Right -> Bottom-Right -> Bottom-Left.
const CELL_DELAYS_MS = [0, 150, 450, 300] as const;

export function EinsLoader({
  size = 'sm',
  label,
  layout,
  className = '',
  labelClassName = '',
}: EinsLoaderProps) {
  const resolvedLayout = layout ?? (size === 'md' ? 'stacked' : 'inline');
  const containerLayout =
    resolvedLayout === 'stacked'
      ? 'flex-col justify-center gap-2.5 text-center'
      : 'flex-row gap-2';

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label ?? 'Loading'}
      className={`flex items-center ${containerLayout} ${className}`}
    >
      <div
        aria-hidden="true"
        className={`grid grid-cols-2 grid-rows-2 shrink-0 ${GRID_SIZE_CLASSES[size]}`}
      >
        {CELL_DELAYS_MS.map((delayMs, index) => (
          <span
            key={index}
            style={{ animationDelay: `${delayMs}ms` }}
            className={`et-loader-cell block w-full h-full ${CELL_RADIUS_CLASSES[size]}`}
          />
        ))}
      </div>
      {label && (
        <span className={`text-xs truncate max-w-full ${labelClassName}`}>
          {label}
        </span>
      )}
    </div>
  );
}
