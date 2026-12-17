import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  EyeOff,
  Sparkles,
  X,
} from 'lucide-react';
import type { CursorStyle, WorkspaceLayoutConfig } from '../../lib/tauri';
import { THEME_LIST, type ThemeDefinition } from '../../lib/themes';
import {
  MAX_WORKSPACE_TABS,
  useWorkspaceStore,
} from '../../stores/workspaceStore';
import { InteractiveGridPicker } from '../settings/InteractiveGridPicker';
import {
  NumberStepper,
  SegmentedControl,
  ToggleSwitch,
} from '../settings/SettingsControls';
import { WorkingDirectoryInput } from '../settings/WorkingDirectoryInput';
import { WorkspaceGridIcon } from '../ui/WorkspaceGridIcon';
import {
  DEFAULT_WORKSPACE_PRESETS,
  PROFILE_TEMPLATES,
  SETUP_ACCENT_COLORS,
  cloneLayoutWithOverrides,
  matchesWorkspacePreset,
  type ProfileTemplate,
} from './setupPresets';

interface SetupGuideModalProps {
  theme: ThemeDefinition;
}

const STEPS = [
  { id: 0, label: 'Appearance' },
  { id: 1, label: 'Default Grid' },
  { id: 2, label: 'First Profile' },
] as const;

const CURSOR_STYLE_OPTIONS: { value: CursorStyle; label: string }[] = [
  { value: 'block', label: 'Block' },
  { value: 'bar', label: 'Bar' },
  { value: 'underline', label: 'Underline' },
];

