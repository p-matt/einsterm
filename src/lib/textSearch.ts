export interface TextMatchRange {
  from: number;
  to: number;
}

export interface TextSearchResult {
  matches: TextMatchRange[];
  error: string | null;
}

export interface TextSearchOptions {
  caseSensitive: boolean;
  useRegex: boolean;
  maxMatches?: number;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Finds non-overlapping match ranges inside `text` without throwing on invalid user regexes.
 */
export function findTextMatches(
  text: string,
  query: string,
  options: TextSearchOptions,
): TextSearchResult {
  if (!query) {
    return { matches: [], error: null };
  }

  const maxMatches = options.maxMatches ?? 5000;
  const pattern = options.useRegex ? query : escapeRegExp(query);
  const flags = options.caseSensitive ? 'g' : 'gi';

  let regex: RegExp;
  try {
    regex = new RegExp(pattern, flags);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Invalid regex';
    return { matches: [], error: message };
  }

  const matches: TextMatchRange[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match[0].length === 0) {
      regex.lastIndex += 1;
      if (regex.lastIndex > text.length) break;
      continue;
    }
    matches.push({
      from: match.index,
      to: match.index + match[0].length,
    });
    if (matches.length >= maxMatches) break;
  }

  return { matches, error: null };
}
