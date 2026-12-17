import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { rust } from '@codemirror/lang-rust';
import { yaml } from '@codemirror/lang-yaml';
import type { Extension } from '@codemirror/state';

export type CodeLanguageId =
  | 'plaintext'
  | 'typescript'
  | 'tsx'
  | 'javascript'
  | 'jsx'
  | 'rust'
  | 'json'
  | 'markdown'
  | 'css'
  | 'html'
  | 'python'
  | 'yaml';

export interface CodeLanguageOption {
  id: CodeLanguageId;
  label: string;
}

export const CODE_LANGUAGES: CodeLanguageOption[] = [
  { id: 'plaintext', label: 'Plain Text' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'tsx', label: 'TSX' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'jsx', label: 'JSX' },
  { id: 'rust', label: 'Rust' },
  { id: 'json', label: 'JSON' },
  { id: 'markdown', label: 'Markdown' },
  { id: 'css', label: 'CSS' },
  { id: 'html', label: 'HTML' },
  { id: 'python', label: 'Python' },
  { id: 'yaml', label: 'YAML' },
];

export function getLanguageLabel(id: CodeLanguageId): string {
  return CODE_LANGUAGES.find((lang) => lang.id === id)?.label ?? 'Plain Text';
}

export function detectLanguageId(fileNameOrPath: string): CodeLanguageId {
  const lower = fileNameOrPath.toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  if (dotIdx === -1) return 'plaintext';

  const ext = lower.slice(dotIdx + 1);
  switch (ext) {
    case 'ts':
    case 'mts':
    case 'cts':
      return 'typescript';
    case 'tsx':
      return 'tsx';
    case 'js':
    case 'mjs':
    case 'cjs':
      return 'javascript';
    case 'jsx':
      return 'jsx';
    case 'rs':
      return 'rust';
    case 'json':
    case 'jsonc':
      return 'json';
    case 'md':
    case 'mdx':
      return 'markdown';
    case 'css':
    case 'scss':
      return 'css';
    case 'html':
    case 'htm':
      return 'html';
    case 'py':
      return 'python';
    case 'yml':
    case 'yaml':
      return 'yaml';
    default:
      return 'plaintext';
  }
}

export function getLanguageExtension(id: CodeLanguageId): Extension {
  switch (id) {
    case 'typescript':
      return javascript({ typescript: true, jsx: false });
    case 'tsx':
      return javascript({ typescript: true, jsx: true });
    case 'javascript':
      return javascript({ typescript: false, jsx: false });
    case 'jsx':
      return javascript({ typescript: false, jsx: true });
    case 'rust':
      return rust();
    case 'json':
      return json();
    case 'markdown':
      return markdown();
    case 'css':
      return css();
    case 'html':
      return html();
    case 'python':
      return python();
    case 'yaml':
      return yaml();
    case 'plaintext':
    default:
      return [];
  }
}
