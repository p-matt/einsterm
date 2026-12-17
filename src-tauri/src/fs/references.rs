use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use regex::Regex;
use serde::{Deserialize, Serialize};

use super::MAX_FILE_SIZE_BYTES;

/// Request payload for resolving an import or symbol reference from an open file.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolveReferenceRequest {
    pub source_file: String,
    pub specifier: String,
    pub symbol: Option<String>,
    pub kind: String,
}

/// Resolved target file path and optional 1-based declaration line number.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedReference {
    pub path: String,
    pub line_number: Option<usize>,
}

const JS_EXTENSIONS: &[&str] = &[
    ".ts", ".tsx", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".json", ".css",
];

const JS_INDEX_FILES: &[&str] = &[
    "index.ts",
    "index.tsx",
    "index.js",
    "index.jsx",
    "index.d.ts",
    "index.mts",
    "index.cjs",
];

fn strip_verbatim_prefix(path: &Path) -> String {
    let raw = path.to_string_lossy();
    #[cfg(target_os = "windows")]
    {
        if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{rest}");
        }
        if let Some(rest) = raw.strip_prefix(r"\\?\") {
            return rest.to_string();
        }
    }
    raw.into_owned()
}

fn canonical_file_string(path: &Path) -> String {
    match fs::canonicalize(path) {
        Ok(canon) => strip_verbatim_prefix(&canon),
        Err(_) => strip_verbatim_prefix(path),
    }
}

fn find_ancestor_with_file(start_dir: &Path, filenames: &[&str], max_depth: usize) -> Option<PathBuf> {
    let mut current = Some(start_dir);
    for _ in 0..=max_depth {
        let dir = current?;
        for name in filenames {
            if dir.join(name).is_file() {
                return Some(dir.to_path_buf());
            }
        }
        current = dir.parent();
    }
    None
}

fn strip_jsonc_comments(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let chars: Vec<char> = input.chars().collect();
    let len = chars.len();
    let mut i = 0;
    let mut in_string = false;
    let mut escaped = false;

    while i < len {
        let c = chars[i];
        if in_string {
            out.push(c);
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                in_string = false;
            }
            i += 1;
            continue;
        }

        if c == '"' {
            in_string = true;
            out.push(c);
            i += 1;
            continue;
        }

        if c == '/' && i + 1 < len && chars[i + 1] == '/' {
            i += 2;
            while i < len && chars[i] != '\n' {
                i += 1;
            }
            continue;
        }

        if c == '/' && i + 1 < len && chars[i + 1] == '*' {
            i += 2;
            while i + 1 < len && !(chars[i] == '*' && chars[i + 1] == '/') {
                if chars[i] == '\n' {
                    out.push('\n');
                }
                i += 1;
            }
            i = (i + 2).min(len);
            continue;
        }

        out.push(c);
        i += 1;
    }

    out
}

fn strip_jsonc_trailing_commas(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let len = chars.len();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    let mut in_string = false;
    let mut escaped = false;

    while i < len {
        let c = chars[i];
        if in_string {
            out.push(c);
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                in_string = false;
            }
            i += 1;
            continue;
        }

        if c == '"' {
            in_string = true;
            out.push(c);
            i += 1;
            continue;
        }

        if c == ',' {
            let mut j = i + 1;
            while j < len && chars[j].is_whitespace() {
                j += 1;
            }
            if j < len && (chars[j] == '}' || chars[j] == ']') {
                i += 1;
                continue;
            }
        }

        out.push(c);
        i += 1;
    }

    out
}

fn parse_jsonc_file(path: &Path) -> Option<serde_json::Value> {
    let raw = fs::read_to_string(path).ok()?;
    let without_comments = strip_jsonc_comments(&raw);
    let cleaned = strip_jsonc_trailing_commas(&without_comments);
    serde_json::from_str(&cleaned).ok()
}

