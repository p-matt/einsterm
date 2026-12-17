import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import {
  clearHistory,
  type CursorStyle,
  type HistoryArrowMode,
  type HistoryEnterAction,
  type HistoryScope,
  type SuggestionAcceptKey,
} from '../../lib/tauri';
import type { ThemeDefinition } from '../../lib/themes';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import {
  NumberStepper,
  SegmentedControl,
  ToggleSwitch,
} from './SettingsControls';

interface GeneralSettingsTabProps {
  theme: ThemeDefinition;
}

const SCROLLBACK_OPTIONS: { value: number; label: string }[] = [
  { value: 1000, label: '1k' },
  { value: 5000, label: '5k' },
  { value: 10_000, label: '10k' },
  { value: 25_000, label: '25k' },
  { value: 50_000, label: '50k' },
];

const CURSOR_STYLE_OPTIONS: { value: CursorStyle; label: string }[] = [
  { value: 'block', label: 'Block' },
  { value: 'bar', label: 'Bar' },
  { value: 'underline', label: 'Underline' },
];

const SUGGESTION_ACCEPT_OPTIONS: { value: SuggestionAcceptKey; label: string }[] = [
  { value: 'tab', label: 'Tab' },
  { value: 'right', label: '→' },
  { value: 'both', label: 'Both' },
];

const HISTORY_ARROW_MODE_OPTIONS: { value: HistoryArrowMode; label: string }[] = [
  { value: 'popup', label: 'Popup' },
  { value: 'prefix', label: 'Prefix' },
  { value: 'native', label: 'Native' },
];

const HISTORY_SCOPE_OPTIONS: { value: HistoryScope; label: string }[] = [
  { value: 'global', label: 'Global' },
  { value: 'folder', label: 'Folder' },
  { value: 'profile', label: 'Profile' },
];

const ENTER_ACTION_OPTIONS: { value: HistoryEnterAction; label: string }[] = [
  { value: 'insert', label: 'Insert' },
  { value: 'run', label: 'Run' },
];

const MAX_HISTORY_OPTIONS: { value: number; label: string }[] = [
  { value: 1000, label: '1k' },
  { value: 5000, label: '5k' },
  { value: 10_000, label: '10k' },
  { value: 25_000, label: '25k' },
];

interface SettingRowProps {
  label: string;
  description: string;
  theme: ThemeDefinition;
  children: React.ReactNode;
}

