use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use ignore::WalkBuilder;
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use tauri::{Emitter, State};

mod directories;
mod references;
pub use directories::{
    complete_directories, pick_directory_native, DirectoryCompleteResponse, DirectorySuggestion,
};
pub use references::{resolve_reference, ResolveReferenceRequest, ResolvedReference};

const MAX_FILE_SIZE_BYTES: u64 = 2 * 1024 * 1024;
const MAX_LINE_PREVIEW_BYTES: usize = 240;

/// Single directory or file entry returned for the Explorer tree or filename filter.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub relative_path: String,
    pub is_dir: bool,
}

/// Single line match returned by content search.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    pub path: String,
    pub relative_path: String,
    pub line_number: usize,
    pub line_text: String,
    pub match_start: usize,
    pub match_end: usize,
}

/// Request payload for `.gitignore`-aware and glob-filtered content search.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchContentRequest {
    pub root: String,
    pub query: String,
    pub case_sensitive: bool,
    pub use_regex: bool,
    pub include_pattern: Option<String>,
    pub exclude_pattern: Option<String>,
    pub use_ignore_files: Option<bool>,
    pub max_results: Option<usize>,
}

/// Aggregated search result payload.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    pub matches: Vec<SearchMatch>,
    pub truncated: bool,
}

/// File contents loaded for Panel (c) inspection.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileContentResponse {
    pub path: String,
    pub name: String,
    pub content: String,
    pub size_bytes: u64,
    pub is_binary: bool,
}

/// Event payload emitted when the watched workspace directory changes on disk.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FsChangedEvent {
    pub root: String,
}

struct ActiveWatch {
    _watcher: RecommendedWatcher,
    stop_flag: Arc<AtomicBool>,
}

impl ActiveWatch {
    fn stop(self) {
        self.stop_flag.store(true, Ordering::SeqCst);
    }
}

#[derive(Default)]
struct FsWatcherInner {
    watches: Mutex<HashMap<String, ActiveWatch>>,
}

impl FsWatcherInner {
    fn stop_all(&self) {
        let drained: Vec<ActiveWatch> = {
            let mut map = self.watches.lock().unwrap_or_else(|e| e.into_inner());
            map.drain().map(|(_, watch)| watch).collect()
        };
        for watch in drained {
            watch.stop();
        }
    }
}

impl Drop for FsWatcherInner {
    fn drop(&mut self) {
        self.stop_all();
    }
}

/// Thread-safe per-window debounced filesystem watcher manager.
#[derive(Clone, Default)]
pub struct FsWatcherManager {
    inner: Arc<FsWatcherInner>,
}

impl FsWatcherManager {
    pub fn new() -> Self {
        Self::default()
    }

    /// Starts watching `root` for `window`, replacing any previous watch for that window.
    pub fn watch(&self, window: tauri::WebviewWindow, root: PathBuf) -> Result<(), String> {
        if !root.is_dir() {
            return Err(format!("Directory does not exist: {}", root.display()));
        }

        let window_label = window.label().to_string();
        let root_str = root.display().to_string();
        let dirty = Arc::new(AtomicBool::new(false));
        let stop_flag = Arc::new(AtomicBool::new(false));

        let dirty_cb = Arc::clone(&dirty);
        let mut watcher =
            notify::recommended_watcher(move |res: Result<notify::Event, notify::Error>| {
                if let Ok(event) = res {
                    let relevant = matches!(
                        event.kind,
                        EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_)
                    );
                    if relevant
                        && event
                            .paths
                            .iter()
                            .any(|path| !has_ignored_watch_component(path))
                    {
                        dirty_cb.store(true, Ordering::SeqCst);
                    }
                }
            })
            .map_err(|err| format!("Failed to initialize filesystem watcher: {err}"))?;

        watcher
            .watch(&root, RecursiveMode::Recursive)
            .map_err(|err| format!("Failed to watch '{}': {err}", root.display()))?;

        let previous = {
            let mut map = self
                .inner
                .watches
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            map.insert(
                window_label.clone(),
                ActiveWatch {
                    _watcher: watcher,
                    stop_flag: Arc::clone(&stop_flag),
                },
            )
        };

        if let Some(prev) = previous {
            prev.stop();
        }

