import { create } from 'zustand';
import type { CodeLanguageId } from '../lib/codeLanguages';
import { deleteEditorSession } from '../lib/editorSessionCache';
import {
  computeDropOnEmpty,
  computeResize,
  computeSwapTerminals,
  type ResizeAction,
  type ResizeEdge,
  type TerminalCell,
} from '../lib/gridMath';
import {
  LEFT_DEFAULT_WIDTH,
  RIGHT_DEFAULT_WIDTH,
  clampLeftWidth,
  clampRightWidth,
  resolveSidebarWidths,
} from '../lib/sidebarBounds';
import {
  loadConfig,
  readFileContent,
  saveConfig,
  type AppConfig,
  type GeneralSettings,
  type WorkspaceLayoutConfig,
  type WorkspaceProfile,
} from '../lib/tauri';
import { THEMES, type ThemeId } from '../lib/themes';

export type SettingsTab = 'general' | 'appearance' | 'default' | 'profiles';
export type RightTab = 'changes' | 'files';

export interface OpenedFile {
  path: string;
  name: string;
  content: string;
  draft?: string;
  sizeBytes: number;
  isBinary: boolean;
  language?: CodeLanguageId;
  highlightLine?: number;
  highlightTick?: number;
  loading?: boolean;
  error?: string;
}

export interface Workspace {
  id: string;
  name: string;
  color: string;
  profileId: string | null;
  cols: number;
  rows: number;
  terminals: TerminalCell[];
  activeTerminalId: string | null;
}

const THEME_STORAGE_KEY = 'einsterm.theme';
export const MAX_WORKSPACE_TABS = 10;

export const DEFAULT_GENERAL_SETTINGS: GeneralSettings = {
  scrollbackLines: 5000,
  fontSize: 13,
  cursorStyle: 'block',
  cursorBlink: true,
  inlineSuggestions: true,
  suggestionAcceptKey: 'both',
  historyArrowMode: 'popup',
  historyDefaultScope: 'global',
  historyEnterAction: 'insert',
  historyMaxEntries: 10_000,
  includeNativeShellHistory: true,
  ignoreSpacePrefixed: true,
  restoreOpenProfiles: true,
};

let idCounter = 1;
const nextId = (prefix: string): string => `${prefix}-${++idCounter}`;

export const DEFAULT_WORKSPACE_LAYOUT: WorkspaceLayoutConfig = {
  cols: 2,
  rows: 2,
  leftOpen: false,
  rightOpen: false,
  terminals: [
    {
      id: 'default-t1',
      col: 0,
      row: 0,
      colSpan: 1,
      rowSpan: 1,
      label: 'Shell 1',
      cwd: '',
      startupCommand: null,
    },
  ],
};

function readInitialTheme(): ThemeId {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved && saved in THEMES) {
      return saved as ThemeId;
    }
  } catch {
    // Ignore storage errors in restricted contexts.
  }
  return 'obsidian';
}

const normalizePathKey = (p: string): string =>
  p.replace(/\\/g, '/').toLowerCase();

function createWorkspaceFromLayout(
  layout: WorkspaceLayoutConfig,
  name: string,
  color: string,
  profileId: string | null,
): Workspace {
  const terminals: TerminalCell[] = layout.terminals.map((tpl) => ({
    id: nextId('term'),
    col: tpl.col,
    row: tpl.row,
    colSpan: tpl.colSpan,
    rowSpan: tpl.rowSpan,
    label: tpl.label,
    cwd: tpl.cwd.trim() || undefined,
    startupCommand: tpl.startupCommand?.trim() || undefined,
  }));

  return {
    id: nextId('ws'),
    name,
    color,
    profileId,
    cols: layout.cols,
    rows: layout.rows,
    terminals,
    activeTerminalId: terminals[0]?.id ?? null,
  };
}

function extractSessionProfiles(
  workspaces: Workspace[],
  activeWorkspaceId: string,
): { lastSessionProfileIds: string[]; lastActiveProfileId: string | null } {
  const lastSessionProfileIds = workspaces
    .map((w) => w.profileId)
    .filter((id): id is string => id !== null)
    .slice(0, MAX_WORKSPACE_TABS);
  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId);
  const lastActiveProfileId = activeWs?.profileId ?? null;
  return { lastSessionProfileIds, lastActiveProfileId };
}

function areStringArraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((v, i) => v === b[i]);
}