function SettingRow({ label, description, theme, children }: SettingRowProps) {
  return (
    <div className="py-2 flex items-center justify-between gap-6">
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium">{label}</div>
        <div className={`text-[11px] leading-snug mt-0.5 ${theme.mutedText}`}>
          {description}
        </div>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function GeneralSettingsTab({ theme }: GeneralSettingsTabProps) {
  const generalSettings = useWorkspaceStore((s) => s.generalSettings);
  const updateGeneralSettings = useWorkspaceStore((s) => s.updateGeneralSettings);
  const bumpHistoryRevision = useWorkspaceStore((s) => s.bumpHistoryRevision);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  const handleClearHistory = async (keepPinned: boolean) => {
    setClearing(true);
    try {
      const removed = await clearHistory(keepPinned);
      bumpHistoryRevision();
      setConfirmClearOpen(false);
      showToast(
        removed === 0
          ? 'No history entries to clear'
          : `Cleared ${removed} history ${removed === 1 ? 'entry' : 'entries'}`,
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`Failed to clear history: ${msg}`);
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="space-y-1">
        <h3
          className={`text-[10px] font-semibold uppercase tracking-wider pb-1 ${theme.mutedText}`}
        >
          Session
        </h3>
        <div className="space-y-0.5">
          <SettingRow
            label="Reopen Active Profiles on Launch"
            description="Automatically restore open profile tabs from your previous session when launching EinsTerm."
            theme={theme}
          >
            <ToggleSwitch
              checked={generalSettings.restoreOpenProfiles}
              label="Reopen Active Profiles on Launch"
              theme={theme}
              onChange={(restoreOpenProfiles) =>
                updateGeneralSettings({ restoreOpenProfiles })
              }
            />
          </SettingRow>
        </div>
      </section>

      <section className="space-y-1">
        <h3
          className={`text-[10px] font-semibold uppercase tracking-wider pb-1 ${theme.mutedText}`}
        >
          Terminal
        </h3>
        <div className="space-y-0.5">
          <SettingRow
            label="Scrollback Lines"
            description="Maximum buffer lines retained per shell viewport."
            theme={theme}
          >
            <SegmentedControl
              value={generalSettings.scrollbackLines}
              options={SCROLLBACK_OPTIONS}
              theme={theme}
              onChange={(scrollbackLines) =>
                updateGeneralSettings({ scrollbackLines })
              }
            />
          </SettingRow>

          <SettingRow
            label="Font Size"
            description="Monospace size across all terminal panes (11–20 px)."
            theme={theme}
          >
            <NumberStepper
              value={generalSettings.fontSize}
              displayValue={`${generalSettings.fontSize} px`}
              min={11}
              max={20}
              decrementLabel="Decrease font size"
              incrementLabel="Increase font size"
              theme={theme}
              onDecrement={() =>
                updateGeneralSettings({
                  fontSize: Math.max(11, generalSettings.fontSize - 1),
                })
              }
              onIncrement={() =>
                updateGeneralSettings({
                  fontSize: Math.min(20, generalSettings.fontSize + 1),
                })
              }
            />
          </SettingRow>

          <SettingRow
            label="Cursor Style"
            description="Shape rendered inside active terminal viewports."
            theme={theme}
          >
            <SegmentedControl
              value={generalSettings.cursorStyle}
              options={CURSOR_STYLE_OPTIONS}
              theme={theme}
              onChange={(cursorStyle) => updateGeneralSettings({ cursorStyle })}
            />
          </SettingRow>

          <SettingRow
            label="Cursor Blink"
            description="Animate the cursor when a terminal pane is focused."
            theme={theme}
          >
            <ToggleSwitch
              checked={generalSettings.cursorBlink}
              label="Cursor Blink"
              theme={theme}
              onChange={(cursorBlink) => updateGeneralSettings({ cursorBlink })}
            />
          </SettingRow>

          <SettingRow
            label="Inline Suggestions"
            description="Show ghost-text history suggestions while typing on the prompt."
            theme={theme}
          >
            <ToggleSwitch
              checked={generalSettings.inlineSuggestions}
              label="Inline Suggestions"
              theme={theme}
              onChange={(inlineSuggestions) =>
                updateGeneralSettings({ inlineSuggestions })
              }
            />
          </SettingRow>

          <div
            className={
              generalSettings.inlineSuggestions
                ? ''
                : 'opacity-45 pointer-events-none'
            }
          >
            <SettingRow
              label="Accept Suggestion Key"
              description="Key to accept ghost suggestions (Tab falls back to shell completion)."
              theme={theme}
            >
              <SegmentedControl
                value={generalSettings.suggestionAcceptKey}
                options={SUGGESTION_ACCEPT_OPTIONS}
                theme={theme}
                onChange={(suggestionAcceptKey) =>
                  updateGeneralSettings({ suggestionAcceptKey })
                }
              />
            </SettingRow>
          </div>

          <SettingRow
            label="Up / Down Arrow Behavior"
            description="Popup opens recent commands; Prefix filters PowerShell inline; Native defers to shell."
            theme={theme}
          >
            <SegmentedControl
              value={generalSettings.historyArrowMode}
              options={HISTORY_ARROW_MODE_OPTIONS}
              theme={theme}
              onChange={(historyArrowMode) =>
                updateGeneralSettings({ historyArrowMode })
              }
            />
          </SettingRow>
        </div>
      </section>

      <section className="space-y-1">
        <h3
          className={`text-[10px] font-semibold uppercase tracking-wider pb-1 ${theme.mutedText}`}
        >
          Command History
        </h3>
        <div className="space-y-0.5">
          <SettingRow
            label="Default Scope"
            description="Initial filter for Ctrl+R and the Up-arrow history popup."
            theme={theme}
          >
            <SegmentedControl
              value={generalSettings.historyDefaultScope}
              options={HISTORY_SCOPE_OPTIONS}
              theme={theme}
              onChange={(historyDefaultScope) =>
                updateGeneralSettings({ historyDefaultScope })
              }
            />
          </SettingRow>

          <SettingRow
            label="Action on Enter"
            description="Insert pastes into the prompt; Run executes immediately (Shift+Enter inverts)."
            theme={theme}
          >
            <SegmentedControl
              value={generalSettings.historyEnterAction}
              options={ENTER_ACTION_OPTIONS}
              theme={theme}
              onChange={(historyEnterAction) =>
                updateGeneralSettings({ historyEnterAction })
              }
            />
          </SettingRow>

          <SettingRow
            label="Max Stored Commands"
            description="Maximum non-pinned commands kept locally. Pinned items are never pruned."
            theme={theme}
          >
            <SegmentedControl
              value={generalSettings.historyMaxEntries}
              options={MAX_HISTORY_OPTIONS}
              theme={theme}
              onChange={(historyMaxEntries) =>
                updateGeneralSettings({ historyMaxEntries })
              }
            />
          </SettingRow>

          <SettingRow
            label="Include Native Shell History"
            description="Merge read-only PowerShell, zsh, bash, and fish history into Global search."
            theme={theme}
          >
            <ToggleSwitch
              checked={generalSettings.includeNativeShellHistory}
              label="Include Native Shell History"
              theme={theme}
              onChange={(includeNativeShellHistory) =>
                updateGeneralSettings({ includeNativeShellHistory })
              }
            />
          </SettingRow>

          <SettingRow
            label="Ignore Space-Prefixed Commands"
            description="Skip recording commands that start with a leading space."
            theme={theme}
          >
            <ToggleSwitch
              checked={generalSettings.ignoreSpacePrefixed}
              label="Ignore Space-Prefixed Commands"
              theme={theme}
              onChange={(ignoreSpacePrefixed) =>
                updateGeneralSettings({ ignoreSpacePrefixed })
              }
            />
          </SettingRow>

          <SettingRow
            label="Clear EinsTerm History"
            description="Remove stored entries from EinsTerm without touching OS shell history."
            theme={theme}
          >
            {!confirmClearOpen ? (
              <button
                type="button"
                onClick={() => setConfirmClearOpen(true)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${theme.border} ${theme.subtleBtn}`}
              >
                <Trash2 className="w-3 h-3" />
                Clear History…
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => void handleClearHistory(true)}
                  className={`px-2 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${theme.border} ${theme.subtleBtn}`}
                >
                  Clear Unpinned
                </button>
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => void handleClearHistory(false)}
                  className="px-2 py-1 rounded-md text-[11px] font-medium bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 transition-colors cursor-pointer"
                >
                  Clear All
                </button>
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => setConfirmClearOpen(false)}
                  className={`px-2 py-1 rounded-md text-[11px] transition-colors cursor-pointer ${theme.mutedText} ${theme.subtleBtn}`}
                >
                  Cancel
                </button>
              </div>
            )}
          </SettingRow>
        </div>
      </section>
    </div>
  );
}
