export const IS_MAC =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

export const MOD_LABEL = IS_MAC ? '⌘' : 'Ctrl+';

/** Writes text to the OS clipboard with a hidden-textarea fallback. */
export async function writeClipboardText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback.
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

/** Reads plain text from the OS clipboard, returning null if unavailable. */
export async function readClipboardText(): Promise<string | null> {
  try {
    if (navigator.clipboard?.readText) {
      return await navigator.clipboard.readText();
    }
  } catch {
    // Clipboard read permission denied or unsupported.
  }
  return null;
}

/** Replaces the current selection inside a standard input or textarea while keeping React state synced. */
export function replaceInputSelection(
  el: HTMLInputElement | HTMLTextAreaElement,
  replacement: string,
): void {
  el.focus();

  const command = replacement.length === 0 ? 'delete' : 'insertText';
  const prevValue = el.value;
  try {
    const applied =
      replacement.length === 0
        ? document.execCommand(command)
        : document.execCommand(command, false, replacement);
    if (applied && el.value !== prevValue) {
      return;
    }
  } catch {
    // Fall through to prototype-setter fallback.
  }

  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? start;
  const nextValue = el.value.slice(0, start) + replacement + el.value.slice(end);

  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) {
    setter.call(el, nextValue);
  } else {
    el.value = nextValue;
  }

  const nextCursor = start + replacement.length;
  el.setSelectionRange(nextCursor, nextCursor);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