        let stop_thread = Arc::clone(&stop_flag);
        std::thread::Builder::new()
            .name(format!("fs-watch-{window_label}"))
            .spawn(move || {
                while !stop_thread.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(300));
                    if stop_thread.load(Ordering::SeqCst) {
                        break;
                    }
                    if dirty.swap(false, Ordering::SeqCst) {
                        let _ = window.emit(
                            "fs-changed",
                            FsChangedEvent {
                                root: root_str.clone(),
                            },
                        );
                    }
                }
            })
            .map_err(|err| format!("Failed to start watcher thread: {err}"))?;

        Ok(())
    }

    /// Stops watching for a specific window.
    pub fn unwatch_window(&self, window_label: &str) {
        let removed = {
            let mut map = self
                .inner
                .watches
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            map.remove(window_label)
        };
        if let Some(watch) = removed {
            watch.stop();
        }
    }

    /// Stops all active filesystem watchers.
    pub fn stop_all(&self) {
        self.inner.stop_all();
    }
}

fn has_ignored_watch_component(path: &Path) -> bool {
    path.components().any(|comp| {
        if let Component::Normal(name) = comp {
            name == ".git" || name == "node_modules" || name == "target"
        } else {
            false
        }
    })
}

fn normalize_rel_path(root: &Path, path: &Path) -> String {
    let rel = path.strip_prefix(root).unwrap_or(path);
    let parts: Vec<String> = rel
        .components()
        .filter_map(|c| match c {
            Component::Normal(s) => Some(s.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect();
    parts.join("/")
}

fn build_walker_with_ignore(dir: &Path, max_depth: usize, use_ignore_files: bool) -> WalkBuilder {
    let mut builder = WalkBuilder::new(dir);
    builder
        .max_depth(Some(max_depth))
        .hidden(false)
        .require_git(false)
        .git_ignore(use_ignore_files)
        .git_global(use_ignore_files)
        .git_exclude(use_ignore_files)
        .filter_entry(|entry| entry.file_name() != ".git");
    builder
}

fn build_walker(dir: &Path, max_depth: usize) -> WalkBuilder {
    build_walker_with_ignore(dir, max_depth, true)
}

fn resolve_safe_subpath(root: &Path, rel: &str) -> Option<PathBuf> {
    let mut path = root.to_path_buf();
    for seg in rel.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            return None;
        }
        path.push(seg);
    }
    Some(path)
}

/// Lists immediate children of `dir` respecting `.gitignore`, sorted folders-first.
pub fn list_directory(root: &Path, dir: &Path) -> Result<Vec<FileEntry>, String> {
    if !dir.is_dir() {
        return Err(format!("Directory does not exist: {}", dir.display()));
    }

    let mut entries = Vec::new();
    for result in build_walker(dir, 1).build() {
        let Ok(entry) = result else {
            continue;
        };
        if entry.depth() == 0 {
            continue;
        }
        let path = entry.path();
        let is_dir = entry.file_type().is_some_and(|ft| ft.is_dir());
        let name = entry.file_name().to_string_lossy().into_owned();
        let relative_path = normalize_rel_path(root, path);

        entries.push(FileEntry {
            name,
            path: path.display().to_string(),
            relative_path,
            is_dir,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(entries)
}

/// Filters non-ignored workspace files by filename only, or by path when `/` or `\` is present.
pub fn filter_files(
    root: &Path,
    query: &str,
    max_results: usize,
) -> Result<Vec<FileEntry>, String> {
    if !root.is_dir() {
        return Err(format!("Directory does not exist: {}", root.display()));
    }

    let raw = query.trim().replace('\\', "/");
    if raw.is_empty() {
        return Ok(Vec::new());
    }

    let limit = max_results.clamp(1, 500);
    let mut results = Vec::new();

    if !raw.contains('/') {
        let needle = raw.to_lowercase();
        for result in build_walker(root, 10).build() {
            let Ok(entry) = result else {
                continue;
            };
            if entry.depth() == 0 || entry.file_type().is_some_and(|ft| ft.is_dir()) {
                continue;
            }

            let name = entry.file_name().to_string_lossy().into_owned();
            if name.to_lowercase().contains(&needle) {
                let path = entry.path();
                results.push(FileEntry {
                    name,
                    path: path.display().to_string(),
                    relative_path: normalize_rel_path(root, path),
                    is_dir: false,
                });
                if results.len() >= limit {
                    break;
                }
            }
        }
    } else {
        let is_rooted = raw.starts_with('/') || raw.starts_with("./");
        let trailing_slash = raw.ends_with('/');

        let mut cleaned = raw.as_str();
        loop {
            if let Some(rest) = cleaned.strip_prefix("./") {
                cleaned = rest;
            } else if let Some(rest) = cleaned.strip_prefix('/') {
                cleaned = rest;
            } else {
                break;
            }
        }
        let cleaned_no_trail = cleaned.trim_end_matches('/');

        if cleaned_no_trail.split('/').any(|seg| seg == "..") {
            return Ok(Vec::new());
        }

        if cleaned_no_trail.is_empty() {
            for result in build_walker(root, 10).build() {
                let Ok(entry) = result else {
                    continue;
                };
                if entry.depth() == 0 || entry.file_type().is_some_and(|ft| ft.is_dir()) {
                    continue;
                }
                let path = entry.path();
                results.push(FileEntry {
                    name: entry.file_name().to_string_lossy().into_owned(),
                    path: path.display().to_string(),
                    relative_path: normalize_rel_path(root, path),
                    is_dir: false,
                });
                if results.len() >= limit {
                    break;
                }
            }
        } else if let Some(target_dir) = resolve_safe_subpath(root, cleaned_no_trail)
            && target_dir.is_dir()
        {
            for result in build_walker(&target_dir, 10).build() {
                let Ok(entry) = result else {
                    continue;
                };
                if entry.depth() == 0 || entry.file_type().is_some_and(|ft| ft.is_dir()) {
                    continue;
                }
                let path = entry.path();
                results.push(FileEntry {
                    name: entry.file_name().to_string_lossy().into_owned(),
                    path: path.display().to_string(),
                    relative_path: normalize_rel_path(root, path),
                    is_dir: false,
                });
                if results.len() >= limit {
                    break;
                }
            }
        } else if let Some((parent_part, leaf_part)) = cleaned_no_trail.rsplit_once('/')
            && let Some(parent_dir) = resolve_safe_subpath(root, parent_part)
            && parent_dir.is_dir()
        {
            let leaf_lower = leaf_part.to_lowercase();
            for result in build_walker(&parent_dir, 10).build() {
                let Ok(entry) = result else {
                    continue;
                };
                if entry.depth() == 0 || entry.file_type().is_some_and(|ft| ft.is_dir()) {
                    continue;
                }
                let path = entry.path();
                let name = entry.file_name().to_string_lossy().into_owned();
                let rel_under_parent = normalize_rel_path(&parent_dir, path).to_lowercase();
                if rel_under_parent.starts_with(&leaf_lower)
                    || name.to_lowercase().contains(&leaf_lower)
                {
                    results.push(FileEntry {
                        name,
                        path: path.display().to_string(),
                        relative_path: normalize_rel_path(root, path),
                        is_dir: false,
                    });
                    if results.len() >= limit {
                        break;
                    }
                }
            }
        } else {
            let target_lower = cleaned_no_trail.to_lowercase();
            let dir_prefix = format!("{target_lower}/");
            let nested_dir = format!("/{target_lower}/");

            for result in build_walker(root, 10).build() {
                let Ok(entry) = result else {
                    continue;
                };
                if entry.depth() == 0 || entry.file_type().is_some_and(|ft| ft.is_dir()) {
                    continue;
                }
                let path = entry.path();
                let relative_path = normalize_rel_path(root, path);
                let rel_lower = relative_path.to_lowercase();

                let matches = if is_rooted {
                    if trailing_slash {
                        rel_lower.starts_with(&dir_prefix)
                    } else {
                        rel_lower.starts_with(&target_lower)
                    }
                } else if trailing_slash {
                    rel_lower.starts_with(&dir_prefix) || rel_lower.contains(&nested_dir)
                } else {
                    rel_lower.contains(&target_lower)
                };

                if matches {
                    results.push(FileEntry {
                        name: entry.file_name().to_string_lossy().into_owned(),
                        path: path.display().to_string(),
                        relative_path,
                        is_dir: false,
                    });
                    if results.len() >= limit {
                        break;
                    }
                }
            }
        }
    }

    results.sort_by_key(|a| a.relative_path.to_lowercase());
    Ok(results)
}

fn split_pattern_list(input: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut current = String::new();
    let mut brace_depth = 0_usize;

    for ch in input.chars() {
        match ch {
            '{' => {
                brace_depth += 1;
                current.push(ch);
            }
            '}' => {
                brace_depth = brace_depth.saturating_sub(1);
                current.push(ch);
            }
            ',' if brace_depth == 0 => {
                let trimmed = current.trim();
                if !trimmed.is_empty() {
                    parts.push(trimmed.to_string());
                }
                current.clear();
            }
            _ => current.push(ch),
        }
    }

    let trimmed = current.trim();
    if !trimmed.is_empty() {
        parts.push(trimmed.to_string());
    }
    parts
}

fn split_brace_alternatives(inner: &str) -> Vec<&str> {
    let mut alts = Vec::new();
    let mut start = 0;
    let mut depth = 0_usize;

    for (idx, ch) in inner.char_indices() {
        match ch {
            '{' => depth += 1,
            '}' => depth = depth.saturating_sub(1),
            ',' if depth == 0 => {
                alts.push(&inner[start..idx]);
                start = idx + 1;
            }
            _ => {}
        }
    }
    alts.push(&inner[start..]);
    alts
}

fn glob_to_regex_fragment(pattern: &str) -> String {
    let mut out = String::new();
    let bytes = pattern.as_bytes();
    let mut i = 0;

    while i < bytes.len() {
        if pattern[i..].starts_with("**/") {
            out.push_str("(?:.*/)?");
            i += 3;
            continue;
        }
        if pattern[i..] == *"/**" {
            out.push_str("(?:/.*)?");
            i += 3;
            continue;
        }
        if pattern[i..].starts_with("**") {
            out.push_str(".*");
            i += 2;
            continue;
        }

        let ch = pattern[i..].chars().next().expect("valid char boundary");
        match ch {
            '*' => {
                out.push_str("[^/]*");
                i += 1;
            }
            '?' => {
                out.push_str("[^/]");
                i += 1;
            }
            '{' => {
                let mut depth = 1_usize;
                let mut close_idx = None;
                for (offset, inner_ch) in pattern[i + 1..].char_indices() {
                    match inner_ch {
                        '{' => depth += 1,
                        '}' => {
                            depth -= 1;
                            if depth == 0 {
                                close_idx = Some(i + 1 + offset);
                                break;
                            }
                        }
                        _ => {}
                    }
                }
                if let Some(end_idx) = close_idx {
                    let inner = &pattern[i + 1..end_idx];
                    let alts: Vec<String> = split_brace_alternatives(inner)
                        .into_iter()
                        .map(glob_to_regex_fragment)
                        .collect();
                    out.push_str("(?:");
                    out.push_str(&alts.join("|"));
                    out.push(')');
                    i = end_idx + 1;
                } else {
                    out.push_str(r"\{");
                    i += 1;
                }
            }
            _ => {
                let ch_len = ch.len_utf8();
                out.push_str(&regex::escape(&pattern[i..i + ch_len]));
                i += ch_len;
            }
        }
    }

    out
}

fn compile_path_glob(raw_token: &str) -> Result<Option<Regex>, String> {
    let normalized = raw_token.trim().replace('\\', "/");
    if normalized.is_empty() {
        return Ok(None);
    }

    let anchored = normalized.starts_with('/') || normalized.starts_with("./");
    let mut cleaned = normalized.as_str();
    loop {
        if let Some(rest) = cleaned.strip_prefix("./") {
            cleaned = rest;
        } else if let Some(rest) = cleaned.strip_prefix('/') {
            cleaned = rest;
        } else {
            break;
        }
    }
    let cleaned = cleaned.trim_end_matches('/');
    if cleaned.is_empty() {
        return Ok(None);
    }

    let body = glob_to_regex_fragment(cleaned);
    let regex_str = if anchored {
        format!("^{body}(?:/.*)?$")
    } else {
        format!("^(?:.*/)?{body}(?:/.*)?$")
    };

    RegexBuilder::new(&regex_str)
        .case_insensitive(true)
        .build()
        .map(Some)
        .map_err(|err| format!("Invalid path filter '{raw_token}': {err}"))
}

#[derive(Clone, Default)]
struct SearchPathFilters {
    includes: Vec<Regex>,
    excludes: Vec<Regex>,
}

impl SearchPathFilters {
    fn from_patterns(
        include_pattern: Option<&str>,
        exclude_pattern: Option<&str>,
    ) -> Result<Self, String> {
        let mut includes = Vec::new();
        let mut excludes = Vec::new();

        if let Some(raw_include) = include_pattern {
            for token in split_pattern_list(raw_include) {
                if let Some(negated) = token.strip_prefix('!') {
                    if let Some(re) = compile_path_glob(negated)? {
                        excludes.push(re);
                    }
                } else if let Some(re) = compile_path_glob(&token)? {
                    includes.push(re);
                }
            }
        }

        if let Some(raw_exclude) = exclude_pattern {
            for token in split_pattern_list(raw_exclude) {
                let trimmed = token.strip_prefix('!').unwrap_or(&token);
                if let Some(re) = compile_path_glob(trimmed)? {
                    excludes.push(re);
                }
            }
        }

        Ok(Self { includes, excludes })
    }

    fn is_excluded(&self, rel_path: &str) -> bool {
        self.excludes.iter().any(|re| re.is_match(rel_path))
    }

    fn matches_file(&self, rel_path: &str) -> bool {
        if self.is_excluded(rel_path) {
            return false;
        }
        self.includes.is_empty() || self.includes.iter().any(|re| re.is_match(rel_path))
    }
}

fn is_probably_binary(bytes: &[u8]) -> bool {
    let check_len = bytes.len().min(8192);
    bytes[..check_len].contains(&0)
}

fn snippet_around_match(line: &str, match_start: usize, match_end: usize) -> (String, usize, usize) {
    if line.len() <= MAX_LINE_PREVIEW_BYTES {
        let trimmed_start = line.len() - line.trim_start().len();
        let trimmed = line.trim();
        let adj_start = match_start.saturating_sub(trimmed_start).min(trimmed.len());
        let adj_end = match_end.saturating_sub(trimmed_start).min(trimmed.len());
        let utf16_start = trimmed[..adj_start].encode_utf16().count();
        let utf16_end = trimmed[..adj_end].encode_utf16().count();
        return (trimmed.to_string(), utf16_start, utf16_end);
    }

    let mut start = match_start.saturating_sub(60);
    while start > 0 && !line.is_char_boundary(start) {
        start -= 1;
    }

    let mut end = (match_end + 120).min(line.len());
    while end < line.len() && !line.is_char_boundary(end) {
        end += 1;
    }

    let prefix = if start > 0 { "..." } else { "" };
    let suffix = if end < line.len() { "..." } else { "" };
    let slice = &line[start..end];
    let snippet = format!("{prefix}{slice}{suffix}");
    let byte_start = prefix.len() + (match_start - start);
    let byte_end = prefix.len() + (match_end - start);
    let utf16_start = snippet[..byte_start].encode_utf16().count();
    let utf16_end = snippet[..byte_end].encode_utf16().count();

    (snippet, utf16_start, utf16_end)
}

/// Searches text files under `root` respecting optional include/exclude globs and ignore files.
#[allow(clippy::too_many_arguments)]
pub fn search_content(
    root: &Path,
    query: &str,
    case_sensitive: bool,
    use_regex: bool,
    include_pattern: Option<&str>,
    exclude_pattern: Option<&str>,
    use_ignore_files: bool,
    max_results: usize,
) -> Result<SearchResponse, String> {
    if !root.is_dir() {
        return Err(format!("Directory does not exist: {}", root.display()));
    }

    if query.is_empty() {
        return Ok(SearchResponse {
            matches: Vec::new(),
            truncated: false,
        });
    }

    let filters = Arc::new(SearchPathFilters::from_patterns(
        include_pattern,
        exclude_pattern,
    )?);

    let pattern = if use_regex {
        query.to_string()
    } else {
        regex::escape(query)
    };

    let regex = RegexBuilder::new(&pattern)
        .case_insensitive(!case_sensitive)
        .build()
        .map_err(|err| format!("Invalid search pattern: {err}"))?;

    let limit = max_results.clamp(1, 500);
    let mut matches = Vec::new();
    let mut truncated = false;

    let root_for_filter = root.to_path_buf();
    let filters_for_walk = Arc::clone(&filters);
    let mut walker = build_walker_with_ignore(root, 10, use_ignore_files);
    walker.filter_entry(move |entry| {
        if entry.file_name() == ".git" {
            return false;
        }
        if entry.depth() > 0 && entry.file_type().is_some_and(|ft| ft.is_dir()) {
            let rel = normalize_rel_path(&root_for_filter, entry.path());
            if filters_for_walk.is_excluded(&rel) {
                return false;
            }
        }
        true
    });

    for result in walker.build() {
        let Ok(entry) = result else {
            continue;
        };
        if entry.depth() == 0 || !entry.file_type().is_some_and(|ft| ft.is_file()) {
            continue;
        }

        let path = entry.path();
        let relative_path = normalize_rel_path(root, path);
        if !filters.matches_file(&relative_path) {
            continue;
        }

        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.len() > MAX_FILE_SIZE_BYTES {
            continue;
        }

        let Ok(bytes) = fs::read(path) else {
            continue;
        };
        if is_probably_binary(&bytes) {
            continue;
        }

        let Ok(text) = std::str::from_utf8(&bytes) else {
            continue;
        };

        let path_str = path.display().to_string();

        for (idx, line) in text.lines().enumerate() {
            if let Some(found) = regex.find(line) {
                let (line_text, match_start, match_end) =
                    snippet_around_match(line, found.start(), found.end());
                matches.push(SearchMatch {
                    path: path_str.clone(),
                    relative_path: relative_path.clone(),
                    line_number: idx + 1,
                    line_text,
                    match_start,
                    match_end,
                });

                if matches.len() >= limit {
                    truncated = true;
                    return Ok(SearchResponse { matches, truncated });
                }
            }
        }
    }

    Ok(SearchResponse { matches, truncated })
}

/// Reads a single UTF-8 text file for inspection in Panel (c).
pub fn read_file_content(path: &Path) -> Result<FileContentResponse, String> {
    if !path.is_file() {
        return Err(format!("File does not exist: {}", path.display()));
    }

    let metadata = fs::metadata(path)
        .map_err(|err| format!("Failed to inspect '{}': {err}", path.display()))?;
    let size_bytes = metadata.len();
    let name = path
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.display().to_string());

    if size_bytes > MAX_FILE_SIZE_BYTES {
        return Err(format!(
            "File '{}' is too large to preview ({} bytes)",
            name, size_bytes
        ));
    }

    let bytes =
        fs::read(path).map_err(|err| format!("Failed to read '{}': {err}", path.display()))?;
    if is_probably_binary(&bytes) {
        return Ok(FileContentResponse {
            path: path.display().to_string(),
            name,
            content: String::new(),
            size_bytes,
            is_binary: true,
        });
    }

    let content = String::from_utf8_lossy(&bytes).into_owned();
    Ok(FileContentResponse {
        path: path.display().to_string(),
        name,
        content,
        size_bytes,
        is_binary: false,
    })
}

/// Writes UTF-8 file content to disk from Panel (c) editors.
pub fn write_file_content(path: &Path, content: &str) -> Result<u64, String> {
    if path.is_dir() {
        return Err(format!("Cannot overwrite a directory: {}", path.display()));
    }

    if let Some(parent) = path.parent()
        && !parent.exists()
    {
        fs::create_dir_all(parent)
            .map_err(|err| format!("Failed to create directory '{}': {err}", parent.display()))?;
    }

    fs::write(path, content.as_bytes())
        .map_err(|err| format!("Failed to write '{}': {err}", path.display()))?;

    Ok(content.len() as u64)
}

/// Lists immediate directory children respecting `.gitignore`.
#[tauri::command]
pub async fn fs_list_dir(root: String, dir: Option<String>) -> Result<Vec<FileEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root_path = PathBuf::from(&root);
        let target_path = dir.map(PathBuf::from).unwrap_or_else(|| root_path.clone());
        list_directory(&root_path, &target_path)
    })
    .await
    .map_err(|err| format!("Directory listing task failed: {err}"))?
}

