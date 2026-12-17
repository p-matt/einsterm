import type { CodeLanguageId } from './codeLanguages';

export type ReferenceKind = 'js' | 'rust' | 'python' | 'css' | 'local';

export interface CodeReferenceHit {
  from: number;
  to: number;
  specifier: string | null;
  symbol: string | null;
  kind: ReferenceKind;
}

interface WordSpan {
  from: number;
  to: number;
  word: string;
}

interface JsBindingSpan {
  from: number;
  to: number;
  localName: string;
  originalName: string | null;
}

interface JsImportBinding {
  specifier: string;
  originalName: string | null;
}

const IDENT_CHAR_RE = /[A-Za-z0-9_$]/;

function wordAtPos(docText: string, pos: number): WordSpan | null {
  if (pos < 0 || pos > docText.length) return null;

  let probe = pos;
  if (probe === docText.length || !IDENT_CHAR_RE.test(docText[probe] ?? '')) {
    if (probe > 0 && IDENT_CHAR_RE.test(docText[probe - 1] ?? '')) {
      probe -= 1;
    } else {
      return null;
    }
  }

  let from = probe;
  while (from > 0 && IDENT_CHAR_RE.test(docText[from - 1] ?? '')) {
    from -= 1;
  }
  let to = probe + 1;
  while (to < docText.length && IDENT_CHAR_RE.test(docText[to] ?? '')) {
    to += 1;
  }

  const word = docText.slice(from, to);
  if (!word || /^[0-9]/.test(word)) return null;
  return { from, to, word };
}