function persistAppConfig(state: {
  themeId: ThemeId;
  defaultWorkspaceConfig: WorkspaceLayoutConfig;
  profiles: WorkspaceProfile[];
  generalSettings: GeneralSettings;
  onboardingDismissed: boolean;
  lastSessionProfileIds: string[];
  lastActiveProfileId: string | null;
}) {
  const payload: AppConfig = {
    theme: state.themeId,
    defaultWorkspace: state.defaultWorkspaceConfig,
    profiles: state.profiles,
    general: state.generalSettings,
    onboardingDismissed: state.onboardingDismissed,
    lastSessionProfileIds: state.lastSessionProfileIds,
    lastActiveProfileId: state.lastActiveProfileId,
  };
  void saveConfig(payload).catch(() => {});
}

interface WorkspaceStoreState {
  configLoaded: boolean;
  themeId: ThemeId;
  defaultWorkspaceConfig: WorkspaceLayoutConfig;
  profiles: WorkspaceProfile[];
  generalSettings: GeneralSettings;
  workspaces: Workspace[];
  activeWorkspaceId: string;
  leftOpen: boolean;
  rightOpen: boolean;
  rightTab: RightTab;
  openFiles: OpenedFile[];
  activeFilePath: string | null;
  gitRefreshTick: number;
  fsRefreshTick: number;
  historyRevision: number;
  leftWidth: number;
  rightWidth: number;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  releaseNotesOpen: boolean;
  onboardingDismissed: boolean;
  lastSessionProfileIds: string[];
  lastActiveProfileId: string | null;
  isProfileWindow: boolean;
  setupGuideOpen: boolean;
  toast: string | null;
  draggingTerminalId: string | null;
  dropTarget: string | null;

  initializeFromConfig: () => Promise<void>;
  refreshProfiles: () => Promise<void>;

  setTheme: (themeId: ThemeId) => void;
  updateGeneralSettings: (patch: Partial<GeneralSettings>) => void;
  updateDefaultWorkspaceConfig: (config: WorkspaceLayoutConfig) => void;
  saveProfile: (
    profile: Omit<WorkspaceProfile, 'id'> & { id?: string },
  ) => WorkspaceProfile;
  deleteProfile: (profileId: string) => void;

  toggleLeft: () => void;
  setLeftOpen: (open: boolean) => void;
  setLeftWidth: (width: number, viewportWidth?: number) => void;
  toggleRight: () => void;
  setRightOpen: (open: boolean) => void;
  setRightTab: (tab: RightTab) => void;
  setRightWidth: (width: number, viewportWidth?: number) => void;
  openFileInInspector: (path: string, highlightLine?: number) => Promise<void>;
  closeOpenFile: (path: string) => void;
  setActiveFilePath: (path: string) => void;
  updateOpenFileContent: (path: string, content: string, sizeBytes?: number) => void;
  setOpenFileDraft: (path: string, draft: string | undefined) => void;
  setOpenFileLanguage: (path: string, language: CodeLanguageId) => void;
  bumpGitRefresh: () => void;
  bumpHistoryRevision: () => void;
  setSettingsOpen: (open: boolean) => void;
  openSettings: (tab?: SettingsTab) => void;
  setSettingsTab: (tab: SettingsTab) => void;
  setReleaseNotesOpen: (open: boolean) => void;
  setSetupGuideOpen: (open: boolean) => void;
  dismissOnboarding: () => void;
  applyDefaultLayoutToActiveWorkspace: () => void;
  launchProfileFromSetup: (profile: WorkspaceProfile) => boolean;
  showToast: (message: string | null) => void;

  setActiveWorkspace: (id: string) => void;
  addDefaultWorkspace: () => void;
  openProfileInTab: (profile: WorkspaceProfile) => boolean;
  reloadActiveWorkspace: () => Promise<void>;
  closeWorkspace: (id: string) => void;

  setActiveTerminal: (workspaceId: string, termId: string) => void;
  spawnTerminalAt: (workspaceId: string, col: number, row: number) => void;
  closeTerminal: (workspaceId: string, termId: string) => void;
  updateTerminalMeta: (
    workspaceId: string,
    termId: string,
    patch: { shell?: string; cwd?: string },
  ) => void;
  resizeTerminal4Dir: (
    workspaceId: string,
    termId: string,
    edge: ResizeEdge,
    action: ResizeAction,
  ) => void;
  dropOnEmpty: (
    workspaceId: string,
    col: number,
    row: number,
    fallbackDraggedId?: string,
  ) => void;
  dropOnTerminal: (
    workspaceId: string,
    targetId: string,
    fallbackDraggedId?: string,
  ) => void;
  setDraggingTerminalId: (id: string | null) => void;
  setDropTarget: (target: string | null) => void;
  clearDropTarget: (expectedTarget: string) => void;
}