fn probe_js_file(base: &Path) -> Option<PathBuf> {
    if base.is_file() {
        return Some(base.to_path_buf());
    }

    // TypeScript ESM convention: import './foo.js' -> './foo.ts' or './foo.tsx'.
    if let Some(ext) = base.extension().and_then(|e| e.to_str()) {
        let stem = base.with_extension("");
        let remapped: &[&str] = match ext {
            "js" => &["ts", "tsx"],
            "jsx" => &["tsx", "ts"],
            "mjs" => &["mts", "ts"],
            "cjs" => &["cts", "ts"],
            _ => &[],
        };
        for alt in remapped {
            let candidate = stem.with_extension(alt);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    let base_str = base.to_string_lossy();
    for ext in JS_EXTENSIONS {
        let candidate = PathBuf::from(format!("{base_str}{ext}"));
        if candidate.is_file() {
            return Some(candidate);
        }
    }

    if base.is_dir() {
        for idx in JS_INDEX_FILES {
            let candidate = base.join(idx);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    None
}

fn match_tsconfig_pattern(pattern: &str, specifier: &str) -> Option<String> {
    if let Some((prefix, suffix)) = pattern.split_once('*') {
        if specifier.starts_with(prefix) && specifier.ends_with(suffix) && specifier.len() >= prefix.len() + suffix.len() {
            let wildcard = &specifier[prefix.len()..specifier.len() - suffix.len()];
            return Some(wildcard.to_string());
        }
    } else if pattern == specifier {
        return Some(String::new());
    }
    None
}

struct TsConfigOptions {
    base_dir: Option<PathBuf>,
    paths: Vec<(String, Vec<String>)>,
}

fn load_tsconfig_options(config_path: &Path, depth: usize, visited: &mut HashSet<PathBuf>) -> Option<TsConfigOptions> {
    if depth > 4 {
        return None;
    }
    let canon = fs::canonicalize(config_path).unwrap_or_else(|_| config_path.to_path_buf());
    if !visited.insert(canon) {
        return None;
    }

    let parsed = parse_jsonc_file(config_path)?;
    let config_dir = config_path.parent()?;

    let mut inherited = None;
    if let Some(extends_val) = parsed.get("extends").and_then(|v| v.as_str()) {
        let trimmed = extends_val.trim();
        if trimmed.starts_with('.') {
            let candidate = config_dir.join(trimmed);
            let ext_path = if candidate.is_file() {
                Some(candidate)
            } else {
                let with_json = candidate.with_extension("json");
                with_json.is_file().then_some(with_json)
            };
            if let Some(path) = ext_path {
                inherited = load_tsconfig_options(&path, depth + 1, visited);
            }
        }
    }

    let mut base_dir = inherited.as_ref().and_then(|opt| opt.base_dir.clone());
    let mut paths = inherited.map(|opt| opt.paths).unwrap_or_default();

    if let Some(compiler_options) = parsed.get("compilerOptions") {
        if let Some(raw_base) = compiler_options.get("baseUrl").and_then(|v| v.as_str()) {
            base_dir = Some(config_dir.join(raw_base));
        }
        if let Some(paths_obj) = compiler_options.get("paths").and_then(|v| v.as_object()) {
            let mut own_paths = Vec::new();
            for (pattern, targets) in paths_obj {
                let Some(target_arr) = targets.as_array() else {
                    continue;
                };
                let target_list: Vec<String> = target_arr
                    .iter()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .collect();
                if !target_list.is_empty() {
                    own_paths.push((pattern.clone(), target_list));
                }
            }
            if !own_paths.is_empty() {
                paths = own_paths;
            }
        }
    }

    Some(TsConfigOptions { base_dir, paths })
}

fn resolve_via_tsconfig_file(
    config_path: &Path,
    specifier: &str,
    ref_depth: usize,
    visited: &mut HashSet<PathBuf>,
) -> Option<PathBuf> {
    let mut ext_visited = HashSet::new();
    let options = load_tsconfig_options(config_path, 0, &mut ext_visited)?;
    let config_dir = config_path.parent()?;
    let effective_base = options
        .base_dir
        .clone()
        .unwrap_or_else(|| config_dir.to_path_buf());

    for (pattern, target_list) in &options.paths {
        let Some(wildcard) = match_tsconfig_pattern(pattern, specifier) else {
            continue;
        };
        for target_tpl in target_list {
            let replaced = target_tpl.replace('*', &wildcard);
            if let Some(found) = probe_js_file(&effective_base.join(replaced)) {
                return Some(found);
            }
        }
    }

    if let Some(base_dir) = &options.base_dir
        && let Some(found) = probe_js_file(&base_dir.join(specifier))
    {
        return Some(found);
    }

    if ref_depth < 2
        && let Some(parsed) = parse_jsonc_file(config_path)
        && let Some(refs) = parsed.get("references").and_then(|v| v.as_array())
    {
        for r in refs {
            let Some(ref_str) = r.get("path").and_then(|v| v.as_str()) else {
                continue;
            };
            let candidate = config_dir.join(ref_str);
            let ref_file = if candidate.is_file() {
                Some(candidate)
            } else if candidate.is_dir() {
                let joined = candidate.join("tsconfig.json");
                joined.is_file().then_some(joined)
            } else {
                let with_json = candidate.with_extension("json");
                with_json.is_file().then_some(with_json)
            };
            let Some(ref_path) = ref_file else {
                continue;
            };
            let canon = fs::canonicalize(&ref_path).unwrap_or_else(|_| ref_path.clone());
            if !visited.insert(canon) {
                continue;
            }
            if let Some(found) = resolve_via_tsconfig_file(&ref_path, specifier, ref_depth + 1, visited) {
                return Some(found);
            }
        }
    }

    None
}

fn resolve_via_tsconfig(config_dir: &Path, specifier: &str) -> Option<PathBuf> {
    let config_path = ["tsconfig.json", "jsconfig.json"]
        .into_iter()
        .map(|name| config_dir.join(name))
        .find(|p| p.is_file())?;

    let mut visited = HashSet::new();
    let canon = fs::canonicalize(&config_path).unwrap_or_else(|_| config_path.clone());
    visited.insert(canon);
    resolve_via_tsconfig_file(&config_path, specifier, 0, &mut visited)
}

fn resolve_js_specifier(source_dir: &Path, specifier: &str) -> Option<PathBuf> {
    let trimmed = specifier.trim();
    if trimmed.is_empty() {
        return None;
    }

    if trimmed.starts_with("./") || trimmed.starts_with("../") || trimmed == "." || trimmed == ".." {
        return probe_js_file(&source_dir.join(trimmed));
    }

    if let Some(config_dir) = find_ancestor_with_file(source_dir, &["tsconfig.json", "jsconfig.json"], 8)
        && let Some(found) = resolve_via_tsconfig(&config_dir, trimmed)
    {
        return Some(found);
    }

    // Common `@/` / `~/` -> `<project>/src/` fallback when no tsconfig paths match.
    if let Some(rest) = trimmed.strip_prefix("@/").or_else(|| trimmed.strip_prefix("~/"))
        && let Some(proj_dir) = find_ancestor_with_file(source_dir, &["package.json", "tsconfig.json", "jsconfig.json"], 8)
    {
        if let Some(found) = probe_js_file(&proj_dir.join("src").join(rest)) {
            return Some(found);
        }
        if let Some(found) = probe_js_file(&proj_dir.join(rest)) {
            return Some(found);
        }
    }

    None
}

fn probe_rust_module(base: &Path) -> Option<PathBuf> {
    let as_rs = base.with_extension("rs");
    if as_rs.is_file() {
        return Some(as_rs);
    }
    let as_mod = base.join("mod.rs");
    if as_mod.is_file() {
        return Some(as_mod);
    }
    None
}

fn resolve_rust_specifier(source_file: &Path, source_dir: &Path, specifier: &str) -> Option<PathBuf> {
    let clean = specifier.trim().trim_start_matches("::");
    if clean.is_empty() {
        return None;
    }

    let segments: Vec<&str> = clean.split("::").filter(|s| !s.is_empty()).collect();
    if segments.is_empty() {
        return None;
    }

    let crate_root = find_ancestor_with_file(source_dir, &["Cargo.toml"], 8);
    let src_root = crate_root.as_ref().map(|r| r.join("src"));

    let (base_dir, rel_segments): (PathBuf, &[&str]) = match segments[0] {
        "crate" => (src_root.clone()?, &segments[1..]),
        "self" => (source_dir.to_path_buf(), &segments[1..]),
        "super" => {
            let is_mod_rs = source_file
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n == "mod.rs" || n == "lib.rs" || n == "main.rs");
            let mut cur = source_dir.to_path_buf();
            let mut idx = 0;
            while idx < segments.len() && segments[idx] == "super" {
                if idx > 0 || is_mod_rs {
                    cur = cur.parent()?.to_path_buf();
                }
                idx += 1;
            }
            (cur, &segments[idx..])
        }
        _ => {
            // Bare module name (e.g. `mod foo;` or `use fs::FsWatcher;` inside the current crate/module).
            let stem = source_file.file_stem().and_then(|s| s.to_str()).unwrap_or("");
            let is_mod_root = matches!(stem, "mod" | "lib" | "main");
            let mod_dir = if is_mod_root {
                source_dir.to_path_buf()
            } else {
                source_dir.join(stem)
            };
            if segments.len() == 1 {
                if let Some(found) = probe_rust_module(&mod_dir.join(segments[0])) {
                    return Some(found);
                }
                return probe_rust_module(&source_dir.join(segments[0]));
            }
            let base = if mod_dir.join(segments[0]).exists() || probe_rust_module(&mod_dir.join(segments[0])).is_some() {
                mod_dir
            } else if source_dir.join(segments[0]).exists() || probe_rust_module(&source_dir.join(segments[0])).is_some() {
                source_dir.to_path_buf()
            } else {
                src_root.clone()?
            };
            (base, &segments[..])
        }
    };

    if rel_segments.is_empty() {
        return [
            base_dir.join("lib.rs"),
            base_dir.join("mod.rs"),
            base_dir.join("main.rs"),
            base_dir.with_extension("rs"),
        ]
        .into_iter()
        .find(|candidate| candidate.is_file());
    }

    // Walk backwards from full module path to prefix (e.g. `crate::foo::MyEnum::Variant` -> `foo.rs`).
    for end_idx in (1..=rel_segments.len()).rev() {
        let mut candidate = base_dir.clone();
        for seg in &rel_segments[..end_idx] {
            candidate.push(seg);
        }
        if let Some(found) = probe_rust_module(&candidate) {
            return Some(found);
        }
    }

    // Fallback when symbol is declared in the resolved base directory module (`super::SYM`, `crate::SYM`, etc.).
    [
        base_dir.join("mod.rs"),
        base_dir.with_extension("rs"),
        base_dir.join("lib.rs"),
        base_dir.join("main.rs"),
    ]
    .into_iter()
    .find(|candidate| candidate.is_file())
}

fn probe_python_module(base: &Path) -> Option<PathBuf> {
    let as_py = base.with_extension("py");
    if as_py.is_file() {
        return Some(as_py);
    }
    let as_init = base.join("__init__.py");
    if as_init.is_file() {
        return Some(as_init);
    }
    None
}

fn resolve_python_specifier(source_dir: &Path, specifier: &str) -> Option<PathBuf> {
    let trimmed = specifier.trim();
    if trimmed.is_empty() {
        return None;
    }

    let leading_dots = trimmed.chars().take_while(|&c| c == '.').count();
    if leading_dots > 0 {
        let mut base = source_dir.to_path_buf();
        for _ in 1..leading_dots {
            base = base.parent()?.to_path_buf();
        }
        let rest = &trimmed[leading_dots..];
        if rest.is_empty() {
            let init = base.join("__init__.py");
            return init.is_file().then_some(init);
        }
        for seg in rest.split('.').filter(|s| !s.is_empty()) {
            base.push(seg);
        }
        return probe_python_module(&base);
    }

    let mut candidate = source_dir.to_path_buf();
    for seg in trimmed.split('.').filter(|s| !s.is_empty()) {
        candidate.push(seg);
    }
    if let Some(found) = probe_python_module(&candidate) {
        return Some(found);
    }

    if let Some(root) = find_ancestor_with_file(source_dir, &["pyproject.toml", "setup.py", ".git"], 6) {
        let mut from_root = root.clone();
        for seg in trimmed.split('.').filter(|s| !s.is_empty()) {
            from_root.push(seg);
        }
        if let Some(found) = probe_python_module(&from_root) {
            return Some(found);
        }
        let mut from_src = root.join("src");
        for seg in trimmed.split('.').filter(|s| !s.is_empty()) {
            from_src.push(seg);
        }
        if let Some(found) = probe_python_module(&from_src) {
            return Some(found);
        }
    }

    None
}

fn resolve_css_specifier(source_dir: &Path, specifier: &str) -> Option<PathBuf> {
    let trimmed = specifier.trim();
    if trimmed.is_empty() {
        return None;
    }
    let target = source_dir.join(trimmed);
    if target.is_file() {
        return Some(target);
    }
    let with_ext = target.with_extension("css");
    with_ext.is_file().then_some(with_ext)
}

fn find_symbol_line(path: &Path, symbol: &str, kind: &str) -> Option<usize> {
    let trimmed = symbol.trim();
    if trimmed.is_empty() {
        return None;
    }

    let meta = fs::metadata(path).ok()?;
    if meta.len() > MAX_FILE_SIZE_BYTES {
        return None;
    }

    let content = fs::read_to_string(path).ok()?;
    let escaped = regex::escape(trimmed);

    let patterns: Vec<String> = match kind {
        "js" => vec![
            format!(
                r"^\s*export\s+(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:function\*?|class|interface|type|enum|const|let|var)\s+{escaped}\b"
            ),
            format!(
                r"^\s*(?:declare\s+)?(?:async\s+)?(?:function\*?|class|interface|type|enum|const|let|var)\s+{escaped}\b"
            ),
            format!(r"^\s*export\s+default\s+{escaped}\s*;?\s*$"),
            format!(r"^\s*export\s+(?:type\s+)?\{{[^}}]*\b{escaped}\b[^}}]*\}}\s*;?\s*$"),
        ],
        "rust" => vec![
            format!(
                r"^\s*(?:pub(?:\s*\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(?:const\s+)?(?:fn|struct|enum|trait|type|mod|const|static|macro_rules!)\s+{escaped}\b"
            ),
        ],
        "python" => vec![
            format!(r"^\s*(?:async\s+)?(?:def|class)\s+{escaped}\b"),
            format!(r"^\s*{escaped}\s*(?::[^=]+)?="),
        ],
        _ => Vec::new(),
    };

    for pat in patterns {
        let Ok(re) = Regex::new(&pat) else {
            continue;
        };
        for (idx, line) in content.lines().enumerate() {
            if re.is_match(line) {
                return Some(idx + 1);
            }
        }
    }

    None
}

fn find_default_export_line(path: &Path) -> Option<usize> {
    let meta = fs::metadata(path).ok()?;
    if meta.len() > MAX_FILE_SIZE_BYTES {
        return None;
    }
    let content = fs::read_to_string(path).ok()?;
    let re = Regex::new(r"^\s*export\s+default\b").ok()?;
    for (idx, line) in content.lines().enumerate() {
        if re.is_match(line) {
            return Some(idx + 1);
        }
    }
    None
}

fn follow_js_reexport(
    file_path: &Path,
    symbol: &str,
    depth: usize,
    visited: &mut HashSet<PathBuf>,
) -> Option<(PathBuf, Option<usize>)> {
    if depth > 3 {
        return None;
    }
    let canon = fs::canonicalize(file_path).unwrap_or_else(|_| file_path.to_path_buf());
    if !visited.insert(canon) {
        return None;
    }

    if let Some(line) = find_symbol_line(file_path, symbol, "js") {
        return Some((file_path.to_path_buf(), Some(line)));
    }

    let meta = fs::metadata(file_path).ok()?;
    if meta.len() > MAX_FILE_SIZE_BYTES {
        return None;
    }
    let content = fs::read_to_string(file_path).ok()?;
    let file_dir = file_path.parent()?;

    // 1. Named re-exports: `export [type] { Foo, Bar as Baz } from './mod'`
    let named_re = Regex::new(
        r#"(?m)^[ \t]*export\s+(?:type\s+)?\{([^}]+)\}\s+from\s+['"]([^'"\r\n]+)['"]"#,
    )
    .ok()?;
    for cap in named_re.captures_iter(&content) {
        let clause = &cap[1];
        let spec = &cap[2];
        for item in clause.split(',') {
            let trimmed = item.trim().trim_start_matches("type").trim();
            if trimmed.is_empty() {
                continue;
            }
            let (orig, exported) = if let Some((lhs, rhs)) = trimmed.split_once(" as ") {
                (lhs.trim(), rhs.trim())
            } else {
                (trimmed, trimmed)
            };
            if exported == symbol
                && let Some(next_file) = resolve_js_specifier(file_dir, spec)
            {
                if orig == "default" {
                    return Some((next_file.clone(), find_default_export_line(&next_file)));
                }
                if let Some(res) = follow_js_reexport(&next_file, orig, depth + 1, visited) {
                    return Some(res);
                }
                return Some((next_file, None));
            }
        }
    }

    // 2. Wildcard re-exports: `export * from './mod'`
    let star_re = Regex::new(r#"(?m)^[ \t]*export\s+\*\s+from\s+['"]([^'"\r\n]+)['"]"#).ok()?;
    for cap in star_re.captures_iter(&content) {
        let spec = &cap[1];
        if let Some(next_file) = resolve_js_specifier(file_dir, spec)
            && let Some(res) = follow_js_reexport(&next_file, symbol, depth + 1, visited)
        {
            return Some(res);
        }
    }

    None
}

/// Resolves an import specifier and optional symbol from `source_file` to an absolute path and declaration line.
pub fn resolve_reference(req: &ResolveReferenceRequest) -> Result<Option<ResolvedReference>, String> {
    let source_path = PathBuf::from(&req.source_file);
    let Some(source_dir) = source_path.parent() else {
        return Ok(None);
    };

    let target = match req.kind.as_str() {
        "js" => resolve_js_specifier(source_dir, &req.specifier),
        "rust" => resolve_rust_specifier(&source_path, source_dir, &req.specifier),
        "python" => resolve_python_specifier(source_dir, &req.specifier),
        "css" => resolve_css_specifier(source_dir, &req.specifier),
        _ => None,
    };

    let Some(target_path) = target else {
        return Ok(None);
    };

    if req.kind == "js"
        && let Some(sym) = req.symbol.as_deref()
    {
        let mut visited = HashSet::new();
        if let Some((resolved_path, line_number)) =
            follow_js_reexport(&target_path, sym, 0, &mut visited)
        {
            return Ok(Some(ResolvedReference {
                path: canonical_file_string(&resolved_path),
                line_number,
            }));
        }
    }

    let line_number = req
        .symbol
        .as_deref()
        .and_then(|sym| find_symbol_line(&target_path, sym, &req.kind));

    Ok(Some(ResolvedReference {
        path: canonical_file_string(&target_path),
        line_number,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn make_temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("einsterm-ref-{label}-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("temp dir should be created");
        dir
    }

    #[test]
    fn resolves_relative_ts_import_and_symbol_line() {
        let dir = make_temp_dir("ts-rel");
        let src = dir.join("src").join("components");
        let lib = dir.join("src").join("lib");
        fs::create_dir_all(&src).unwrap();
        fs::create_dir_all(&lib).unwrap();

        let source_file = src.join("App.tsx");
        let themes_file = lib.join("themes.ts");
        fs::write(&source_file, "import type { ThemeDefinition } from '../lib/themes';").unwrap();
        fs::write(
            &themes_file,
            "import type { ITheme } from '@xterm/xterm';\n\nexport interface ThemeDefinition {\n  id: string;\n}\n",
        )
        .unwrap();

        let resolved = resolve_reference(&ResolveReferenceRequest {
            source_file: source_file.display().to_string(),
            specifier: "../lib/themes".to_string(),
            symbol: Some("ThemeDefinition".to_string()),
            kind: "js".to_string(),
        })
        .unwrap()
        .expect("reference should resolve");

        assert_eq!(resolved.path, canonical_file_string(&themes_file));
        assert_eq!(resolved.line_number, Some(3));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolves_directory_index_and_esm_js_to_ts() {
        let dir = make_temp_dir("ts-index-esm");
        let ui_dir = dir.join("ui");
        fs::create_dir_all(&ui_dir).unwrap();

        let source_file = dir.join("main.ts");
        let index_file = ui_dir.join("index.tsx");
        let helper_file = dir.join("helper.ts");
        fs::write(&source_file, "").unwrap();
        fs::write(&index_file, "export function Button() { return null; }\n").unwrap();
        fs::write(&helper_file, "export const answer = 42;\n").unwrap();

        let idx_res = resolve_reference(&ResolveReferenceRequest {
            source_file: source_file.display().to_string(),
            specifier: "./ui".to_string(),
            symbol: Some("Button".to_string()),
            kind: "js".to_string(),
        })
        .unwrap()
        .expect("index.tsx should resolve");
        assert_eq!(idx_res.path, canonical_file_string(&index_file));
        assert_eq!(idx_res.line_number, Some(1));

        let esm_res = resolve_reference(&ResolveReferenceRequest {
            source_file: source_file.display().to_string(),
            specifier: "./helper.js".to_string(),
            symbol: Some("answer".to_string()),
            kind: "js".to_string(),
        })
        .unwrap()
        .expect("./helper.js should remap to helper.ts");
        assert_eq!(esm_res.path, canonical_file_string(&helper_file));
        assert_eq!(esm_res.line_number, Some(1));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolves_tsconfig_alias_with_comments() {
        let dir = make_temp_dir("tsconfig");
        let lib = dir.join("src").join("utils");
        let app = dir.join("src").join("pages");
        fs::create_dir_all(&lib).unwrap();
        fs::create_dir_all(&app).unwrap();

        fs::write(
            dir.join("tsconfig.json"),
            r#"{
              // Line comment with https://example.com
              "compilerOptions": {
                /* Block comment */
                "baseUrl": ".",
                "paths": {
                  "@/*": ["src/*"]
                }
              }
            }"#,
        )
        .unwrap();

        let source_file = app.join("Home.tsx");
        let target_file = lib.join("format.ts");
        fs::write(&source_file, "").unwrap();
        fs::write(&target_file, "export const formatDate = () => '';\n").unwrap();

        let res = resolve_reference(&ResolveReferenceRequest {
            source_file: source_file.display().to_string(),
            specifier: "@/utils/format".to_string(),
            symbol: Some("formatDate".to_string()),
            kind: "js".to_string(),
        })
        .unwrap()
        .expect("tsconfig alias should resolve");
        assert_eq!(res.path, canonical_file_string(&target_file));
        assert_eq!(res.line_number, Some(1));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolves_rust_crate_module_and_symbol() {
        let dir = make_temp_dir("rust");
        let src = dir.join("src");
        let fs_mod = src.join("fs");
        fs::create_dir_all(&fs_mod).unwrap();

        fs::write(dir.join("Cargo.toml"), "[package]\nname = \"demo\"\n").unwrap();
        let main_rs = src.join("main.rs");
        let mod_rs = fs_mod.join("mod.rs");
        fs::write(&main_rs, "use crate::fs::FsWatcher;\n").unwrap();
        fs::write(&mod_rs, "use std::sync::Arc;\n\npub struct FsWatcher {\n    flag: bool,\n}\n").unwrap();

        let res = resolve_reference(&ResolveReferenceRequest {
            source_file: main_rs.display().to_string(),
            specifier: "crate::fs::FsWatcher".to_string(),
            symbol: Some("FsWatcher".to_string()),
            kind: "rust".to_string(),
        })
        .unwrap()
        .expect("rust crate::fs::FsWatcher should resolve");

        assert_eq!(res.path, canonical_file_string(&mod_rs));
        assert_eq!(res.line_number, Some(3));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn returns_none_for_unknown_bare_package() {
        let dir = make_temp_dir("bare-pkg");
        let source_file = dir.join("index.ts");
        fs::write(&source_file, "import React from 'react';").unwrap();

        let res = resolve_reference(&ResolveReferenceRequest {
            source_file: source_file.display().to_string(),
            specifier: "react".to_string(),
            symbol: Some("useState".to_string()),
            kind: "js".to_string(),
        })
        .unwrap();

        assert!(res.is_none());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolves_tsconfig_with_trailing_commas_and_references() {
        let dir = make_temp_dir("tsconfig-refs");
        let lib = dir.join("src").join("utils");
        let app = dir.join("src").join("pages");
        fs::create_dir_all(&lib).unwrap();
        fs::create_dir_all(&app).unwrap();

        fs::write(
            dir.join("tsconfig.json"),
            r#"{
              "files": [],
              "references": [
                { "path": "./tsconfig.app.json" },
              ],
            }"#,
        )
        .unwrap();
        fs::write(
            dir.join("tsconfig.app.json"),
            r#"{
              "compilerOptions": {
                "baseUrl": ".",
                "paths": {
                  "@/*": ["src/*",],
                },
              },
            }"#,
        )
        .unwrap();

        let source_file = app.join("Home.tsx");
        let target_file = lib.join("format.ts");
        fs::write(&source_file, "").unwrap();
        fs::write(&target_file, "export const formatPrice = () => '';\n").unwrap();

        let res = resolve_reference(&ResolveReferenceRequest {
            source_file: source_file.display().to_string(),
            specifier: "@/utils/format".to_string(),
            symbol: Some("formatPrice".to_string()),
            kind: "js".to_string(),
        })
        .unwrap()
        .expect("referenced tsconfig alias should resolve");
        assert_eq!(res.path, canonical_file_string(&target_file));
        assert_eq!(res.line_number, Some(1));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn follows_js_barrel_reexports() {
        let dir = make_temp_dir("barrel");
        let ui = dir.join("ui");
        fs::create_dir_all(&ui).unwrap();

        let app_file = dir.join("App.tsx");
        let index_file = ui.join("index.ts");
        let foo_file = ui.join("Foo.tsx");
        let bar_file = ui.join("Bar.tsx");
        fs::write(&app_file, "").unwrap();
        fs::write(
            &index_file,
            "export { Foo } from './Foo';\nexport * from './Bar';\n",
        )
        .unwrap();
        fs::write(&foo_file, "// comment\nexport function Foo() {}\n").unwrap();
        fs::write(&bar_file, "export const Bar = 1;\n").unwrap();

        let foo_res = resolve_reference(&ResolveReferenceRequest {
            source_file: app_file.display().to_string(),
            specifier: "./ui".to_string(),
            symbol: Some("Foo".to_string()),
            kind: "js".to_string(),
        })
        .unwrap()
        .expect("named barrel re-export should resolve");
        assert_eq!(foo_res.path, canonical_file_string(&foo_file));
        assert_eq!(foo_res.line_number, Some(2));

        let bar_res = resolve_reference(&ResolveReferenceRequest {
            source_file: app_file.display().to_string(),
            specifier: "./ui".to_string(),
            symbol: Some("Bar".to_string()),
            kind: "js".to_string(),
        })
        .unwrap()
        .expect("wildcard barrel re-export should resolve");
        assert_eq!(bar_res.path, canonical_file_string(&bar_file));
        assert_eq!(bar_res.line_number, Some(1));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolves_rust_super_and_nested_enum_paths() {
        let dir = make_temp_dir("rust-super-enum");
        let src = dir.join("src");
        let fs_mod = src.join("fs");
        fs::create_dir_all(&fs_mod).unwrap();

        fs::write(dir.join("Cargo.toml"), "[package]\nname = \"demo\"\n").unwrap();
        let mod_rs = fs_mod.join("mod.rs");
        let child_rs = fs_mod.join("child.rs");
        let foo_rs = src.join("foo.rs");
        fs::write(&mod_rs, "pub const LIMIT: usize = 10;\nmod child;\n").unwrap();
        fs::write(&child_rs, "use super::LIMIT;\n").unwrap();
        fs::write(&foo_rs, "pub enum MyEnum {\n    Variant,\n}\n").unwrap();

        let super_res = resolve_reference(&ResolveReferenceRequest {
            source_file: child_rs.display().to_string(),
            specifier: "super::LIMIT".to_string(),
            symbol: Some("LIMIT".to_string()),
            kind: "rust".to_string(),
        })
        .unwrap()
        .expect("super::LIMIT should resolve to mod.rs");
        assert_eq!(super_res.path, canonical_file_string(&mod_rs));
        assert_eq!(super_res.line_number, Some(1));

        let enum_res = resolve_reference(&ResolveReferenceRequest {
            source_file: child_rs.display().to_string(),
            specifier: "crate::foo::MyEnum::Variant".to_string(),
            symbol: Some("Variant".to_string()),
            kind: "rust".to_string(),
        })
        .unwrap()
        .expect("nested crate::foo::MyEnum::Variant should resolve to foo.rs");
        assert_eq!(enum_res.path, canonical_file_string(&foo_rs));

        let _ = fs::remove_dir_all(&dir);
    }
}