function lineNumberAtPos(docText: string, pos: number): number {
  let line = 1;
  const limit = Math.min(pos, docText.length);
  for (let i = 0; i < limit; i += 1) {
    if (docText[i] === '\n') line += 1;
  }
  return line;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isNavigableJsSpecifier(specifier: string): boolean {
  const s = specifier.trim();
  return (
    s.startsWith('./') ||
    s.startsWith('../') ||
    s.startsWith('@/') ||
    s.startsWith('~/') ||
    s.startsWith('#/') ||
    s === '.' ||
    s === '..'
  );
}

/**
 * Finds a local declaration line (1-based) for `symbol` inside `docText`.
 */
export function findLocalSymbolLine(
  docText: string,
  symbol: string,
  language: CodeLanguageId,
): number | null {
  const esc = escapeRegExp(symbol);
  let regexes: RegExp[] = [];

  if (
    language === 'javascript' ||
    language === 'typescript' ||
    language === 'jsx' ||
    language === 'tsx'
  ) {
    regexes = [
      new RegExp(
        `^\\s*(?:export\\s+(?:default\\s+)?)?(?:declare\\s+)?(?:async\\s+)?(?:function\\*?|class|interface|type|enum|const|let|var)\\s+${esc}\\b`,
      ),
    ];
  } else if (language === 'rust') {
    regexes = [
      new RegExp(
        `^\\s*(?:pub(?:\\s*\\([^)]*\\))?\\s+)?(?:async\\s+)?(?:unsafe\\s+)?(?:const\\s+)?(?:fn|struct|enum|trait|type|mod|const|static|macro_rules!)\\s+${esc}\\b`,
      ),
    ];
  } else if (language === 'python') {
    regexes = [
      new RegExp(`^\\s*(?:async\\s+)?(?:def|class)\\s+${esc}\\b`),
      new RegExp(`^\\s*${esc}\\s*(?::[^=]+)?=`),
    ];
  }

  if (regexes.length === 0) return null;

  const lines = docText.split(/\r?\n/);
  for (const re of regexes) {
    for (let i = 0; i < lines.length; i += 1) {
      if (re.test(lines[i])) {
        return i + 1;
      }
    }
  }
  return null;
}

function parseJsClauseBindings(clause: string, clauseOffset: number): JsBindingSpan[] {
  const spans: JsBindingSpan[] = [];

  // Strip leading `type` keyword in `import type ...` / `export type ...`.
  let cleanClause = clause;
  const typeLead = /^\s*type\s+(?=[\w{$*])/.exec(cleanClause);
  if (typeLead) {
    cleanClause = ' '.repeat(typeLead[0].length) + cleanClause.slice(typeLead[0].length);
  }

  const braceStart = cleanClause.indexOf('{');
  const braceEnd = braceStart >= 0 ? cleanClause.lastIndexOf('}') : -1;

  // Named bindings inside `{ ... }`
  if (braceStart >= 0 && braceEnd > braceStart) {
    const inner = cleanClause.slice(braceStart + 1, braceEnd);
    const innerOffset = clauseOffset + braceStart + 1;
    let cursor = 0;
    for (const part of inner.split(',')) {
      const partStart = inner.indexOf(part, cursor);
      cursor = partStart + part.length + 1;

      const trimmed = part.trim();
      if (!trimmed) continue;

      const aliasMatch = /^(?:type\s+)?([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(
        trimmed,
      );
      if (aliasMatch) {
        const orig = aliasMatch[1];
        const alias = aliasMatch[2];
        const leadPad = part.indexOf(trimmed);
        const origIdx = part.indexOf(orig, leadPad);
        const aliasIdx = part.lastIndexOf(alias);
        if (origIdx >= 0) {
          spans.push({
            from: innerOffset + origIdx,
            to: innerOffset + origIdx + orig.length,
            localName: alias,
            originalName: orig,
          });
        }
        if (aliasIdx >= 0 && aliasIdx !== origIdx) {
          spans.push({
            from: innerOffset + aliasIdx,
            to: innerOffset + aliasIdx + alias.length,
            localName: alias,
            originalName: orig,
          });
        }
        continue;
      }

      const singleMatch = /^(?:type\s+)?([A-Za-z_$][\w$]*)$/.exec(trimmed);
      if (singleMatch) {
        const name = singleMatch[1];
        const nameIdx = part.lastIndexOf(name);
        if (nameIdx >= 0) {
          spans.push({
            from: innerOffset + nameIdx,
            to: innerOffset + nameIdx + name.length,
            localName: name,
            originalName: name,
          });
        }
      }
    }
  }

  // Default or namespace prefix before `{` (or whole clause if no `{`)
  const prefix = braceStart >= 0 ? cleanClause.slice(0, braceStart) : cleanClause;
  const nsMatch = /\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(prefix);
  if (nsMatch) {
    const localName = nsMatch[1];
    const idx = prefix.indexOf(localName, nsMatch.index);
    if (idx >= 0) {
      spans.push({
        from: clauseOffset + idx,
        to: clauseOffset + idx + localName.length,
        localName,
        originalName: null,
      });
    }
  } else {
    const defMatch = /^\s*([A-Za-z_$][\w$]*)\s*(?:,|$)/.exec(prefix);
    if (defMatch) {
      const localName = defMatch[1];
      const idx = prefix.indexOf(localName);
      if (idx >= 0) {
        spans.push({
          from: clauseOffset + idx,
          to: clauseOffset + idx + localName.length,
          localName,
          originalName: localName,
        });
      }
    }
  }

  return spans;
}

function findJsReferenceAtPos(docText: string, pos: number): CodeReferenceHit | null {
  const importMap = new Map<string, JsImportBinding>();

  // 1. Scan `import ... from '...'` and `export ... from '...'` statements.
  const stmtRe = /\b(?:import|export)\s+([\s\S]*?)\bfrom\s*(['"])([^'"\r\n]+)\2/g;
  let match: RegExpExecArray | null;
  while ((match = stmtRe.exec(docText)) !== null) {
    const clause = match[1];
    const specifier = match[3];
    if (!isNavigableJsSpecifier(specifier)) continue;

    // Locate the quoted specifier range accurately inside the full match.
    const specQuoted = `${match[2]}${specifier}${match[2]}`;
    const specRelOffset = match[0].lastIndexOf(specQuoted);
    const specFrom = match.index + specRelOffset + 1;
    const specTo = specFrom + specifier.length;

    if (pos >= specFrom && pos <= specTo) {
      return { from: specFrom, to: specTo, specifier, symbol: null, kind: 'js' };
    }

    const clauseOffset = match.index + match[0].indexOf(clause);
    const bindings = parseJsClauseBindings(clause, clauseOffset);
    for (const b of bindings) {
      importMap.set(b.localName, { specifier, originalName: b.originalName });
      if (pos >= b.from && pos <= b.to) {
        return {
          from: b.from,
          to: b.to,
          specifier,
          symbol: b.originalName,
          kind: 'js',
        };
      }
    }
  }

  // 2. Scan side-effect imports (`import '...'`), dynamic `import('...')`, and `require('...')`.
  const directSpecRe = /(?:\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)(['"])([^'"\r\n]+)\1/g;
  while ((match = directSpecRe.exec(docText)) !== null) {
    const specifier = match[2];
    if (!isNavigableJsSpecifier(specifier)) continue;
    const specQuoted = `${match[1]}${specifier}${match[1]}`;
    const specRelOffset = match[0].lastIndexOf(specQuoted);
    const specFrom = match.index + specRelOffset + 1;
    const specTo = specFrom + specifier.length;
    if (pos >= specFrom && pos <= specTo) {
      return { from: specFrom, to: specTo, specifier, symbol: null, kind: 'js' };
    }
  }

  // 3. Check identifier under cursor against imported symbols or local declarations.
  const wordSpan = wordAtPos(docText, pos);
  if (!wordSpan) return null;

  const imported = importMap.get(wordSpan.word);
  if (imported) {
    return {
      from: wordSpan.from,
      to: wordSpan.to,
      specifier: imported.specifier,
      symbol: imported.originalName,
      kind: 'js',
    };
  }

  const localLine = findLocalSymbolLine(docText, wordSpan.word, 'typescript');
  if (localLine && localLine !== lineNumberAtPos(docText, pos)) {
    return {
      from: wordSpan.from,
      to: wordSpan.to,
      specifier: null,
      symbol: wordSpan.word,
      kind: 'local',
    };
  }

  return null;
}

function findRustReferenceAtPos(docText: string, pos: number): CodeReferenceHit | null {
  const rustImports = new Map<string, { specifier: string; symbol: string }>();

  // `mod foo;`
  const modRe = /^\s*(?:pub(?:\s*\([^)]*\))?\s+)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*;/gm;
  let m: RegExpExecArray | null;
  while ((m = modRe.exec(docText)) !== null) {
    const name = m[1];
    const from = m.index + m[0].lastIndexOf(name);
    const to = from + name.length;
    if (pos >= from && pos <= to) {
      return { from, to, specifier: name, symbol: null, kind: 'rust' };
    }
  }

  // `use (crate|super|self)::...;` (including `{ A, B }`)
  const useRe = /^\s*(?:pub(?:\s*\([^)]*\))?\s+)?use\s+((?:crate|super|self)(?:::[A-Za-z0-9_*]+)+(?:::\{[^}]+\})?)\s*;/gm;
  while ((m = useRe.exec(docText)) !== null) {
    const pathBody = m[1];
    const bodyOffset = m.index + m[0].indexOf(pathBody);

    const braceStart = pathBody.indexOf('{');
    if (braceStart >= 0) {
      const prefix = pathBody.slice(0, braceStart).replace(/::$/, '');
      const braceEnd = pathBody.lastIndexOf('}');
      if (braceEnd > braceStart) {
        const inner = pathBody.slice(braceStart + 1, braceEnd);
        const innerOffset = bodyOffset + braceStart + 1;
        let cursor = 0;
        for (const item of inner.split(',')) {
          const itemStart = inner.indexOf(item, cursor);
          cursor = itemStart + item.length + 1;
          const trimmed = item.trim();
          if (!trimmed || trimmed === '*') continue;
          const parts = trimmed.split(/\s+as\s+/);
          const origPath = parts[0].trim();
          const localAlias = (parts[1] ?? origPath.split('::').pop() ?? '').trim();
          const sym = origPath.split('::').pop()?.trim() ?? '';
          const fullSpec = origPath === 'self' ? prefix : `${prefix}::${origPath}`;
          if (localAlias && sym) {
            rustImports.set(localAlias, { specifier: fullSpec, symbol: sym });
          }

          const symIdx = item.indexOf(trimmed);
          const from = innerOffset + itemStart + symIdx;
          const to = from + trimmed.length;
          if (pos >= from && pos <= to && sym) {
            return { from, to, specifier: fullSpec, symbol: sym, kind: 'rust' };
          }
        }
      }
    } else {
      const leaf = pathBody.split('::').pop() ?? '';
      if (leaf && leaf !== '*') {
        rustImports.set(leaf, { specifier: pathBody, symbol: leaf });
      }
      if (pos >= bodyOffset && pos <= bodyOffset + pathBody.length) {
        const w = wordAtPos(docText, pos);
        if (w) {
          return {
            from: w.from,
            to: w.to,
            specifier: pathBody,
            symbol: w.word,
            kind: 'rust',
          };
        }
      }
    }
  }

  const wordSpan = wordAtPos(docText, pos);
  if (!wordSpan) return null;

  const imported = rustImports.get(wordSpan.word);
  if (imported) {
    return {
      from: wordSpan.from,
      to: wordSpan.to,
      specifier: imported.specifier,
      symbol: imported.symbol,
      kind: 'rust',
    };
  }

  const localLine = findLocalSymbolLine(docText, wordSpan.word, 'rust');
  if (localLine && localLine !== lineNumberAtPos(docText, pos)) {
    return {
      from: wordSpan.from,
      to: wordSpan.to,
      specifier: null,
      symbol: wordSpan.word,
      kind: 'local',
    };
  }

  return null;
}

function findPythonReferenceAtPos(docText: string, pos: number): CodeReferenceHit | null {
  const pyImports = new Map<string, { specifier: string; symbol: string }>();

  const fromRe = /^\s*from\s+(\.{1,3}[A-Za-z0-9_.]*|[A-Za-z_][A-Za-z0-9_.]*)\s+import\s+(\([^)]+\)|[^\r\n#]+)/gm;
  let m: RegExpExecArray | null;
  while ((m = fromRe.exec(docText)) !== null) {
    const specifier = m[1];
    const specFrom = m.index + m[0].indexOf(specifier);
    const specTo = specFrom + specifier.length;
    if (pos >= specFrom && pos <= specTo) {
      return { from: specFrom, to: specTo, specifier, symbol: null, kind: 'python' };
    }

    const listRaw = m[2];
    const listOffset = m.index + m[0].indexOf(listRaw);
    const stripped = listRaw.replace(/^\(|\)$/g, '');
    const stripPad = listRaw.startsWith('(') ? 1 : 0;
    let cursor = 0;
    for (const part of stripped.split(',')) {
      const partStart = stripped.indexOf(part, cursor);
      cursor = partStart + part.length + 1;
      const trimmed = part.trim();
      if (!trimmed || trimmed === '*') continue;
      const aliasParts = trimmed.split(/\s+as\s+/);
      const orig = aliasParts[0].trim();
      const localName = (aliasParts[1] ?? orig).trim();
      if (orig && localName) {
        pyImports.set(localName, { specifier, symbol: orig });
        const idx = part.indexOf(orig);
        if (idx >= 0) {
          const from = listOffset + stripPad + partStart + idx;
          const to = from + orig.length;
          if (pos >= from && pos <= to) {
            return { from, to, specifier, symbol: orig, kind: 'python' };
          }
        }
      }
    }
  }

  const wordSpan = wordAtPos(docText, pos);
  if (!wordSpan) return null;

  const imported = pyImports.get(wordSpan.word);
  if (imported) {
    return {
      from: wordSpan.from,
      to: wordSpan.to,
      specifier: imported.specifier,
      symbol: imported.symbol,
      kind: 'python',
    };
  }

  const localLine = findLocalSymbolLine(docText, wordSpan.word, 'python');
  if (localLine && localLine !== lineNumberAtPos(docText, pos)) {
    return {
      from: wordSpan.from,
      to: wordSpan.to,
      specifier: null,
      symbol: wordSpan.word,
      kind: 'local',
    };
  }

  return null;
}

function findCssReferenceAtPos(docText: string, pos: number): CodeReferenceHit | null {
  const cssImportRe = /@import\s+(?:url\(\s*)?(['"])([^'"\r\n]+)\1/g;
  let m: RegExpExecArray | null;
  while ((m = cssImportRe.exec(docText)) !== null) {
    const specifier = m[2];
    if (!specifier.startsWith('./') && !specifier.startsWith('../')) continue;
    const quoted = `${m[1]}${specifier}${m[1]}`;
    const rel = m[0].lastIndexOf(quoted);
    const from = m.index + rel + 1;
    const to = from + specifier.length;
    if (pos >= from && pos <= to) {
      return { from, to, specifier, symbol: null, kind: 'css' };
    }
  }
  return null;
}

/**
 * Inspects `docText` at character offset `pos` for a navigable import path, imported symbol, or local declaration.
 */
export function findReferenceAtPos(
  docText: string,
  pos: number,
  language: CodeLanguageId,
): CodeReferenceHit | null {
  switch (language) {
    case 'javascript':
    case 'typescript':
    case 'jsx':
    case 'tsx':
      return findJsReferenceAtPos(docText, pos);
    case 'rust':
      return findRustReferenceAtPos(docText, pos);
    case 'python':
      return findPythonReferenceAtPos(docText, pos);
    case 'css':
      return findCssReferenceAtPos(docText, pos);
    default:
      return null;
  }
}
