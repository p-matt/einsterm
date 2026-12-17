import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import type {
  WorkspaceLayoutConfig,
  WorkspaceProfile,
} from '../../lib/tauri';
import { THEME_LIST, type ThemeDefinition } from '../../lib/themes';
import {
  MAX_WORKSPACE_TABS,
  type SettingsTab,
  useWorkspaceStore,
} from '../../stores/workspaceStore';
import { GeneralSettingsTab } from './GeneralSettingsTab';
import { InteractiveGridPicker } from './InteractiveGridPicker';
import { ProfileBuilderTab } from './ProfileBuilderTab';

interface SettingsModalProps {
  theme: ThemeDefinition;
}

const ACCENT_COLORS = [
  '#3B82F6',
  '#06B6D4',
  '#10B981',
  '#F59E0B',
  '#F43F5E',
] as const;

const DEFAULT_ACCENT_COLOR = ACCENT_COLORS[0];

function makeEmptyLayout(): WorkspaceLayoutConfig {
  return {
    cols: 1,
    rows: 1,
    leftOpen: false,
    rightOpen: false,
    terminals: [],
  };
}

function layoutFromProfile(profile: WorkspaceProfile): WorkspaceLayoutConfig {
  return {
    cols: profile.cols,
    rows: profile.rows,
    leftOpen: profile.leftOpen,
    rightOpen: profile.rightOpen,
    terminals: profile.terminals.map((t) => ({ ...t })),
  };
}

function areLayoutsEqual(
  a: WorkspaceLayoutConfig,
  b: WorkspaceLayoutConfig,
): boolean {
  if (
    a.cols !== b.cols ||
    a.rows !== b.rows ||
    a.leftOpen !== b.leftOpen ||
    a.rightOpen !== b.rightOpen ||
    a.terminals.length !== b.terminals.length
  ) {
    return false;
  }
  return a.terminals.every((t, idx) => {
    const other = b.terminals[idx];
    return (
      t.id === other.id &&
      t.col === other.col &&
      t.row === other.row &&
      t.colSpan === other.colSpan &&
      t.rowSpan === other.rowSpan &&
      t.label === other.label &&
      t.cwd === other.cwd &&
      (t.startupCommand ?? null) === (other.startupCommand ?? null)
    );
  });
}

