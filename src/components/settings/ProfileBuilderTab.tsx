import type { RefObject } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { WorkspaceLayoutConfig, WorkspaceProfile } from '../../lib/tauri';
import type { ThemeDefinition } from '../../lib/themes';
import { WorkspaceGridIcon } from '../ui/WorkspaceGridIcon';
import { InteractiveGridPicker } from './InteractiveGridPicker';

interface ProfileBuilderTabProps {
  theme: ThemeDefinition;
  profiles: WorkspaceProfile[];
  editingProfileId: string | undefined;
  draftName: string;
  draftColor: string;
  draftLayout: WorkspaceLayoutConfig;
  accentColors: readonly string[];
  nameInputRef: RefObject<HTMLInputElement | null>;
  onSelectProfile: (profile: WorkspaceProfile) => void;
  onStartNewProfile: () => void;
  onChangeName: (name: string) => void;
  onChangeColor: (color: string) => void;
  onChangeLayout: (layout: WorkspaceLayoutConfig) => void;
  onDeleteProfile: (profile: WorkspaceProfile) => void;
}

export function ProfileBuilderTab({
  theme,
  profiles,
  editingProfileId,
  draftName,
  draftColor,
  draftLayout,
  accentColors,
  nameInputRef,
  onSelectProfile,
  onStartNewProfile,
  onChangeName,
  onChangeColor,
  onChangeLayout,
  onDeleteProfile,
}: ProfileBuilderTabProps) {
  const editingProfile = editingProfileId
    ? profiles.find((p) => p.id === editingProfileId)
    : undefined;
  const isCreatingNew = !editingProfile;

  return (
    <div className="flex-1 min-h-0 flex">
      {/* Left Master List */}
      <aside
        className={`w-48 sm:w-52 shrink-0 border-r flex flex-col p-3 gap-2.5 ${theme.border}`}
      >
        <button
          type="button"
          onClick={onStartNewProfile}
          className={`w-full px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
            isCreatingNew
              ? `border-blue-500/60 bg-blue-500/10 ${theme.accentText}`
              : `${theme.border} ${theme.subtleBtn}`
          }`}
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Profile</span>
        </button>

        {profiles.length === 0 ? (
          <div
            className={`flex-1 flex items-center justify-center text-center px-2 text-[11px] ${theme.mutedText}`}
          >
            No profiles yet
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto space-y-1 pr-0.5">
            {profiles.map((profile) => {
              const selected = editingProfileId === profile.id;
              return (
                <button
                  key={profile.id}
                  type="button"
                  onClick={() => onSelectProfile(profile)}
                  className={`w-full px-2.5 py-2 rounded-lg border flex items-center gap-2 text-xs text-left transition-colors cursor-pointer ${
                    selected
                      ? 'bg-blue-500/12 border-blue-500/40'
                      : `border-transparent ${theme.subtleBtn}`
                  }`}
                >
                  <WorkspaceGridIcon
                    cols={profile.cols}
                    rows={profile.rows}
                    cells={profile.terminals}
                    accentColor={profile.color}
                    active
                  />
                  <span className="font-medium truncate flex-1">
                    {profile.name}
                  </span>
                  <span
                    className={`text-[10px] font-mono shrink-0 ${theme.mutedText}`}
                  >
                    {profile.cols}×{profile.rows}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </aside>

      {/* Right Detail Editor */}
      <div className="flex-1 min-w-0 overflow-y-auto px-5 py-4 space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[170px]">
            <label className={`block text-[11px] mb-1 ${theme.mutedText}`}>
              Name
            </label>
            <input
              ref={nameInputRef}
              type="text"
              value={draftName}
              onChange={(e) => onChangeName(e.target.value)}
              placeholder="e.g. Fullstack Dev"
              className={`w-full text-xs px-2.5 py-1.5 rounded-md border outline-none ${theme.inputBg}`}
            />
          </div>

          <div>
            <label className={`block text-[11px] mb-1 ${theme.mutedText}`}>
              Accent
            </label>
            <div className="flex items-center gap-1.5 h-8">
              {accentColors.map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => onChangeColor(col)}
                  style={{ backgroundColor: col }}
                  aria-label={`Select color ${col}`}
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

          {editingProfile && (
            <div className="flex items-center gap-1 h-8 shrink-0">
              <button
                type="button"
                onClick={() => onDeleteProfile(editingProfile)}
                title="Delete profile"
                aria-label={`Delete ${editingProfile.name}`}
                className={`p-1.5 rounded-md border transition-colors cursor-pointer ${theme.border} text-zinc-400 hover:text-rose-400 hover:bg-rose-500/15`}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        <InteractiveGridPicker
          value={draftLayout}
          onChange={onChangeLayout}
          theme={theme}
        />
      </div>
    </div>
  );
}
