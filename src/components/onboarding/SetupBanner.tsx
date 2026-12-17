import { EyeOff, Sparkles } from 'lucide-react';
import type { ThemeDefinition } from '../../lib/themes';
import { useWorkspaceStore } from '../../stores/workspaceStore';

interface SetupBannerProps {
  theme: ThemeDefinition;
}

/**
 * Compact, non-blocking banner shown when no workspace profiles exist and onboarding
 * has not been permanently hidden.
 */
export function SetupBanner({ theme }: SetupBannerProps) {
  const setSetupGuideOpen = useWorkspaceStore((s) => s.setSetupGuideOpen);
  const dismissOnboarding = useWorkspaceStore((s) => s.dismissOnboarding);

  return (
    <div
      role="region"
      aria-label="Workspace setup suggestion"
      className={`px-3.5 py-1.5 border-b flex items-center justify-between gap-3 shrink-0 z-10 ${
        theme.border
      } ${theme.isDark ? 'bg-blue-500/[0.08]' : 'bg-blue-500/[0.06]'} ${
        theme.id === 'glass' ? 'backdrop-blur-md' : ''
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <Sparkles className={`w-3.5 h-3.5 shrink-0 ${theme.accentText}`} />
        <span className="text-xs font-medium shrink-0">
          No workspace profiles yet
        </span>
        <span className={`hidden sm:inline text-xs truncate ${theme.mutedText}`}>
          Configure your theme, default grid, and first profile in seconds.
        </span>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setSetupGuideOpen(true)}
          className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
        >
          Open Setup Guide
        </button>
        <button
          type="button"
          onClick={dismissOnboarding}
          title="Hide permanently — reopen anytime from the EinsTerm menu"
          aria-label="Hide setup guide permanently"
          className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${theme.subtleBtn}`}
        >
          <EyeOff className="w-3 h-3" />
          <span>Hide</span>
        </button>
      </div>
    </div>
  );
}
