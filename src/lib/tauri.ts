import { Channel, invoke } from '@tauri-apps/api/core';
import type { ThemeId } from './themes';

export type PtyEvent =
  | {
      event: 'data';
      data: {
        chunk: string;
      };
    }
  | {
      event: 'cwdChanged';
      data: {
        cwd: string;
      };
    }
  | {
      event: 'commandExecuted';
      data: {
        command: string;
        cwd: string;
        exitCode: number | null;
      };
    }
  | {
      event: 'exit';
      data: {
        exitCode: number | null;
      };
    };

export interface SpawnPtyRequest {
  cols: number;
  rows: number;
  cwd?: string;
  inlineSuggestions?: boolean;
  prefixHistoryArrows?: boolean;
}

export interface SpawnPtyResponse {
  id: string;
  shell: string;
  cwd: string;
}

export interface TerminalTemplate {
  id: string;
  col: number;
  row: number;
  colSpan: number;
  rowSpan: number;
  label: string;
  cwd: string;
  startupCommand?: string | null;
}

export interface WorkspaceLayoutConfig {
  cols: number;
  rows: number;
  leftOpen: boolean;
  rightOpen: boolean;
  terminals: TerminalTemplate[];
}

export interface WorkspaceProfile extends WorkspaceLayoutConfig {
  id: string;
  name: string;
  color: string;
}

export type CursorStyle = 'block' | 'bar' | 'underline';
export type SuggestionAcceptKey = 'tab' | 'right' | 'both';
export type HistoryArrowMode = 'popup' | 'prefix' | 'native';
export type HistoryScope = 'folder' | 'profile' | 'global';
export type HistoryPaletteScope = HistoryScope | 'pinned';
export type HistoryEnterAction = 'insert' | 'run';

export interface GeneralSettings {
  scrollbackLines: number;
  fontSize: number;
  cursorStyle: CursorStyle;
  cursorBlink: boolean;
  inlineSuggestions: boolean;
  suggestionAcceptKey: SuggestionAcceptKey;
  historyArrowMode: HistoryArrowMode;
  historyDefaultScope: HistoryScope;
  historyEnterAction: HistoryEnterAction;
  historyMaxEntries: number;
  includeNativeShellHistory: boolean;
  ignoreSpacePrefixed: boolean;
  restoreOpenProfiles: boolean;
}

export interface AppConfig {
  theme: ThemeId;
  defaultWorkspace: WorkspaceLayoutConfig;
  profiles: WorkspaceProfile[];
  general: GeneralSettings;
  onboardingDismissed: boolean;
  lastSessionProfileIds?: string[];
  lastActiveProfileId?: string | null;
}

export interface LoadedAppConfig extends AppConfig {
  isFirstLaunch: boolean;
}

export interface HistoryEntry {
  id: string;
  command: string;
  cwd: string;
  profileId: string | null;
  timestampMs: number;
  runCount: number;
  lastExitCode: number | null;
  pinned: boolean;
  source: 'einsterm' | 'shell' | string;
}

export interface HistoryQueryRequest {
  query: string;
  scope: HistoryPaletteScope;
  cwd?: string | null;
  profileId?: string | null;
  includeNativeShell: boolean;
  limit?: number;
  sortMode?: 'frecency' | 'recent';
}

export interface HistoryQueryResponse {
  entries: HistoryEntry[];
  effectiveScope: HistoryPaletteScope;
  fallbackToGlobal: boolean;
  pinnedCount: number;
}

export interface HistoryRecordRequest {
  command: string;
  cwd: string;
  profileId?: string | null;
  exitCode?: number | null;
  maxEntries: number;
  ignoreSpacePrefixed: boolean;
}

export interface FileEntry {
  name: string;
  path: string;
  relativePath: string;
  isDir: boolean;
}

export interface DirectorySuggestion {
  name: string;
  path: string;
}

export interface DirectoryCompleteResponse {
  homeDir: string | null;
  exists: boolean;
  suggestions: DirectorySuggestion[];
}

export interface SearchMatch {
  path: string;
  relativePath: string;
  lineNumber: number;
  lineText: string;
  matchStart: number;
  matchEnd: number;
}

export interface SearchResponse {
  matches: SearchMatch[];
  truncated: boolean;
}

export interface SearchContentRequest {
  root: string;
  query: string;
  caseSensitive: boolean;
  useRegex: boolean;
  includePattern?: string;
  excludePattern?: string;
  useIgnoreFiles?: boolean;
  maxResults?: number;
}

export interface FileContentResponse {
  path: string;
  name: string;
  content: string;
  sizeBytes: number;
  isBinary: boolean;
}

export interface ResolveReferenceRequest {
  sourceFile: string;
  specifier: string;
  symbol?: string | null;
  kind: 'js' | 'rust' | 'python' | 'css';
}

export interface ResolvedReference {
  path: string;
  lineNumber: number | null;
}

export interface FsChangedEvent {
  root: string;
}

export interface GitRepoInfo {
  root: string;
  name: string;
  branch: string;
}

export interface GitFileStatus {
  path: string;
  absPath: string;
  status: string;
  staged: boolean;
  additions: number;
  deletions: number;
}

export interface GitRepoStatusResponse {
  repo: GitRepoInfo;
  files: GitFileStatus[];
}

export interface DiffLine {
  kind: 'ctx' | 'add' | 'del';
  oldNum: number | null;
  newNum: number | null;
  text: string;
}

export interface GitFileDiff {
  repoRoot: string;
  path: string;
  absPath: string;
  status: string;
  originalContent: string;
  currentContent: string;
  additions: number;
  deletions: number;
  isBinary: boolean;
  lines: DiffLine[];
}