export function SetupGuideModal({ theme }: SetupGuideModalProps) {
  const themeId = useWorkspaceStore((s) => s.themeId);
  const setTheme = useWorkspaceStore((s) => s.setTheme);
  const generalSettings = useWorkspaceStore((s) => s.generalSettings);
  const updateGeneralSettings = useWorkspaceStore((s) => s.updateGeneralSettings);
  const defaultWorkspaceConfig = useWorkspaceStore(
    (s) => s.defaultWorkspaceConfig,
  );
  const updateDefaultWorkspaceConfig = useWorkspaceStore(
    (s) => s.updateDefaultWorkspaceConfig,
  );
  const saveProfile = useWorkspaceStore((s) => s.saveProfile);
  const launchProfileFromSetup = useWorkspaceStore(
    (s) => s.launchProfileFromSetup,
  );
  const applyDefaultLayoutToActiveWorkspace = useWorkspaceStore(
    (s) => s.applyDefaultLayoutToActiveWorkspace,
  );
  const setSetupGuideOpen = useWorkspaceStore((s) => s.setSetupGuideOpen);
  const dismissOnboarding = useWorkspaceStore((s) => s.dismissOnboarding);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [defaultLayoutModified, setDefaultLayoutModified] = useState(false);
  const defaultLayoutModifiedRef = useRef(false);
  const [showDefaultGridEditor, setShowDefaultGridEditor] = useState(false);

  const initialTemplate = PROFILE_TEMPLATES[0];
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    initialTemplate.id,
  );
  const [nameManuallyEdited, setNameManuallyEdited] = useState(false);
  const [draftName, setDraftName] = useState<string>(
    initialTemplate.defaultProfileName,
  );
  const [draftColor, setDraftColor] = useState<string>(initialTemplate.color);
  const [draftCwd, setDraftCwd] = useState<string>('');
  const [draftStartupCmd, setDraftStartupCmd] = useState<string>('');
  const [draftLayout, setDraftLayout] = useState<WorkspaceLayoutConfig>(() =>
    cloneLayoutWithOverrides(initialTemplate.layout, '', ''),
  );
  const [showProfileGridEditor, setShowProfileGridEditor] = useState(false);

  const activeTemplate = useMemo(
    () =>
      PROFILE_TEMPLATES.find((t) => t.id === selectedTemplateId) ??
      PROFILE_TEMPLATES[0],
    [selectedTemplateId],
  );

  useEffect(() => {
    defaultLayoutModifiedRef.current = defaultLayoutModified;
  }, [defaultLayoutModified]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        if (defaultLayoutModifiedRef.current) {
          applyDefaultLayoutToActiveWorkspace();
        }
        setSetupGuideOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [applyDefaultLayoutToActiveWorkspace, setSetupGuideOpen]);

  const handleCloseForNow = () => {
    if (defaultLayoutModified) {
      applyDefaultLayoutToActiveWorkspace();
    }
    setSetupGuideOpen(false);
  };

  const handleSelectDefaultPreset = (presetLayout: WorkspaceLayoutConfig) => {
    setDefaultLayoutModified(true);
    updateDefaultWorkspaceConfig({
      ...cloneLayoutWithOverrides(presetLayout, '', ''),
      leftOpen: defaultWorkspaceConfig.leftOpen,
      rightOpen: defaultWorkspaceConfig.rightOpen,
    });
  };

  const handleSelectProfileTemplate = (template: ProfileTemplate) => {
    setSelectedTemplateId(template.id);
    setDraftColor(template.color);
    if (!nameManuallyEdited) {
      setDraftName(template.defaultProfileName);
    }
    setDraftLayout(
      cloneLayoutWithOverrides(template.layout, draftCwd, draftStartupCmd),
    );
  };

  const handleDraftCwdChange = (nextCwd: string) => {
    const prevCwd = draftCwd;
    setDraftCwd(nextCwd);
    setDraftLayout((prev) => ({
      ...prev,
      terminals: prev.terminals.map((t) =>
        t.cwd === prevCwd || t.cwd === '' ? { ...t, cwd: nextCwd } : t,
      ),
    }));
  };

  const handleDraftStartupCmdChange = (nextCmd: string) => {
    setDraftStartupCmd(nextCmd);
    const trimmed = nextCmd.trim();
    setDraftLayout((prev) => ({
      ...prev,
      terminals: prev.terminals.map((t, index) =>
        index === 0 ? { ...t, startupCommand: trimmed || null } : t,
      ),
    }));
  };

  const handleSkipAndStart = () => {
    if (defaultLayoutModified) {
      applyDefaultLayoutToActiveWorkspace();
    }
    setSetupGuideOpen(false);
  };

  const handleSaveAndLaunchProfile = () => {
    const saved = saveProfile({
      name: draftName.trim() || activeTemplate.defaultProfileName,
      color: draftColor,
      ...draftLayout,
    });
    const launched = launchProfileFromSetup(saved);
    setSetupGuideOpen(false);
    if (launched) {
      showToast(`Launched "${saved.name}"`);
    } else {
      showToast(
        `Saved "${saved.name}" (maximum ${MAX_WORKSPACE_TABS} tabs reached)`,
      );
    }
  };

  const xtermPreview = theme.xtermTheme;

  return (
    <div
      onClick={handleCloseForNow}
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${
        theme.id === 'glass' ? 'bg-black/50' : 'bg-black/45 backdrop-blur-[2px]'
      }`}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Setup Guide"
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-2xl h-[min(600px,88vh)] rounded-2xl border shadow-2xl overflow-hidden flex flex-col ${theme.modalBg}`}
      >
        {/* Top Header + Stepper */}
        <div
          className={`h-12 px-4 border-b flex items-center justify-between gap-3 shrink-0 ${theme.border}`}
        >
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-6 h-6 rounded-lg bg-blue-500/15 border border-blue-500/30 flex items-center justify-center">
              <Sparkles className={`w-3.5 h-3.5 ${theme.accentText}`} />
            </div>
            <span className="text-xs font-semibold">Setup Guide</span>
          </div>

          <nav
            aria-label="Setup steps"
            className="flex items-center gap-1 overflow-x-auto no-scrollbar"
          >
            {STEPS.map((item, idx) => {
              const isCurrent = step === item.id;
              const isCompleted = step > item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setStep(item.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                    isCurrent
                      ? `bg-blue-500/15 ${theme.accentText}`
                      : isCompleted
                        ? `${theme.subtleBtn}`
                        : `${theme.mutedText} hover:opacity-90`
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full text-[10px] font-mono flex items-center justify-center border ${
                      isCurrent
                        ? 'border-blue-500 bg-blue-500 text-white'
                        : isCompleted
                          ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-400'
                          : `${theme.border}`
                    }`}
                  >
                    {isCompleted ? <Check className="w-2.5 h-2.5" /> : idx + 1}
                  </span>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={handleCloseForNow}
            title="Close for now"
            aria-label="Close setup guide"
            className={`p-1.5 rounded-md transition-colors cursor-pointer shrink-0 ${theme.subtleBtn}`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Step Content */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
          {step === 0 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-sm font-semibold">Look & Terminal Feel</h2>
                <p className={`text-xs mt-0.5 ${theme.mutedText}`}>
                  Pick a theme and adjust terminal typography. Changes preview
                  live.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {THEME_LIST.map((item) => {
                  const selected = item.id === themeId;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTheme(item.id)}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                        selected
                          ? 'border-blue-500 ring-1 ring-blue-500/35 bg-blue-500/10'
                          : `${theme.border} ${theme.subtleBtn}`
                      }`}
                    >
                      <div
                        className={`h-11 w-full rounded-lg bg-gradient-to-br ${item.swatch} border border-white/10 mb-2 flex items-end justify-end p-1.5`}
                      >
                        {selected && (
                          <span className="w-4.5 h-4.5 rounded-full bg-blue-500 text-white flex items-center justify-center shadow">
                            <Check className="w-2.5 h-2.5" />
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-semibold">{item.name}</div>
                      <div className={`text-[11px] ${theme.mutedText}`}>
                        {item.subtitle}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div
                className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${theme.border} ${theme.codeBg}`}
              >
                <div className="flex items-center gap-2.5">
                  <span className={`text-xs font-medium ${theme.mutedText}`}>
                    Font size
                  </span>
                  <NumberStepper
                    value={generalSettings.fontSize}
                    displayValue={`${generalSettings.fontSize}px`}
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
                </div>

                <div className="flex items-center gap-2.5">
                  <span className={`text-xs font-medium ${theme.mutedText}`}>
                    Cursor
                  </span>
                  <SegmentedControl
                    value={generalSettings.cursorStyle}
                    options={CURSOR_STYLE_OPTIONS}
                    theme={theme}
                    onChange={(cursorStyle) =>
                      updateGeneralSettings({ cursorStyle })
                    }
                  />
                </div>
              </div>

              {/* Live Terminal Preview */}
              <div
                className={`rounded-xl border overflow-hidden ${theme.border} ${
                  theme.id === 'glass' ? 'bg-[#080B14]/65' : theme.termBg
                }`}
                style={{
                  backgroundColor:
                    theme.id === 'glass' ? undefined : xtermPreview.background,
                  color: xtermPreview.foreground,
                }}
              >
                <div
                  className={`px-3 py-1.5 border-b text-[10px] font-mono flex items-center justify-between ${theme.border} ${theme.mutedText}`}
                >
                  <span>Preview — Shell 1</span>
                  <span>
                    {generalSettings.fontSize}px · {generalSettings.cursorStyle}
                  </span>
                </div>
                <div
                  className="px-3.5 py-3 font-mono leading-relaxed"
                  style={{ fontSize: `${generalSettings.fontSize}px` }}
                >
                  <div>
                    <span style={{ color: xtermPreview.green }}>~/projects/app</span>{' '}
                    <span style={{ color: xtermPreview.blue }}>main</span>{' '}
                    <span style={{ color: xtermPreview.cyan }}>❯</span>{' '}
                    <span>git status --short</span>
                  </div>
                  <div className="mt-0.5 flex items-center">
                    <span style={{ color: xtermPreview.green }}>~/projects/app</span>{' '}
                    <span className="ml-1.5" style={{ color: xtermPreview.cyan }}>
                      ❯
                    </span>
                    <span className="ml-1.5 inline-flex items-end h-[1.15em]">
                      {generalSettings.cursorStyle === 'block' && (
                        <span
                          className="inline-block w-[0.55em] h-[1.05em]"
                          style={{ backgroundColor: xtermPreview.cursor }}
                        />
                      )}
                      {generalSettings.cursorStyle === 'bar' && (
                        <span
                          className="inline-block w-[2px] h-[1.05em]"
                          style={{ backgroundColor: xtermPreview.cursor }}
                        />
                      )}
                      {generalSettings.cursorStyle === 'underline' && (
                        <span
                          className="inline-block w-[0.6em] h-[2px]"
                          style={{ backgroundColor: xtermPreview.cursor }}
                        />
                      )}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-sm font-semibold">Default Workspace</h2>
                <p className={`text-xs mt-0.5 ${theme.mutedText}`}>
                  Choose the terminal grid opened at startup and with the{' '}
                  <span className="font-mono">+</span> button.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {DEFAULT_WORKSPACE_PRESETS.map((preset) => {
                  const selected = matchesWorkspacePreset(
                    defaultWorkspaceConfig,
                    preset.layout,
                  );
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectDefaultPreset(preset.layout)}
                      className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-all cursor-pointer ${
                        selected
                          ? 'border-blue-500 ring-1 ring-blue-500/35 bg-blue-500/10'
                          : `${theme.border} ${theme.subtleBtn}`
                      }`}
                    >
                      <WorkspaceGridIcon
                        cols={preset.layout.cols}
                        rows={preset.layout.rows}
                        cells={preset.layout.terminals}
                        accentColor={selected ? '#3B82F6' : undefined}
                        active={selected}
                        className="w-8 h-8 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold truncate">
                            {preset.name}
                          </span>
                          <span
                            className={`text-[10px] font-mono shrink-0 ${theme.mutedText}`}
                          >
                            {preset.layout.cols}×{preset.layout.rows}
                          </span>
                        </div>
                        <div className={`text-[11px] truncate ${theme.mutedText}`}>
                          {preset.subtitle}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div
                  className={`px-3 py-2.5 rounded-xl border flex items-center justify-between gap-2 ${theme.border}`}
                >
                  <span className="text-xs">Open Explorer (Left)</span>
                  <ToggleSwitch
                    checked={defaultWorkspaceConfig.leftOpen}
                    label="Open Explorer sidebar by default"
                    theme={theme}
                    onChange={(leftOpen) => {
                      setDefaultLayoutModified(true);
                      updateDefaultWorkspaceConfig({
                        ...defaultWorkspaceConfig,
                        leftOpen,
                      });
                    }}
                  />
                </div>
                <div
                  className={`px-3 py-2.5 rounded-xl border flex items-center justify-between gap-2 ${theme.border}`}
                >
                  <span className="text-xs">Open Inspector (Right)</span>
                  <ToggleSwitch
                    checked={defaultWorkspaceConfig.rightOpen}
                    label="Open Inspector sidebar by default"
                    theme={theme}
                    onChange={(rightOpen) => {
                      setDefaultLayoutModified(true);
                      updateDefaultWorkspaceConfig({
                        ...defaultWorkspaceConfig,
                        rightOpen,
                      });
                    }}
                  />
                </div>
              </div>

              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setShowDefaultGridEditor((v) => !v)}
                  className={`text-xs font-medium flex items-center gap-1.5 px-2 py-1 rounded-md transition-colors cursor-pointer ${theme.subtleBtn}`}
                >
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      showDefaultGridEditor ? 'rotate-180' : ''
                    }`}
                  />
                  <span>Customize grid manually</span>
                </button>

                {showDefaultGridEditor && (
                  <div className="mt-3">
                    <InteractiveGridPicker
                      value={defaultWorkspaceConfig}
                      onChange={(next) => {
                        setDefaultLayoutModified(true);
                        updateDefaultWorkspaceConfig(next);
                      }}
                      theme={theme}
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-sm font-semibold">
                  First Profile (Optional)
                </h2>
                <p className={`text-xs mt-0.5 ${theme.mutedText}`}>
                  Save a reusable workspace profile for your main project, or
                  skip and start right away.
                </p>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                {PROFILE_TEMPLATES.map((tpl) => {
                  const selected = tpl.id === selectedTemplateId;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => handleSelectProfileTemplate(tpl)}
                      className={`p-2.5 rounded-xl border text-left flex flex-col gap-2 transition-all cursor-pointer ${
                        selected
                          ? 'border-blue-500 ring-1 ring-blue-500/35 bg-blue-500/10'
                          : `${theme.border} ${theme.subtleBtn}`
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <WorkspaceGridIcon
                          cols={tpl.layout.cols}
                          rows={tpl.layout.rows}
                          cells={tpl.layout.terminals}
                          accentColor={tpl.color}
                          active={selected}
                          className="w-7 h-7 shrink-0"
                        />
                        <span
                          className={`text-[10px] font-mono ${theme.mutedText}`}
                        >
                          {tpl.layout.cols}×{tpl.layout.rows}
                        </span>
                      </div>
                      <div>
                        <div className="text-xs font-semibold truncate">
                          {tpl.name}
                        </div>
                        <div className={`text-[10px] truncate ${theme.mutedText}`}>
                          {tpl.subtitle}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-end gap-3">
                <div className="flex-1 min-w-[180px]">
                  <label className={`block text-[11px] mb-1 ${theme.mutedText}`}>
                    Name
                  </label>
                  <input
                    type="text"
                    value={draftName}
                    onChange={(e) => {
                      setNameManuallyEdited(true);
                      setDraftName(e.target.value);
                    }}
                    placeholder={activeTemplate.defaultProfileName}
                    className={`w-full h-8 text-xs px-2.5 rounded-md border outline-none ${theme.inputBg}`}
                  />
                </div>

                <div>
                  <label className={`block text-[11px] mb-1 ${theme.mutedText}`}>
                    Accent
                  </label>
                  <div className="flex items-center gap-1.5 h-8">
                    {SETUP_ACCENT_COLORS.map((col) => (
                      <button
                        key={col}
                        type="button"
                        onClick={() => setDraftColor(col)}
                        style={{ backgroundColor: col }}
                        aria-label={`Select accent color ${col}`}
                        className={`w-4.5 h-4.5 rounded-full transition-transform cursor-pointer ${
                          draftColor === col
                            ? theme.isDark
                              ? 'ring-2 ring-white/90 scale-110'
                              : 'ring-2 ring-zinc-900/75 scale-110'
                            : 'opacity-65 hover:opacity-100'
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={`block text-[11px] mb-1 ${theme.mutedText}`}>
                    Project directory
                  </label>
                  <WorkingDirectoryInput
                    value={draftCwd}
                    onChange={handleDraftCwdChange}
                    theme={theme}
                    placeholder="~ (home directory)"
                  />
                </div>

                <div>
                  <label className={`block text-[11px] mb-1 ${theme.mutedText}`}>
                    Startup command (optional)
                  </label>
                  <input
                    type="text"
                    value={draftStartupCmd}
                    onChange={(e) => handleDraftStartupCmdChange(e.target.value)}
                    placeholder="e.g. npm run dev"
                    className={`w-full h-8 text-xs px-2.5 rounded-md border outline-none font-mono ${theme.inputBg}`}
                  />
                </div>
              </div>

              <div className="pt-0.5">
                <button
                  type="button"
                  onClick={() => setShowProfileGridEditor((v) => !v)}
                  className={`text-xs font-medium flex items-center gap-1.5 px-2 py-1 rounded-md transition-colors cursor-pointer ${theme.subtleBtn}`}
                >
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      showProfileGridEditor ? 'rotate-180' : ''
                    }`}
                  />
                  <span>Customize profile grid & panes</span>
                </button>

                {showProfileGridEditor && (
                  <div className="mt-3">
                    <InteractiveGridPicker
                      value={draftLayout}
                      onChange={setDraftLayout}
                      theme={theme}
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Fixed Footer */}
        <div
          className={`h-13 px-5 border-t flex items-center justify-between gap-3 shrink-0 ${theme.border}`}
        >
          <button
            type="button"
            onClick={dismissOnboarding}
            className={`px-2.5 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${theme.subtleBtn}`}
          >
            <EyeOff className="w-3.5 h-3.5 opacity-80" />
            <span>Don&apos;t show again</span>
          </button>

          <div className="flex items-center gap-2">
            {step > 0 && (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 2 ? 1 : 0))}
                className={`px-3 py-1.5 rounded-md text-xs font-medium border flex items-center gap-1.5 transition-colors cursor-pointer ${theme.border} ${theme.subtleBtn}`}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            )}

            {step < 2 ? (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 0 ? 1 : 2))}
                className="px-4 py-1.5 rounded-md text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <span>Next</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleSkipAndStart}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer ${theme.border} ${theme.subtleBtn}`}
                >
                  Skip &amp; Start
                </button>
                <button
                  type="button"
                  onClick={handleSaveAndLaunchProfile}
                  className="px-4 py-1.5 rounded-md text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Save &amp; Launch Profile</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