/// Filters non-ignored workspace files by name/path substring.
#[tauri::command]
pub async fn fs_filter_files(
    root: String,
    query: String,
    max_results: Option<usize>,
) -> Result<Vec<FileEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        filter_files(Path::new(&root), &query, max_results.unwrap_or(150))
    })
    .await
    .map_err(|err| format!("File filter task failed: {err}"))?
}

/// Performs `.gitignore`-aware full-text or regex search inside `root` with optional path globs.
#[tauri::command]
pub async fn fs_search_content(request: SearchContentRequest) -> Result<SearchResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        search_content(
            Path::new(&request.root),
            &request.query,
            request.case_sensitive,
            request.use_regex,
            request.include_pattern.as_deref(),
            request.exclude_pattern.as_deref(),
            request.use_ignore_files.unwrap_or(true),
            request.max_results.unwrap_or(200),
        )
    })
    .await
    .map_err(|err| format!("Content search task failed: {err}"))?
}

/// Reads a single file for display in Panel (c).
#[tauri::command]
pub async fn fs_read_file(path: String) -> Result<FileContentResponse, String> {
    tauri::async_runtime::spawn_blocking(move || read_file_content(Path::new(&path)))
        .await
        .map_err(|err| format!("File read task failed: {err}"))?
}

/// Writes edited file content back to disk from Panel (c).
#[tauri::command]
pub async fn fs_write_file(path: String, content: String) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || write_file_content(Path::new(&path), &content))
        .await
        .map_err(|err| format!("File write task failed: {err}"))?
}

