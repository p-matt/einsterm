import type { EditorState } from '@codemirror/state';

export interface CachedEditorSession {
  state: EditorState;
  scrollTop: number;
  scrollLeft: number;
  lastHighlightTick?: number;
}

const normalizeSessionKey = (path: string): string =>
  path.replace(/\\/g, '/').toLowerCase();

const sessionCache = new Map<string, CachedEditorSession>();

export function getEditorSession(path: string): CachedEditorSession | undefined {
  return sessionCache.get(normalizeSessionKey(path));
}

export function saveEditorSession(path: string, session: CachedEditorSession): void {
  sessionCache.set(normalizeSessionKey(path), session);
}

export function deleteEditorSession(path: string): void {
  sessionCache.delete(normalizeSessionKey(path));
}
