export type FindEventDetail =
  | { scope: 'terminal'; terminalId: string }
  | { scope: 'right-sidebar' }
  | { scope: 'left-sidebar' };

const FIND_EVENT_NAME = 'einsterm:find';

export function dispatchFindEvent(detail: FindEventDetail): void {
  window.dispatchEvent(new CustomEvent<FindEventDetail>(FIND_EVENT_NAME, { detail }));
}

export function onFindEvent(
  handler: (detail: FindEventDetail) => void,
): () => void {
  const listener = (event: Event) => {
    const custom = event as CustomEvent<FindEventDetail>;
    if (custom.detail) {
      handler(custom.detail);
    }
  };
  window.addEventListener(FIND_EVENT_NAME, listener);
  return () => window.removeEventListener(FIND_EVENT_NAME, listener);
}