export async function spawnPty(
  request: SpawnPtyRequest,
  onEvent: (event: PtyEvent) => void,
): Promise<SpawnPtyResponse> {
  const channel = new Channel<PtyEvent>();
  channel.onmessage = onEvent;

  return invoke<SpawnPtyResponse>('pty_spawn', {
    cols: request.cols,
    rows: request.rows,
    cwd: request.cwd ?? null,
    inlineSuggestions: request.inlineSuggestions ?? true,
    prefixHistoryArrows: request.prefixHistoryArrows ?? true,
    onEvent: channel,
  });
}

export async function writePty(id: string, data: string): Promise<void> {
  return invoke<void>('pty_write', { id, data });
}

export async function resizePty(id: string, cols: number, rows: number): Promise<void> {
  return invoke<void>('pty_resize', { id, cols, rows });
}

export async function killPty(id: string): Promise<void> {
  return invoke<void>('pty_kill', { id });
}

export async function setWindowVibrancy(enabled: boolean): Promise<void> {
  return invoke<void>('set_window_vibrancy', { enabled });
}

export async function loadConfig(): Promise<LoadedAppConfig> {
  return invoke<LoadedAppConfig>('config_load');
}

export async function saveConfig(config: AppConfig): Promise<void> {
  return invoke<void>('config_save', { config });
}

export async function openProfileWindow(profileId: string): Promise<void> {
  return invoke<void>('open_profile_window', { profileId });
}

export async function listDir(root: string, dir?: string): Promise<FileEntry[]> {
  return invoke<FileEntry[]>('fs_list_dir', { root, dir: dir ?? null });
}

export async function filterFiles(
  root: string,
  query: string,
  maxResults = 150,
): Promise<FileEntry[]> {
  return invoke<FileEntry[]>('fs_filter_files', { root, query, maxResults });
}

export async function searchContent(
  request: SearchContentRequest,
): Promise<SearchResponse> {
  return invoke<SearchResponse>('fs_search_content', {
    request: {
      root: request.root,
      query: request.query,
      caseSensitive: request.caseSensitive,
      useRegex: request.useRegex,
      includePattern: request.includePattern?.trim() || null,
      excludePattern: request.excludePattern?.trim() || null,
      useIgnoreFiles: request.useIgnoreFiles ?? true,
      maxResults: request.maxResults ?? 200,
    },
  });
}

export async function readFileContent(path: string): Promise<FileContentResponse> {
  return invoke<FileContentResponse>('fs_read_file', { path });
}

export async function writeFileContent(path: string, content: string): Promise<number> {
  return invoke<number>('fs_write_file', { path, content });
}

export async function resolveFileReference(
  request: ResolveReferenceRequest,
): Promise<ResolvedReference | null> {
  return invoke<ResolvedReference | null>('fs_resolve_reference', {
    request: {
      sourceFile: request.sourceFile,
      specifier: request.specifier,
      symbol: request.symbol ?? null,
      kind: request.kind,
    },
  });
}

export async function watchDir(root: string): Promise<void> {
  return invoke<void>('fs_watch_dir', { root });
}

export async function unwatchDir(): Promise<void> {
  return invoke<void>('fs_unwatch');
}

export async function completeDirectories(
  input: string,
  limit = 20,
): Promise<DirectoryCompleteResponse> {
  return invoke<DirectoryCompleteResponse>('fs_complete_directories', {
    input,
    limit,
  });
}

export async function pickDirectory(
  initialDir?: string,
): Promise<string | null> {
  return invoke<string | null>('fs_pick_directory', {
    initialDir: initialDir?.trim() || null,
  });
}

export async function gitDiscoverRepos(cwds: string[]): Promise<GitRepoInfo[]> {
  return invoke<GitRepoInfo[]>('git_discover_repos', { cwds });
}

export async function gitRepoStatus(path: string): Promise<GitRepoStatusResponse | null> {
  return invoke<GitRepoStatusResponse | null>('git_repo_status', { path });
}

export async function gitFileDiff(
  repoRoot: string,
  relativePath: string,
): Promise<GitFileDiff> {
  return invoke<GitFileDiff>('git_file_diff', { repoRoot, relativePath });
}

export async function queryHistory(
  request: HistoryQueryRequest,
): Promise<HistoryQueryResponse> {
  return invoke<HistoryQueryResponse>('history_query', {
    request: {
      query: request.query,
      scope: request.scope,
      cwd: request.cwd ?? null,
      profileId: request.profileId ?? null,
      includeNativeShell: request.includeNativeShell,
      limit: request.limit ?? 100,
    },
  });
}

export async function recordHistory(
  request: HistoryRecordRequest,
): Promise<void> {
  return invoke<void>('history_record', {
    request: {
      command: request.command,
      cwd: request.cwd,
      profileId: request.profileId ?? null,
      exitCode: request.exitCode ?? null,
      maxEntries: request.maxEntries,
      ignoreSpacePrefixed: request.ignoreSpacePrefixed,
    },
  });
}

export async function toggleHistoryPin(
  command: string,
  cwd: string,
  profileId: string | null,
): Promise<boolean> {
  return invoke<boolean>('history_toggle_pin', {
    command,
    cwd,
    profileId,
  });
}

export async function deleteHistoryEntry(command: string): Promise<void> {
  return invoke<void>('history_delete', { command });
}

export async function clearHistory(keepPinned: boolean): Promise<number> {
  return invoke<number>('history_clear', { keepPinned });
}
