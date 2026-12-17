import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Copy, Minus, Square, X } from 'lucide-react';
import type { ThemeDefinition } from '../../lib/themes';

interface WindowControlsProps {
  theme: ThemeDefinition;
}

const isMacOS =
  typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgent);

export function WindowControls({ theme }: WindowControlsProps) {
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    if (isMacOS) return;
    const appWindow = getCurrentWindow();
    let active = true;

    void appWindow
      .isMaximized()
      .then((maximized) => {
        if (active) setIsMaximized(maximized);
      })
      .catch(() => {});

    let unlisten: (() => void) | undefined;
    void appWindow
      .onResized(async () => {
        try {
          const maximized = await appWindow.isMaximized();
          if (active) setIsMaximized(maximized);
        } catch {
          // Ignore window query errors during teardown.
        }
      })
      .then((fn) => {
        if (active) {
          unlisten = fn;
        } else {
          fn();
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  if (isMacOS) {
    return null;
  }

  const appWindow = getCurrentWindow();

  return (
    <div className="flex items-center h-full shrink-0">
      <button
        type="button"
        onClick={() => void appWindow.minimize()}
        title="Minimize"
        aria-label="Minimize window"
        className={`w-9 h-7 rounded-md flex items-center justify-center transition-colors ${theme.subtleBtn}`}
      >
        <Minus className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => void appWindow.toggleMaximize()}
        title={isMaximized ? 'Restore' : 'Maximize'}
        aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
        className={`w-9 h-7 rounded-md flex items-center justify-center transition-colors ${theme.subtleBtn}`}
      >
        {isMaximized ? (
          <Copy className="w-3 h-3" />
        ) : (
          <Square className="w-3 h-3" />
        )}
      </button>
      <button
        type="button"
        onClick={() => void appWindow.close()}
        title="Close"
        aria-label="Close window"
        className={`w-9 h-7 rounded-md flex items-center justify-center transition-colors ${
          theme.isDark
            ? 'text-zinc-400 hover:bg-rose-500/90 hover:text-white'
            : 'text-zinc-500 hover:bg-rose-500 hover:text-white'
        }`}
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