export function SettingsModal({ theme }: SettingsModalProps) {
  const themeId = useWorkspaceStore((s) => s.themeId);
  const setTheme = useWorkspaceStore((s) => s.setTheme);
  const settingsTab = useWorkspaceStore((s) => s.settingsTab);
  const setSettingsTab = useWorkspaceStore((s) => s.setSettingsTab);
  const setSettingsOpen = useWorkspaceStore((s) => s.setSettingsOpen);
  const defaultWorkspaceConfig = useWorkspaceStore(
    (s) => s.defaultWorkspaceConfig,
  );
  const updateDefaultWorkspaceConfig = useWorkspaceStore(
    (s) => s.updateDefaultWorkspaceConfig,
  );
  const profiles = useWorkspaceStore((s) => s.profiles);
  const saveProfile = useWorkspaceStore((s) => s.saveProfile);
  const deleteProfile = useWorkspaceStore((s) => s.deleteProfile);
  const openProfileInTab = useWorkspaceStore((s) => s.openProfileInTab);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const initialProfile = profiles[0];
  const [editingProfileId, setEditingProfileId] = useState<string | undefined>(
    initialProfile?.id,
  );
  const [draftName, setDraftName] = useState(initialProfile?.name ?? '');
  const [draftColor, setDraftColor] = useState(
    initialProfile?.color ?? DEFAULT_ACCENT_COLOR,
  );
  const [draftLayout, setDraftLayout] = useState<WorkspaceLayoutConfig>(() =>
    initialProfile ? layoutFromProfile(initialProfile) : makeEmptyLayout(),
  );

  const hasUserInteractedRef = useRef(false);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setSettingsOpen]);

  useEffect(() => {
    if (!hasUserInteractedRef.current && !editingProfileId && profiles.length > 0) {
      const first = profiles[0];
      setEditingProfileId(first.id);
      setDraftName(first.name);
      setDraftColor(first.color);
      setDraftLayout(layoutFromProfile(first));
    }
  }, [profiles, editingProfileId]);

  const resetDraftToNew = () => {
    hasUserInteractedRef.current = true;
    setEditingProfileId(undefined);
    setDraftName('');
    setDraftColor(DEFAULT_ACCENT_COLOR);
    setDraftLayout(makeEmptyLayout());
    requestAnimationFrame(() => {
      nameInputRef.current?.focus();
    });
  };

  const loadProfileIntoDraft = (profile: WorkspaceProfile) => {
    hasUserInteractedRef.current = true;
    setEditingProfileId(profile.id);
    setDraftName(profile.name);
    setDraftColor(profile.color);
    setDraftLayout(layoutFromProfile(profile));
  };

  const handleDeleteProfile = (profile: WorkspaceProfile) => {
    hasUserInteractedRef.current = true;
    const remaining = profiles.filter((p) => p.id !== profile.id);
    deleteProfile(profile.id);
    if (editingProfileId === profile.id) {
      if (remaining.length > 0) {
        loadProfileIntoDraft(remaining[0]);
      } else {
        setEditingProfileId(undefined);
        setDraftName('');
        setDraftColor(DEFAULT_ACCENT_COLOR);
        setDraftLayout(makeEmptyLayout());
      }
    }
    showToast(`Deleted profile "${profile.name}"`);
  };

  const handleSaveProfile = (launchInTab: boolean) => {
    hasUserInteractedRef.current = true;
    const saved = saveProfile({
      id: editingProfileId,
      name: draftName.trim() || 'New Profile',
      color: draftColor,
      ...draftLayout,
    });
    setEditingProfileId(saved.id);
    setDraftName(saved.name);
    setDraftColor(saved.color);
    setDraftLayout(layoutFromProfile(saved));

    if (launchInTab) {
      if (openProfileInTab(saved)) {
        setSettingsOpen(false);
        showToast(`Launched "${saved.name}" in new tab`);
      } else {
        showToast(
          `Saved "${saved.name}" (maximum ${MAX_WORKSPACE_TABS} tabs reached)`,
        );
      }
    } else {
      showToast(`Saved profile "${saved.name}"`);
    }
  };

  const isDraftDirty = useMemo(() => {
    if (!editingProfileId) return false;
    const saved = profiles.find((p) => p.id === editingProfileId);
    if (!saved) return false;
    const normalizedDraftName = draftName.trim() || 'New Profile';
    return (
      normalizedDraftName !== saved.name ||
      draftColor !== saved.color ||
      !areLayoutsEqual(draftLayout, layoutFromProfile(saved))
    );
  }, [editingProfileId, profiles, draftName, draftColor, draftLayout]);

  const tabs: { id: SettingsTab; label: string }[] = [
    { id: 'general', label: 'General' },
    { id: 'appearance', label: 'Appearance' },
    { id: 'default', label: 'Default Workspace' },
    { id: 'profiles', label: 'Profile Builder' },
  ];

  return (
    <div
      onClick={() => setSettingsOpen(false)}
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${
        theme.id === 'glass' ? 'bg-black/55' : 'bg-black/60 backdrop-blur-xs'
      }`}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-3xl h-[min(620px,86vh)] rounded-2xl border shadow-2xl overflow-hidden flex flex-col ${theme.modalBg}`}
      >
        {/* Fixed Unified Top Bar */}
        <div
          className={`h-11 px-4 border-b flex items-center justify-between gap-2 shrink-0 ${theme.border}`}
        >
          <div className="flex items-center gap-1 h-full overflow-x-auto no-scrollbar">
            {tabs.map((tab) => {
              const active = settingsTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSettingsTab(tab.id)}
                  className={`px-3 h-full flex items-center text-xs font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? `border-blue-500 ${theme.accentText}`
                      : `border-transparent ${theme.mutedText} ${
                          theme.isDark
                            ? 'hover:text-zinc-200'
                            : 'hover:text-zinc-800'
                        }`
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            aria-label="Close settings"
            className={`p-1.5 rounded-md transition-colors cursor-pointer shrink-0 ${theme.subtleBtn}`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {settingsTab === 'general' && (
            <div className="flex-1 overflow-y-auto px-6 py-5">
              <GeneralSettingsTab theme={theme} />
            </div>
          )}

          {settingsTab === 'appearance' && (
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
              <p className={`text-xs ${theme.mutedText}`}>
                Select your workspace theme. Changes apply immediately across all
                panes and editors.
              </p>
              <div className="grid grid-cols-2 gap-3">
                {THEME_LIST.map((item) => {
                  const selected = item.id === themeId;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTheme(item.id)}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        selected
                          ? 'border-blue-500 ring-1 ring-blue-500/35 bg-blue-500/10'
                          : `${theme.border} ${theme.subtleBtn}`
                      }`}
                    >
                      <div
                        className={`h-14 w-full rounded-lg bg-gradient-to-br ${item.swatch} border border-white/10 mb-2.5 flex items-end justify-end p-2`}
                      >
                        {selected && (
                          <span className="w-5 h-5 rounded-full bg-blue-500 text-white flex items-center justify-center shadow">
                            <Check className="w-3 h-3" />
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
            </div>
          )}

          {settingsTab === 'default' && (
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-3.5">
              <p className={`text-xs ${theme.mutedText}`}>
                Default layout used at startup and when opening a new untitled
                workspace tab.
              </p>
              <InteractiveGridPicker
                value={defaultWorkspaceConfig}
                onChange={updateDefaultWorkspaceConfig}
                theme={theme}
              />
            </div>
          )}

          {settingsTab === 'profiles' && (
            <ProfileBuilderTab
              theme={theme}
              profiles={profiles}
              editingProfileId={editingProfileId}
              draftName={draftName}
              draftColor={draftColor}
              draftLayout={draftLayout}
              accentColors={ACCENT_COLORS}
              nameInputRef={nameInputRef}
              onSelectProfile={loadProfileIntoDraft}
              onStartNewProfile={resetDraftToNew}
              onChangeName={(name) => {
                hasUserInteractedRef.current = true;
                setDraftName(name);
              }}
              onChangeColor={(color) => {
                hasUserInteractedRef.current = true;
                setDraftColor(color);
              }}
              onChangeLayout={(layout) => {
                hasUserInteractedRef.current = true;
                setDraftLayout(layout);
              }}
              onDeleteProfile={handleDeleteProfile}
            />
          )}
        </div>

        {/* Fixed Bottom Footer */}
        <div
          className={`h-13 px-5 border-t flex items-center justify-between gap-3 shrink-0 ${theme.border}`}
        >
          {settingsTab === 'profiles' ? (
            <>
              <div className={`flex items-center gap-1.5 text-[11px] ${theme.mutedText}`}>
                {!editingProfileId ? (
                  <span>New profile</span>
                ) : isDraftDirty ? (
                  <>
                    <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                    <span>Unsaved changes</span>
                  </>
                ) : (
                  <span>Saved</span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleSaveProfile(false)}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer ${theme.border} ${theme.subtleBtn}`}
                >
                  {editingProfileId ? 'Update Profile' : 'Save Profile'}
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveProfile(true)}
                  className="flex items-center gap-1.5 px-4 py-1.5 rounded-md text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Save & Launch</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <span className={`text-[11px] ${theme.mutedText}`}>
                Changes apply immediately
              </span>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="px-4 py-1.5 rounded-md text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
              >
                Done
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