/// Resolves an import specifier or symbol reference from an open file off the main thread.
#[tauri::command]
pub async fn fs_resolve_reference(
    request: ResolveReferenceRequest,
) -> Result<Option<ResolvedReference>, String> {
    tauri::async_runtime::spawn_blocking(move || resolve_reference(&request))
        .await
        .map_err(|err| format!("Reference resolution task failed: {err}"))?
}

/// Validates a typed directory path and returns immediate subdirectory completions.
#[tauri::command]
pub async fn fs_complete_directories(
    input: String,
    limit: Option<usize>,
) -> Result<DirectoryCompleteResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        Ok(complete_directories(&input, limit.unwrap_or(20)))
    })
    .await
    .map_err(|err| format!("Directory completion task failed: {err}"))?
}

/// Opens the native OS folder picker dialog and returns the selected directory path.
#[tauri::command]
pub async fn fs_pick_directory(
    window: tauri::WebviewWindow,
    initial_dir: Option<String>,
) -> Result<Option<String>, String> {
    #[cfg(target_os = "windows")]
    let owner_hwnd_raw = window.hwnd().ok().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(target_os = "windows"))]
    let owner_hwnd_raw = {
        let _ = window;
        0_isize
    };

    tauri::async_runtime::spawn_blocking(move || {
        pick_directory_native(owner_hwnd_raw, initial_dir.as_deref())
    })
    .await
    .map_err(|err| format!("Folder picker task failed: {err}"))?
}

