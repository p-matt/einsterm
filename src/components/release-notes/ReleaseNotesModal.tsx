import { useEffect } from 'react';
import { X } from 'lucide-react';
import {
  APP_VERSION,
  RELEASE_NOTES,
  type ReleaseChangeKind,
} from '../../lib/releaseNotes';
import type { ThemeDefinition } from '../../lib/themes';
import { useWorkspaceStore } from '../../stores/workspaceStore';

interface ReleaseNotesModalProps {
  theme: ThemeDefinition;
}

function getKindBadge(kind: ReleaseChangeKind, isDark: boolean) {
  switch (kind) {
    case 'new':
      return {
        label: 'New',
        className: isDark
          ? 'bg-blue-500/15 text-blue-400 border-blue-500/30'
          : 'bg-blue-500/12 text-blue-600 border-blue-500/25',
      };
    case 'improved':
      return {
        label: 'Improved',
        className: isDark
          ? 'bg-sky-500/15 text-sky-400 border-sky-500/30'
          : 'bg-sky-500/12 text-sky-600 border-sky-500/25',
      };
    case 'fixed':
      return {
        label: 'Fixed',
        className: isDark
          ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
          : 'bg-emerald-500/12 text-emerald-600 border-emerald-500/25',
      };
  }
}

export function ReleaseNotesModal({ theme }: ReleaseNotesModalProps) {
  const setReleaseNotesOpen = useWorkspaceStore((s) => s.setReleaseNotesOpen);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setReleaseNotesOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setReleaseNotesOpen]);

  return (
    <div
      onClick={() => setReleaseNotesOpen(false)}
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${
        theme.id === 'glass' ? 'bg-black/55' : 'bg-black/60 backdrop-blur-xs'
      }`}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Release Notes"
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-2xl h-[min(560px,84vh)] rounded-2xl border shadow-2xl overflow-hidden flex flex-col ${theme.modalBg}`}
      >
        {/* Top Bar */}
        <div
          className={`h-12 px-5 border-b flex items-center justify-between gap-3 shrink-0 ${theme.border}`}
        >
          <div className="flex items-center gap-2.5">
            <h2 className="text-sm font-semibold">Release Notes</h2>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-mono font-medium bg-blue-500/15 ${theme.accentText}`}
            >
              v{APP_VERSION}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setReleaseNotesOpen(false)}
            aria-label="Close release notes"
            className={`p-1.5 rounded-md transition-colors cursor-pointer shrink-0 ${theme.subtleBtn}`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Changelog Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-6">
          {RELEASE_NOTES.map((entry) => (
            <section key={entry.version} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold font-mono">
                    v{entry.version}
                  </span>
                  {entry.isLatest && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-medium bg-blue-500/15 ${theme.accentText}`}
                    >
                      Latest
                    </span>
                  )}
                  <span className="text-xs font-medium">{entry.title}</span>
                </div>
                <span className={`text-[11px] font-mono ${theme.mutedText}`}>
                  {entry.date}
                </span>
              </div>

              <p className={`text-xs leading-relaxed ${theme.mutedText}`}>
                {entry.summary}
              </p>

              <ul className="space-y-2 pt-0.5">
                {entry.changes.map((change, idx) => {
                  const badge = getKindBadge(change.kind, theme.isDark);
                  return (
                    <li
                      key={`${entry.version}-${idx}`}
                      className="flex items-start gap-2.5 text-xs leading-relaxed"
                    >
                      <span
                        className={`mt-0.5 w-16 shrink-0 text-center px-1.5 py-0.5 rounded border text-[10px] font-medium ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                      <span className="flex-1 min-w-0">{change.text}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>

        {/* Footer */}
        <div
          className={`h-12 px-5 border-t flex items-center justify-between gap-3 shrink-0 ${theme.border}`}
        >
          <span className={`text-[11px] ${theme.mutedText}`}>
            EinsTerm v{APP_VERSION}
          </span>
          <button
            type="button"
            onClick={() => setReleaseNotesOpen(false)}
            className="px-4 py-1.5 rounded-md text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