const initialWorkspace = createWorkspaceFromLayout(
  DEFAULT_WORKSPACE_LAYOUT,
  'Workspace 1',
  '#3B82F6',
  null,
);

export const useWorkspaceStore = create<WorkspaceStoreState>((set, get) => ({
  configLoaded: false,
  themeId: readInitialTheme(),
  defaultWorkspaceConfig: DEFAULT_WORKSPACE_LAYOUT,
  profiles: [],
  generalSettings: DEFAULT_GENERAL_SETTINGS,
  workspaces: [initialWorkspace],
  activeWorkspaceId: initialWorkspace.id,
  leftOpen: false,
  rightOpen: false,
  rightTab: 'changes',
  openFiles: [],
  activeFilePath: null,
  gitRefreshTick: 0,
  fsRefreshTick: 0,
  historyRevision: 0,
  leftWidth: LEFT_DEFAULT_WIDTH,
  rightWidth: RIGHT_DEFAULT_WIDTH,
  settingsOpen: false,
  settingsTab: 'general',
  releaseNotesOpen: false,
  onboardingDismissed: false,
  lastSessionProfileIds: [],
  lastActiveProfileId: null,
  isProfileWindow: false,
  setupGuideOpen: false,
  toast: null,
  draggingTerminalId: null,
  dropTarget: null,

  initializeFromConfig: async () => {
    try {
      const cfg = await loadConfig();
      const validTheme: ThemeId = cfg.theme in THEMES ? cfg.theme : 'obsidian';
      try {
        localStorage.setItem(THEME_STORAGE_KEY, validTheme);
      } catch {
        // Ignore storage errors.
      }

      const requestedProfileId =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('profile')
          : null;
      const isProfileWindow = Boolean(requestedProfileId);
      const matchedProfile = requestedProfileId
        ? cfg.profiles.find((p) => p.id === requestedProfileId)
        : undefined;

      const onboardingDismissed = Boolean(cfg.onboardingDismissed);
      const isFirstLaunch = Boolean(cfg.isFirstLaunch);
      const shouldOpenGuide =
        !isProfileWindow && !onboardingDismissed && isFirstLaunch;
      const generalSettings: GeneralSettings = {
        ...DEFAULT_GENERAL_SETTINGS,
        ...cfg.general,
      };
      const savedSessionIds = cfg.lastSessionProfileIds ?? [];
      const savedActiveProfileId = cfg.lastActiveProfileId ?? null;

      let workspaces: Workspace[];
      let activeWorkspaceId: string;
      let leftOpen: boolean;
      let rightOpen: boolean;

      if (matchedProfile) {
        const initialWs = createWorkspaceFromLayout(
          matchedProfile,
          matchedProfile.name,
          matchedProfile.color,
          matchedProfile.id,
        );
        workspaces = [initialWs];
        activeWorkspaceId = initialWs.id;
        leftOpen = matchedProfile.leftOpen;
        rightOpen = matchedProfile.rightOpen;
      } else {
        const restoredProfiles = generalSettings.restoreOpenProfiles
          ? savedSessionIds
              .map((id) => cfg.profiles.find((p) => p.id === id))
              .filter((p): p is WorkspaceProfile => p !== undefined)
              .slice(0, MAX_WORKSPACE_TABS)
          : [];

        if (restoredProfiles.length > 0) {
          workspaces = restoredProfiles.map((prof) =>
            createWorkspaceFromLayout(prof, prof.name, prof.color, prof.id),
          );
          const activeIndex = savedActiveProfileId
            ? restoredProfiles.findIndex((p) => p.id === savedActiveProfileId)
            : -1;
          const resolvedIndex = activeIndex >= 0 ? activeIndex : 0;
          activeWorkspaceId = workspaces[resolvedIndex].id;
          leftOpen = restoredProfiles[resolvedIndex].leftOpen;
          rightOpen = restoredProfiles[resolvedIndex].rightOpen;
        } else {
          const initialWs = createWorkspaceFromLayout(
            cfg.defaultWorkspace,
            'Workspace 1',
            '#3B82F6',
            null,
          );
          workspaces = [initialWs];
          activeWorkspaceId = initialWs.id;
          leftOpen = cfg.defaultWorkspace.leftOpen;
          rightOpen = cfg.defaultWorkspace.rightOpen;
        }
      }

      set({
        configLoaded: true,
        themeId: validTheme,
        defaultWorkspaceConfig: cfg.defaultWorkspace,
        profiles: cfg.profiles,
        generalSettings,
        onboardingDismissed,
        lastSessionProfileIds: savedSessionIds,
        lastActiveProfileId: savedActiveProfileId,
        isProfileWindow,
        setupGuideOpen: shouldOpenGuide,
        workspaces,
        activeWorkspaceId,
        leftOpen,
        rightOpen,
      });

      if (isFirstLaunch && !isProfileWindow) {
        persistAppConfig({
          themeId: validTheme,
          defaultWorkspaceConfig: cfg.defaultWorkspace,
          profiles: cfg.profiles,
          generalSettings,
          onboardingDismissed,
          lastSessionProfileIds: savedSessionIds,
          lastActiveProfileId: savedActiveProfileId,
        });
      }
    } catch {
      set({ configLoaded: true });
    }
  },

  refreshProfiles: async () => {
    try {
      const cfg = await loadConfig();
      set({
        defaultWorkspaceConfig: cfg.defaultWorkspace,
        profiles: cfg.profiles,
        generalSettings: { ...DEFAULT_GENERAL_SETTINGS, ...cfg.general },
        onboardingDismissed: Boolean(cfg.onboardingDismissed),
        lastSessionProfileIds: cfg.lastSessionProfileIds ?? [],
        lastActiveProfileId: cfg.lastActiveProfileId ?? null,
      });
    } catch {
      // Ignore outside Tauri runtime.
    }
  },

  setTheme: (themeId) => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, themeId);
    } catch {
      // Ignore storage errors.
    }
    set((state) => {
      const next = { ...state, themeId };
      persistAppConfig(next);
      return { themeId };
    });
  },

  updateGeneralSettings: (patch) => {
    set((state) => {
      const generalSettings: GeneralSettings = {
        ...state.generalSettings,
        ...patch,
      };
      persistAppConfig({ ...state, generalSettings });
      return { generalSettings };
    });
  },

  updateDefaultWorkspaceConfig: (config) => {
    set((state) => {
      const next = { ...state, defaultWorkspaceConfig: config };
      persistAppConfig(next);
      return { defaultWorkspaceConfig: config };
    });
  },

  saveProfile: (input) => {
    const profileId = input.id ?? `prof-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const saved: WorkspaceProfile = {
      id: profileId,
      name: input.name.trim() || 'Custom Profile',
      color: input.color || '#3B82F6',
      cols: input.cols,
      rows: input.rows,
      leftOpen: input.leftOpen,
      rightOpen: input.rightOpen,
      terminals: input.terminals,
    };

    const existing = get().profiles;
    const exists = existing.some((p) => p.id === saved.id);
    const profiles = exists
      ? existing.map((p) => (p.id === saved.id ? saved : p))
      : [...existing, saved];

    set((state) => {
      persistAppConfig({ ...state, profiles });
      return { profiles };
    });

    return saved;
  },

  deleteProfile: (profileId) => {
    set((state) => {
      const profiles = state.profiles.filter((p) => p.id !== profileId);
      const lastSessionProfileIds = state.lastSessionProfileIds.filter(
        (id) => id !== profileId,
      );
      const lastActiveProfileId =
        state.lastActiveProfileId === profileId
          ? null
          : state.lastActiveProfileId;
      persistAppConfig({
        ...state,
        profiles,
        lastSessionProfileIds,
        lastActiveProfileId,
      });
      return { profiles, lastSessionProfileIds, lastActiveProfileId };
    });
  },

  toggleLeft: () => set((state) => ({ leftOpen: !state.leftOpen })),
  setLeftOpen: (open) => set({ leftOpen: open }),
  setLeftWidth: (width, viewportWidth) =>
    set((state) => {
      const vw =
        viewportWidth ??
        (typeof window !== 'undefined' ? window.innerWidth : 1200);
      const resolved = resolveSidebarWidths({
        viewportWidth: vw,
        leftOpen: state.leftOpen,
        rightOpen: state.rightOpen,
        leftWidth: state.leftWidth,
        rightWidth: state.rightWidth,
      });
      const otherWidth = state.rightOpen ? resolved.rightWidth : 0;
      return { leftWidth: clampLeftWidth(width, vw, otherWidth) };
    }),

  toggleRight: () => set((state) => ({ rightOpen: !state.rightOpen })),
  setRightOpen: (open) => set({ rightOpen: open }),
  setRightTab: (tab) => set({ rightTab: tab }),
  setRightWidth: (width, viewportWidth) =>
    set((state) => {
      const vw =
        viewportWidth ??
        (typeof window !== 'undefined' ? window.innerWidth : 1200);
      const resolved = resolveSidebarWidths({
        viewportWidth: vw,
        leftOpen: state.leftOpen,
        rightOpen: state.rightOpen,
        leftWidth: state.leftWidth,
        rightWidth: state.rightWidth,
      });
      const otherWidth = state.leftOpen ? resolved.leftWidth : 0;
      return { rightWidth: clampRightWidth(width, vw, otherWidth) };
    }),

  openFileInInspector: async (path, highlightLine) => {
    const targetKey = normalizePathKey(path);
    const existing = get().openFiles.find(
      (f) => normalizePathKey(f.path) === targetKey,
    );
    const resolvedPath = existing?.path ?? path;

    if (existing && !existing.loading && !existing.error) {
      set((state) => ({
        openFiles: highlightLine
          ? state.openFiles.map((f) =>
              f.path === resolvedPath
                ? {
                    ...f,
                    highlightLine,
                    highlightTick: (f.highlightTick ?? 0) + 1,
                  }
                : f,
            )
          : state.openFiles,
        activeFilePath: resolvedPath,
        rightTab: 'files',
        rightOpen: true,
      }));

      if (existing.draft === undefined) {
        try {
          const response = await readFileContent(resolvedPath);
          set((state) => ({
            openFiles: state.openFiles.map((f) =>
              f.path === resolvedPath &&
              f.draft === undefined &&
              (f.content !== response.content ||
                f.sizeBytes !== response.sizeBytes ||
                f.isBinary !== response.isBinary)
                ? {
                    ...f,
                    name: response.name,
                    content: response.content,
                    sizeBytes: response.sizeBytes,
                    isBinary: response.isBinary,
                  }
                : f,
            ),
          }));
        } catch {
          // Ignore background refresh errors on an already-loaded file.
        }
      }
      return;
    }

    const fileName = resolvedPath.split(/[\\/]/).pop() || resolvedPath;
    set((state) => {
      const exists = state.openFiles.some((f) => f.path === resolvedPath);
      const openFiles = exists
        ? state.openFiles.map((f) =>
            f.path === resolvedPath
              ? {
                  ...f,
                  highlightLine,
                  highlightTick: highlightLine
                    ? (f.highlightTick ?? 0) + 1
                    : f.highlightTick,
                  loading: true,
                  error: undefined,
                }
              : f,
          )
        : [
            ...state.openFiles,
            {
              path: resolvedPath,
              name: fileName,
              content: '',
              sizeBytes: 0,
              isBinary: false,
              highlightLine,
              highlightTick: highlightLine ? 1 : undefined,
              loading: true,
            },
          ];

      return {
        openFiles,
        activeFilePath: resolvedPath,
        rightTab: 'files',
        rightOpen: true,
      };
    });

    try {
      const response = await readFileContent(resolvedPath);
      set((state) => ({
        openFiles: state.openFiles.map((f) =>
          f.path === resolvedPath
            ? {
                ...f,
                name: response.name,
                content: response.content,
                draft: undefined,
                sizeBytes: response.sizeBytes,
                isBinary: response.isBinary,
                loading: false,
                error: undefined,
              }
            : f,
        ),
      }));
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      set((state) => ({
        openFiles: state.openFiles.map((f) =>
          f.path === resolvedPath ? { ...f, loading: false, error: message } : f,
        ),
      }));
    }
  },

  closeOpenFile: (path) => {
    deleteEditorSession(path);
    set((state) => {
      const remaining = state.openFiles.filter((f) => f.path !== path);
      const nextActive =
        state.activeFilePath === path
          ? (remaining[remaining.length - 1]?.path ?? null)
          : state.activeFilePath;
      return {
        openFiles: remaining,
        activeFilePath: nextActive,
      };
    });
  },

  setActiveFilePath: (path) => set({ activeFilePath: path }),

  updateOpenFileContent: (path, content, sizeBytes) =>
    set((state) => {
      const normalizedTarget = normalizePathKey(path);
      return {
        openFiles: state.openFiles.map((f) =>
          normalizePathKey(f.path) === normalizedTarget
            ? {
                ...f,
                content,
                draft: undefined,
                sizeBytes: sizeBytes ?? new TextEncoder().encode(content).length,
                highlightLine: undefined,
              }
            : f,
        ),
      };
    }),

  setOpenFileDraft: (path, draft) =>
    set((state) => ({
      openFiles: state.openFiles.map((f) => {
        if (f.path !== path) return f;
        if (draft === undefined || draft === f.content) {
          return { ...f, draft: undefined };
        }
        return { ...f, draft, highlightLine: undefined };
      }),
    })),

  setOpenFileLanguage: (path, language) =>
    set((state) => ({
      openFiles: state.openFiles.map((f) =>
        f.path === path ? { ...f, language } : f,
      ),
    })),

  bumpGitRefresh: () =>
    set((state) => ({ gitRefreshTick: state.gitRefreshTick + 1 })),
  bumpHistoryRevision: () =>
    set((state) => ({ historyRevision: state.historyRevision + 1 })),

  setSettingsOpen: (open) =>
    set((state) => ({
      settingsOpen: open,
      releaseNotesOpen: open ? false : state.releaseNotesOpen,
      setupGuideOpen: open ? false : state.setupGuideOpen,
    })),
  openSettings: (tab) =>
    set((state) => ({
      settingsOpen: true,
      releaseNotesOpen: false,
      setupGuideOpen: false,
      settingsTab: tab ?? state.settingsTab,
    })),
  setSettingsTab: (tab) => set({ settingsTab: tab }),
  setReleaseNotesOpen: (open) =>
    set((state) => ({
      releaseNotesOpen: open,
      settingsOpen: open ? false : state.settingsOpen,
      setupGuideOpen: open ? false : state.setupGuideOpen,
    })),
  setSetupGuideOpen: (open) =>
    set((state) => ({
      setupGuideOpen: open,
      settingsOpen: open ? false : state.settingsOpen,
      releaseNotesOpen: open ? false : state.releaseNotesOpen,
    })),
  dismissOnboarding: () =>
    set((state) => {
      persistAppConfig({ ...state, onboardingDismissed: true });
      return {
        onboardingDismissed: true,
        setupGuideOpen: false,
        toast: 'Setup guide hidden (reopen anytime from the EinsTerm menu)',
      };
    }),
  applyDefaultLayoutToActiveWorkspace: () =>
    set((state) => {
      const activeWs = state.workspaces.find(
        (w) => w.id === state.activeWorkspaceId,
      );
      if (!activeWs || activeWs.profileId) {
        return state;
      }
      const rebuilt = createWorkspaceFromLayout(
        state.defaultWorkspaceConfig,
        activeWs.name,
        activeWs.color,
        null,
      );
      const updatedWs: Workspace = {
        ...rebuilt,
        id: activeWs.id,
      };
      return {
        workspaces: state.workspaces.map((w) =>
          w.id === activeWs.id ? updatedWs : w,
        ),
        leftOpen: state.defaultWorkspaceConfig.leftOpen,
        rightOpen: state.defaultWorkspaceConfig.rightOpen,
      };
    }),
  launchProfileFromSetup: (profile) => {
    const state = get();
    if (state.workspaces.length === 1 && !state.workspaces[0].profileId) {
      const ws = createWorkspaceFromLayout(
        profile,
        profile.name,
        profile.color,
        profile.id,
      );
      const nextWorkspaces = [ws];
      const session =
        state.configLoaded && !state.isProfileWindow
          ? extractSessionProfiles(nextWorkspaces, ws.id)
          : {
              lastSessionProfileIds: state.lastSessionProfileIds,
              lastActiveProfileId: state.lastActiveProfileId,
            };
      if (state.configLoaded && !state.isProfileWindow) {
        persistAppConfig({ ...state, ...session });
      }
      set({
        workspaces: nextWorkspaces,
        activeWorkspaceId: ws.id,
        leftOpen: profile.leftOpen,
        rightOpen: profile.rightOpen,
        ...session,
      });
      return true;
    }
    return state.openProfileInTab(profile);
  },
  showToast: (message) => set({ toast: message }),

  setActiveWorkspace: (id) =>
    set((state) => {
      if (state.activeWorkspaceId === id) return state;
      if (!state.configLoaded || state.isProfileWindow) {
        return { activeWorkspaceId: id };
      }
      const session = extractSessionProfiles(state.workspaces, id);
      if (
        !areStringArraysEqual(
          session.lastSessionProfileIds,
          state.lastSessionProfileIds,
        ) ||
        session.lastActiveProfileId !== state.lastActiveProfileId
      ) {
        persistAppConfig({ ...state, ...session });
      }
      return { activeWorkspaceId: id, ...session };
    }),

  addDefaultWorkspace: () =>
    set((state) => {
      if (state.workspaces.length >= MAX_WORKSPACE_TABS) {
        return { toast: `Maximum ${MAX_WORKSPACE_TABS} workspace tabs open` };
      }
      const untitledCount =
        state.workspaces.filter((w) => !w.profileId).length + 1;
      const ws = createWorkspaceFromLayout(
        state.defaultWorkspaceConfig,
        `Workspace ${untitledCount}`,
        '#94A3B8',
        null,
      );
      const nextWorkspaces = [...state.workspaces, ws];
      const session =
        state.configLoaded && !state.isProfileWindow
          ? extractSessionProfiles(nextWorkspaces, ws.id)
          : {
              lastSessionProfileIds: state.lastSessionProfileIds,
              lastActiveProfileId: state.lastActiveProfileId,
            };
      if (
        state.configLoaded &&
        !state.isProfileWindow &&
        session.lastActiveProfileId !== state.lastActiveProfileId
      ) {
        persistAppConfig({ ...state, ...session });
      }
      return {
        workspaces: nextWorkspaces,
        activeWorkspaceId: ws.id,
        leftOpen: state.defaultWorkspaceConfig.leftOpen,
        rightOpen: state.defaultWorkspaceConfig.rightOpen,
        ...session,
      };
    }),

  openProfileInTab: (profile) => {
    if (get().workspaces.length >= MAX_WORKSPACE_TABS) {
      set({ toast: `Maximum ${MAX_WORKSPACE_TABS} workspace tabs open` });
      return false;
    }
    set((state) => {
      const ws = createWorkspaceFromLayout(
        profile,
        profile.name,
        profile.color,
        profile.id,
      );
      const nextWorkspaces = [...state.workspaces, ws];
      const session =
        state.configLoaded && !state.isProfileWindow
          ? extractSessionProfiles(nextWorkspaces, ws.id)
          : {
              lastSessionProfileIds: state.lastSessionProfileIds,
              lastActiveProfileId: state.lastActiveProfileId,
            };
      if (state.configLoaded && !state.isProfileWindow) {
        persistAppConfig({ ...state, ...session });
      }
      return {
        workspaces: nextWorkspaces,
        activeWorkspaceId: ws.id,
        leftOpen: profile.leftOpen,
        rightOpen: profile.rightOpen,
        ...session,
      };
    });
    return true;
  },

  reloadActiveWorkspace: async () => {
    const snapshot = get();
    const activeWs = snapshot.workspaces.find(
      (w) => w.id === snapshot.activeWorkspaceId,
    );
    if (!activeWs) return;

    const matchedProfile = activeWs.profileId
      ? snapshot.profiles.find((p) => p.id === activeWs.profileId)
      : undefined;

    let reloadedWs: Workspace;
    if (matchedProfile) {
      const rebuilt = createWorkspaceFromLayout(
        matchedProfile,
        matchedProfile.name,
        matchedProfile.color,
        matchedProfile.id,
      );
      reloadedWs = {
        ...rebuilt,
        id: activeWs.id,
      };
    } else {
      let nextActiveId: string | null = null;
      const terminals: TerminalCell[] = activeWs.terminals.map((term) => {
        const newId = nextId('term');
        if (term.id === activeWs.activeTerminalId) {
          nextActiveId = newId;
        }
        return {
          id: newId,
          col: term.col,
          row: term.row,
          colSpan: term.colSpan,
          rowSpan: term.rowSpan,
          label: term.label,
          cwd: term.cwd?.trim() || undefined,
          startupCommand: term.startupCommand?.trim() || undefined,
        };
      });
      reloadedWs = {
        ...activeWs,
        terminals,
        activeTerminalId: nextActiveId ?? terminals[0]?.id ?? null,
      };
    }

    set((state) => ({
      workspaces: state.workspaces.map((ws) =>
        ws.id === activeWs.id ? reloadedWs : ws,
      ),
      gitRefreshTick: state.gitRefreshTick + 1,
      fsRefreshTick: state.fsRefreshTick + 1,
      toast: `Reloaded "${reloadedWs.name}"`,
    }));

    const cleanOpenFiles = snapshot.openFiles.filter(
      (f) => f.draft === undefined && !f.loading,
    );
    await Promise.all(
      cleanOpenFiles.map(async (file) => {
        try {
          const response = await readFileContent(file.path);
          const targetKey = normalizePathKey(file.path);
          set((state) => ({
            openFiles: state.openFiles.map((f) =>
              normalizePathKey(f.path) === targetKey && f.draft === undefined
                ? {
                    ...f,
                    name: response.name,
                    content: response.content,
                    sizeBytes: response.sizeBytes,
                    isBinary: response.isBinary,
                    error: undefined,
                  }
                : f,
            ),
          }));
        } catch {
          // Ignore individual read failures during workspace reload.
        }
      }),
    );
  },

  closeWorkspace: (id) =>
    set((state) => {
      if (state.workspaces.length <= 1) return state;
      const remaining = state.workspaces.filter((w) => w.id !== id);
      const nextActive =
        state.activeWorkspaceId === id
          ? remaining[remaining.length - 1].id
          : state.activeWorkspaceId;
      const session =
        state.configLoaded && !state.isProfileWindow
          ? extractSessionProfiles(remaining, nextActive)
          : {
              lastSessionProfileIds: state.lastSessionProfileIds,
              lastActiveProfileId: state.lastActiveProfileId,
            };
      if (
        state.configLoaded &&
        !state.isProfileWindow &&
        (!areStringArraysEqual(
          session.lastSessionProfileIds,
          state.lastSessionProfileIds,
        ) ||
          session.lastActiveProfileId !== state.lastActiveProfileId)
      ) {
        persistAppConfig({ ...state, ...session });
      }
      return {
        workspaces: remaining,
        activeWorkspaceId: nextActive,
        ...session,
      };
    }),

  setActiveTerminal: (workspaceId, termId) =>
    set((state) => ({
      workspaces: state.workspaces.map((ws) =>
        ws.id === workspaceId ? { ...ws, activeTerminalId: termId } : ws,
      ),
    })),

  spawnTerminalAt: (workspaceId, col, row) =>
    set((state) => ({
      workspaces: state.workspaces.map((ws) => {
        if (ws.id !== workspaceId) return ws;
        const newTerm: TerminalCell = {
          id: nextId('term'),
          col,
          row,
          colSpan: 1,
          rowSpan: 1,
          label: `Shell ${ws.terminals.length + 1}`,
        };
        return {
          ...ws,
          terminals: [...ws.terminals, newTerm],
          activeTerminalId: newTerm.id,
        };
      }),
    })),

  closeTerminal: (workspaceId, termId) =>
    set((state) => ({
      workspaces: state.workspaces.map((ws) => {
        if (ws.id !== workspaceId) return ws;
        const remaining = ws.terminals.filter((t) => t.id !== termId);
        return {
          ...ws,
          terminals: remaining,
          activeTerminalId:
            ws.activeTerminalId === termId
              ? (remaining[0]?.id ?? null)
              : ws.activeTerminalId,
        };
      }),
    })),

  updateTerminalMeta: (workspaceId, termId, patch) =>
    set((state) => ({
      workspaces: state.workspaces.map((ws) => {
        if (ws.id !== workspaceId) return ws;
        return {
          ...ws,
          terminals: ws.terminals.map((t) =>
            t.id === termId ? { ...t, ...patch } : t,
          ),
        };
      }),
    })),

  resizeTerminal4Dir: (workspaceId, termId, edge, action) =>
    set((state) => ({
      workspaces: state.workspaces.map((ws) => {
        if (ws.id !== workspaceId) return ws;
        const nextTerminals = computeResize(
          ws.terminals,
          termId,
          edge,
          action,
          ws.cols,
          ws.rows,
        );
        if (!nextTerminals) return ws;
        return { ...ws, terminals: nextTerminals };
      }),
    })),

  dropOnEmpty: (workspaceId, col, row, fallbackDraggedId) =>
    set((state) => {
      const draggedId = state.draggingTerminalId ?? fallbackDraggedId ?? null;
      if (!draggedId) return { draggingTerminalId: null, dropTarget: null };

      return {
        draggingTerminalId: null,
        dropTarget: null,
        workspaces: state.workspaces.map((ws) => {
          if (ws.id !== workspaceId) return ws;
          return {
            ...ws,
            terminals: computeDropOnEmpty(
              ws.terminals,
              draggedId,
              col,
              row,
              ws.cols,
              ws.rows,
            ),
            activeTerminalId: draggedId,
          };
        }),
      };
    }),

  dropOnTerminal: (workspaceId, targetId, fallbackDraggedId) =>
    set((state) => {
      const draggedId = state.draggingTerminalId ?? fallbackDraggedId ?? null;
      if (!draggedId || draggedId === targetId) {
        return { draggingTerminalId: null, dropTarget: null };
      }

      return {
        draggingTerminalId: null,
        dropTarget: null,
        workspaces: state.workspaces.map((ws) => {
          if (ws.id !== workspaceId) return ws;
          return {
            ...ws,
            terminals: computeSwapTerminals(ws.terminals, draggedId, targetId),
            activeTerminalId: draggedId,
          };
        }),
      };
    }),

  setDraggingTerminalId: (id) => set({ draggingTerminalId: id }),
  setDropTarget: (target) => {
    if (get().dropTarget === target) return;
    set({ dropTarget: target });
  },
  clearDropTarget: (expectedTarget) =>
    set((state) => (state.dropTarget === expectedTarget ? { dropTarget: null } : state)),
}));