/// Starts or updates the live filesystem watcher for the calling window.
#[tauri::command]
pub async fn fs_watch_dir(
    window: tauri::WebviewWindow,
    state: State<'_, FsWatcherManager>,
    root: String,
) -> Result<(), String> {
    let manager = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || manager.watch(window, PathBuf::from(root)))
        .await
        .map_err(|err| format!("Watcher setup task failed: {err}"))?
}

/// Stops any active filesystem watcher for the calling window.
#[tauri::command]
pub async fn fs_unwatch(
    window: tauri::WebviewWindow,
    state: State<'_, FsWatcherManager>,
) -> Result<(), String> {
    let manager = state.inner().clone();
    let label = window.label().to_string();
    tauri::async_runtime::spawn_blocking(move || {
        manager.unwatch_window(&label);
    })
    .await
    .map_err(|err| format!("Watcher stop task failed: {err}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn create_test_workspace() -> PathBuf {
        let root = std::env::temp_dir().join(format!("einsterm-fs-test-{}", Uuid::new_v4()));
        fs::create_dir_all(root.join("src").join("sub")).expect("src/sub dir");
        fs::create_dir_all(root.join("ignored_dir")).expect("ignored dir");
        fs::write(root.join(".gitignore"), "ignored_dir/\n*.log\n").expect("gitignore");
        fs::write(root.join("README.md"), "# EinsTerm\nHello World\n").expect("readme");
        fs::write(
            root.join("src").join("main.rs"),
            "fn main() {\n    println!(\"Alpha Beta\");\n}\n",
        )
        .expect("main.rs");
        fs::write(
            root.join("src").join("src_helper.rs"),
            "pub fn helper() -> &'static str { \"src helper\" }\n",
        )
        .expect("src_helper.rs");
        fs::write(
            root.join("src").join("sub").join("nested.rs"),
            "pub fn nested() -> &'static str { \"Alpha Nested\" }\n",
        )
        .expect("nested.rs");
        fs::write(root.join("ignored_dir").join("secret.txt"), "Alpha Beta\n")
            .expect("ignored file");
        fs::write(root.join("debug.log"), "Alpha Beta\n").expect("ignored log");
        fs::write(root.join("binary.bin"), [0_u8, 159, 146, 150]).expect("binary file");
        root
    }

    #[test]
    fn lists_directory_respecting_gitignore_and_sorting_folders_first() {
        let root = create_test_workspace();
        let entries = list_directory(&root, &root).expect("should list root");

        assert_eq!(entries[0].name, "src");
        assert!(entries[0].is_dir);
        assert!(entries.iter().any(|e| e.name == "README.md"));
        assert!(!entries.iter().any(|e| e.name == "ignored_dir"));
        assert!(!entries.iter().any(|e| e.name == "debug.log"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn filters_files_by_filename_only_and_supports_path_queries() {
        let root = create_test_workspace();

        // Plain query without `/` matches filename only, never folder names.
        let by_name = filter_files(&root, "src", 50).expect("should filter by filename");
        assert_eq!(by_name.len(), 1);
        assert_eq!(by_name[0].relative_path, "src/src_helper.rs");

        // Path queries with leading or trailing `/` list files inside that directory.
        let rooted_dir = filter_files(&root, "/src", 50).expect("should list /src");
        let rooted_paths: Vec<&str> = rooted_dir.iter().map(|e| e.relative_path.as_str()).collect();
        assert_eq!(
            rooted_paths,
            vec!["src/main.rs", "src/src_helper.rs", "src/sub/nested.rs"]
        );

        let trailing_dir = filter_files(&root, "src/", 50).expect("should list src/");
        assert_eq!(trailing_dir.len(), 3);

        let sub_dir = filter_files(&root, "sub/", 50).expect("should list sub/");
        assert_eq!(sub_dir.len(), 1);
        assert_eq!(sub_dir[0].relative_path, "src/sub/nested.rs");

        let partial = filter_files(&root, "/src/main", 50).expect("should filter /src/main");
        assert_eq!(partial.len(), 1);
        assert_eq!(partial[0].relative_path, "src/main.rs");

        let traversal = filter_files(&root, "/../", 50).expect("should reject traversal");
        assert!(traversal.is_empty());

        let ignored = filter_files(&root, "secret", 50).expect("should filter ignored");
        assert!(ignored.is_empty());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn searches_content_with_case_regex_and_vscode_path_filters() {
        let root = create_test_workspace();

        let ci = search_content(&root, "alpha", false, false, None, None, true, 50)
            .expect("ci search");
        assert_eq!(ci.matches.len(), 2);

        let cs = search_content(&root, "alpha", true, false, None, None, true, 50)
            .expect("cs search");
        assert!(cs.matches.is_empty());

        let rx = search_content(
            &root,
            "Alpha\\s+Beta",
            true,
            true,
            None,
            None,
            true,
            50,
        )
        .expect("regex search");
        assert_eq!(rx.matches.len(), 1);
        assert_eq!(rx.matches[0].relative_path, "src/main.rs");

        // Include with negation (`src, !src/sub`).
        let incl_neg = search_content(
            &root,
            "Alpha",
            true,
            false,
            Some("src, !src/sub"),
            None,
            true,
            50,
        )
        .expect("include with negation");
        assert_eq!(incl_neg.matches.len(), 1);
        assert_eq!(incl_neg.matches[0].relative_path, "src/main.rs");

        // Brace expansion include + exclude.
        let braces = search_content(
            &root,
            "EinsTerm|Alpha",
            false,
            true,
            Some("*.{rs,md}"),
            Some("src/sub, *.md"),
            true,
            50,
        )
        .expect("brace filters");
        assert_eq!(braces.matches.len(), 1);
        assert_eq!(braces.matches[0].relative_path, "src/main.rs");

        // Disable ignore files while excluding `*.log`.
        let no_ignore = search_content(
            &root,
            "Alpha Beta",
            true,
            false,
            None,
            Some("*.log"),
            false,
            50,
        )
        .expect("search without gitignore");
        let paths: Vec<&str> = no_ignore
            .matches
            .iter()
            .map(|m| m.relative_path.as_str())
            .collect();
        assert!(paths.contains(&"ignored_dir/secret.txt"));
        assert!(paths.contains(&"src/main.rs"));
        assert!(!paths.contains(&"debug.log"));

        let invalid = search_content(&root, "[unclosed", false, true, None, None, true, 50);
        assert!(invalid.is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn reads_text_and_detects_binary_files() {
        let root = create_test_workspace();

        let text = read_file_content(&root.join("README.md")).expect("should read markdown");
        assert!(!text.is_binary);
        assert!(text.content.contains("EinsTerm"));

        let bin = read_file_content(&root.join("binary.bin")).expect("should inspect binary");
        assert!(bin.is_binary);
        assert!(bin.content.is_empty());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn writes_and_reads_file_content() {
        let root = create_test_workspace();
        let target = root.join("nested").join("edited.txt");

        let written = write_file_content(&target, "hello einsterm\n").expect("should write");
        assert_eq!(written, 15);

        let read_back = read_file_content(&target).expect("should read back");
        assert_eq!(read_back.content, "hello einsterm\n");
        assert!(!read_back.is_binary);

        let _ = fs::remove_dir_all(&root);
    }
}
