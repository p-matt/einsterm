use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;

const MAX_NATIVE_HISTORY_BYTES: u64 = 512 * 1024;
const MAX_NATIVE_HISTORY_ENTRIES: usize = 2_000;
const DEFAULT_QUERY_LIMIT: usize = 100;

/// Single persisted or merged shell command history record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub id: String,
    pub command: String,
    pub cwd: String,
    #[serde(default)]
    pub profile_id: Option<String>,
    pub timestamp_ms: u64,
    pub run_count: u32,
    #[serde(default)]
    pub last_exit_code: Option<i32>,
    #[serde(default)]
    pub pinned: bool,
    pub source: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HistoryStoreData {
    #[serde(default)]
    entries: Vec<HistoryEntry>,
    #[serde(default)]
    suppressed_shell_commands: Vec<String>,
}

/// Request payload for querying the floating Ctrl+R command history palette.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryQueryRequest {
    #[serde(default)]
    pub query: String,
    #[serde(default = "default_scope")]
    pub scope: String,
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default)]
    pub profile_id: Option<String>,
    #[serde(default = "default_true")]
    pub include_native_shell: bool,
    #[serde(default)]
    pub limit: Option<usize>,
    #[serde(default)]
    pub sort_mode: Option<String>,
}

/// Response payload returned to the history palette.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryQueryResponse {
    pub entries: Vec<HistoryEntry>,
    pub effective_scope: String,
    pub fallback_to_global: bool,
    pub pinned_count: usize,
}

/// Request payload for recording an executed shell command.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryRecordRequest {
    pub command: String,
    pub cwd: String,
    #[serde(default)]
    pub profile_id: Option<String>,
    #[serde(default)]
    pub exit_code: Option<i32>,
    #[serde(default = "default_max_entries")]
    pub max_entries: usize,
    #[serde(default = "default_true")]
    pub ignore_space_prefixed: bool,
}

fn default_scope() -> String {
    "global".to_string()
}

fn default_true() -> bool {
    true
}

fn default_max_entries() -> usize {
    10_000
}

#[derive(Debug, Clone)]
struct NativeShellCommand {
    command: String,
    timestamp_ms: u64,
    recency_rank: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct FileFingerprint {
    path: PathBuf,
    modified: Option<SystemTime>,
    len: u64,
}

struct NativeShellCache {
    fingerprints: Vec<FileFingerprint>,
    entries: Vec<NativeShellCommand>,
}

struct HistoryState {
    path: PathBuf,
    loaded: bool,
    data: HistoryStoreData,
    native_cache: Option<NativeShellCache>,
}

/// Thread-safe command history manager backed by `history.json` and read-only shell history files.
#[derive(Clone)]
pub struct HistoryManager {
    inner: Arc<Mutex<HistoryState>>,
}

impl Default for HistoryManager {
    fn default() -> Self {
        Self::new()
    }
}

impl HistoryManager {
    pub fn new() -> Self {
        Self::with_path(default_history_path())
    }

    pub fn with_path(path: PathBuf) -> Self {
        Self {
            inner: Arc::new(Mutex::new(HistoryState {
                path,
                loaded: false,
                data: HistoryStoreData::default(),
                native_cache: None,
            })),
        }
    }

    /// Records a newly executed command, deduplicating by `(command, cwd, profile_id)`.
    pub fn record(&self, req: HistoryRecordRequest) -> Result<(), String> {
        self.record_at(req, now_epoch_ms())
    }

    fn record_at(&self, req: HistoryRecordRequest, timestamp_ms: u64) -> Result<(), String> {
        if req.ignore_space_prefixed && req.command.starts_with([' ', '\t']) {
            return Ok(());
        }

        let clean_cmd = req.command.trim_end_matches(['\r', '\n']).trim();
        if clean_cmd.is_empty() || is_internal_shell_hook(clean_cmd) {
            return Ok(());
        }

        let clean_cwd = clean_path_display(&req.cwd);
        let norm_cwd = normalize_path_key(&clean_cwd);
        let norm_profile = req
            .profile_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        let max_entries = req.max_entries.clamp(100, 50_000);

        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        ensure_loaded(&mut guard);

        guard
            .data
            .suppressed_shell_commands
            .retain(|cmd| cmd != clean_cmd);

        if let Some(existing) = guard.data.entries.iter_mut().find(|entry| {
            entry.command == clean_cmd
                && normalize_path_key(&entry.cwd) == norm_cwd
                && entry.profile_id == norm_profile
        }) {
            existing.run_count = existing.run_count.saturating_add(1);
            existing.timestamp_ms = timestamp_ms;
            existing.last_exit_code = req.exit_code;
            existing.cwd = clean_cwd;
            existing.source = "einsterm".to_string();
        } else {
            guard.data.entries.push(HistoryEntry {
                id: Uuid::new_v4().to_string(),
                command: clean_cmd.to_string(),
                cwd: clean_cwd,
                profile_id: norm_profile,
                timestamp_ms,
                run_count: 1,
                last_exit_code: req.exit_code,
                pinned: false,
                source: "einsterm".to_string(),
            });
        }

        prune_entries(&mut guard.data.entries, max_entries);
        save_history_to(&guard.path, &guard.data)
    }

    /// Toggles the pinned status of a command (promoting native shell entries if needed).
    pub fn toggle_pin(
        &self,
        command: &str,
        cwd: &str,
        profile_id: Option<String>,
    ) -> Result<bool, String> {
        let clean_cmd = command.trim_end_matches(['\r', '\n']).trim();
        if clean_cmd.is_empty() {
            return Ok(false);
        }

        let clean_cwd = clean_path_display(cwd);
        let norm_cwd = normalize_path_key(&clean_cwd);
        let norm_profile = profile_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);

        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        ensure_loaded(&mut guard);

        let currently_pinned = guard
            .data
            .entries
            .iter()
            .any(|entry| entry.command == clean_cmd && entry.pinned);

        let next_pinned = if currently_pinned {
            for entry in &mut guard.data.entries {
                if entry.command == clean_cmd {
                    entry.pinned = false;
                }
            }
            false
        } else if let Some(idx) = find_best_entry_index(
            &guard.data.entries,
            clean_cmd,
            &norm_cwd,
            norm_profile.as_deref(),
        ) {
            guard.data.entries[idx].pinned = true;
            true
        } else {
            guard
                .data
                .suppressed_shell_commands
                .retain(|cmd| cmd != clean_cmd);
            guard.data.entries.push(HistoryEntry {
                id: Uuid::new_v4().to_string(),
                command: clean_cmd.to_string(),
                cwd: clean_cwd,
                profile_id: norm_profile,
                timestamp_ms: now_epoch_ms(),
                run_count: 1,
                last_exit_code: None,
                pinned: true,
                source: "einsterm".to_string(),
            });
            true
        };

        save_history_to(&guard.path, &guard.data)?;
        Ok(next_pinned)
    }

    /// Removes all entries matching `command` and suppresses re-surfacing from native shell history.
    pub fn delete(&self, command: &str) -> Result<(), String> {
        let clean_cmd = command.trim_end_matches(['\r', '\n']).trim();
        if clean_cmd.is_empty() {
            return Ok(());
        }

        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        ensure_loaded(&mut guard);

        guard.data.entries.retain(|entry| entry.command != clean_cmd);
        if !guard
            .data
            .suppressed_shell_commands
            .iter()
            .any(|c| c == clean_cmd)
        {
            guard
                .data
                .suppressed_shell_commands
                .push(clean_cmd.to_string());
        }

        save_history_to(&guard.path, &guard.data)
    }

    /// Clears stored EinsTerm history entries, optionally preserving pinned commands.
    pub fn clear(&self, keep_pinned: bool) -> Result<usize, String> {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        ensure_loaded(&mut guard);

        let before = guard.data.entries.len();
        if keep_pinned {
            guard.data.entries.retain(|entry| entry.pinned);
        } else {
            guard.data.entries.clear();
            guard.data.suppressed_shell_commands.clear();
        }
        let removed = before.saturating_sub(guard.data.entries.len());

        save_history_to(&guard.path, &guard.data)?;
        Ok(removed)
    }

    /// Queries history entries using contextual scoping and fuzzy ranking.
    pub fn query(&self, req: HistoryQueryRequest) -> HistoryQueryResponse {
        self.query_with_native_paths(req, None)
    }

    fn query_with_native_paths(
        &self,
        req: HistoryQueryRequest,
        override_native_paths: Option<&[PathBuf]>,
    ) -> HistoryQueryResponse {
        let norm_cwd = req
            .cwd
            .as_deref()
            .map(clean_path_display)
            .map(|p| normalize_path_key(&p))
            .unwrap_or_default();
        let norm_profile = req
            .profile_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        let limit = req.limit.unwrap_or(DEFAULT_QUERY_LIMIT).clamp(1, 500);

        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        ensure_loaded(&mut guard);

        let native_entries = if req.include_native_shell {
            load_native_history_cached(&mut guard.native_cache, override_native_paths)
        } else {
            Vec::new()
        };

        let store_entries = guard.data.entries.clone();
        let suppressed: HashSet<String> = guard
            .data
            .suppressed_shell_commands
            .iter()
            .cloned()
            .collect();
        drop(guard);

        let pinned_commands: HashSet<String> = store_entries
            .iter()
            .filter(|e| e.pinned)
            .map(|e| e.command.clone())
            .collect();
        let pinned_count = pinned_commands.len();

        let requested_scope = match req.scope.as_str() {
            "folder" | "profile" | "global" | "pinned" => req.scope.as_str(),
            _ => "global",
        };

        let mut effective_scope = requested_scope.to_string();
        let mut fallback_to_global = false;

        let candidates: Vec<(HistoryEntry, usize)> = match requested_scope {
            "pinned" => {
                let pinned_only: Vec<&HistoryEntry> =
                    store_entries.iter().filter(|e| e.pinned).collect();
                dedup_einsterm_entries(pinned_only, &norm_cwd, norm_profile.as_deref(), &pinned_commands)
                    .into_iter()
                    .map(|e| (e, 0))
                    .collect()
            }
            "folder" => {
                let folder_entries: Vec<&HistoryEntry> = if norm_cwd.is_empty() {
                    Vec::new()
                } else {
                    store_entries
                        .iter()
                        .filter(|e| normalize_path_key(&e.cwd) == norm_cwd)
                        .collect()
                };

                if folder_entries.is_empty() {
                    effective_scope = "global".to_string();
                    fallback_to_global = true;
                    build_global_candidates(
                        &store_entries,
                        &native_entries,
                        &suppressed,
                        &norm_cwd,
                        norm_profile.as_deref(),
                        &pinned_commands,
                    )
                } else {
                    dedup_einsterm_entries(
                        folder_entries,
                        &norm_cwd,
                        norm_profile.as_deref(),
                        &pinned_commands,
                    )
                    .into_iter()
                    .map(|e| (e, 0))
                    .collect()
                }
            }
            "profile" => {
                let profile_entries: Vec<&HistoryEntry> = match norm_profile.as_deref() {
                    Some(pid) => store_entries
                        .iter()
                        .filter(|e| e.profile_id.as_deref() == Some(pid))
                        .collect(),
                    None => store_entries
                        .iter()
                        .filter(|e| e.profile_id.is_none())
                        .collect(),
                };

                if profile_entries.is_empty() {
                    effective_scope = "global".to_string();
                    fallback_to_global = true;
                    build_global_candidates(
                        &store_entries,
                        &native_entries,
                        &suppressed,
                        &norm_cwd,
                        norm_profile.as_deref(),
                        &pinned_commands,
                    )
                } else {
                    dedup_einsterm_entries(
                        profile_entries,
                        &norm_cwd,
                        norm_profile.as_deref(),
                        &pinned_commands,
                    )
                    .into_iter()
                    .map(|e| (e, 0))
                    .collect()
                }
            }
            _ => build_global_candidates(
                &store_entries,
                &native_entries,
                &suppressed,
                &norm_cwd,
                norm_profile.as_deref(),
                &pinned_commands,
            ),
        };

        let query_trimmed = req.query.trim();
        let query_lower = query_trimmed.to_lowercase();
        let tokens: Vec<&str> = query_lower.split_whitespace().collect();
        let recent_only = req.sort_mode.as_deref() == Some("recent");

        let mut scored: Vec<(i64, bool, u8, u32, u64, usize, HistoryEntry)> = Vec::new();
        for (entry, native_recency) in candidates {
            let same_folder =
                !recent_only && !norm_cwd.is_empty() && normalize_path_key(&entry.cwd) == norm_cwd;
            let source_priority: u8 = if entry.source == "einsterm" { 1 } else { 0 };

            if query_trimmed.is_empty() {
                let primary_score = if recent_only {
                    entry.timestamp_ms as i64
                } else {
                    entry.timestamp_ms as i64 + (entry.run_count as i64 * 120_000)
                };
                scored.push((
                    primary_score,
                    same_folder,
                    source_priority,
                    if recent_only { 0 } else { entry.run_count },
                    entry.timestamp_ms,
                    native_recency,
                    entry,
                ));
            } else if let Some(match_score) = score_command(&entry.command, &query_lower, &tokens) {
                scored.push((
                    match_score,
                    same_folder,
                    source_priority,
                    entry.run_count,
                    entry.timestamp_ms,
                    native_recency,
                    entry,
                ));
            }
        }

        scored.sort_by(|a, b| {
            b.0.cmp(&a.0)
                .then_with(|| b.1.cmp(&a.1))
                .then_with(|| b.2.cmp(&a.2))
                .then_with(|| b.3.cmp(&a.3))
                .then_with(|| b.4.cmp(&a.4))
                .then_with(|| b.5.cmp(&a.5))
                .then_with(|| a.6.command.cmp(&b.6.command))
        });

        let entries = scored
            .into_iter()
            .take(limit)
            .map(|item| item.6)
            .collect();

        HistoryQueryResponse {
            entries,
            effective_scope,
            fallback_to_global,
            pinned_count,
        }
    }
}

fn is_internal_shell_hook(command: &str) -> bool {
    command.contains("$global:__et_hid") || command.contains("$global:__et_p = $function:prompt")
}

fn ensure_loaded(state: &mut HistoryState) {
    if state.loaded {
        return;
    }
    state.loaded = true;
    state.data = load_history_from(&state.path);
    let before = state.data.entries.len();
    state
        .data
        .entries
        .retain(|entry| !is_internal_shell_hook(&entry.command));
    if state.data.entries.len() < before {
        let _ = save_history_to(&state.path, &state.data);
    }
}

fn build_global_candidates(
    store_entries: &[HistoryEntry],
    native_entries: &[NativeShellCommand],
    suppressed: &HashSet<String>,
    norm_cwd: &str,
    norm_profile: Option<&str>,
    pinned_commands: &HashSet<String>,
) -> Vec<(HistoryEntry, usize)> {
    let refs: Vec<&HistoryEntry> = store_entries.iter().collect();
    let deduped = dedup_einsterm_entries(refs, norm_cwd, norm_profile, pinned_commands);

    let mut seen: HashSet<String> = HashSet::with_capacity(deduped.len() + native_entries.len());
    let mut out = Vec::with_capacity(deduped.len() + native_entries.len());

    for entry in deduped {
        seen.insert(entry.command.clone());
        out.push((entry, usize::MAX));
    }

    for native in native_entries {
        if is_internal_shell_hook(&native.command)
            || suppressed.contains(&native.command)
            || seen.contains(&native.command)
        {
            continue;
        }
        seen.insert(native.command.clone());
        out.push((
            HistoryEntry {
                id: format!("shell-{}", native.recency_rank),
                command: native.command.clone(),
                cwd: String::new(),
                profile_id: None,
                timestamp_ms: native.timestamp_ms,
                run_count: 1,
                last_exit_code: None,
                pinned: false,
                source: "shell".to_string(),
            },
            native.recency_rank,
        ));
    }

    out
}

fn dedup_einsterm_entries(
    entries: Vec<&HistoryEntry>,
    norm_cwd: &str,
    norm_profile: Option<&str>,
    pinned_commands: &HashSet<String>,
) -> Vec<HistoryEntry> {
    let mut by_command: HashMap<&str, HistoryEntry> = HashMap::new();

    for entry in entries {
        let replace = match by_command.get(entry.command.as_str()) {
            None => true,
            Some(current) => entry_preference_key(entry, norm_cwd, norm_profile)
                > entry_preference_key(current, norm_cwd, norm_profile),
        };
        if replace {
            let mut cloned = entry.clone();
            if pinned_commands.contains(&cloned.command) {
                cloned.pinned = true;
            }
            by_command.insert(entry.command.as_str(), cloned);
        }
    }

    by_command.into_values().collect()
}

fn entry_preference_key(
    entry: &HistoryEntry,
    norm_cwd: &str,
    norm_profile: Option<&str>,
) -> (bool, bool, bool, u64, u32) {
    let same_cwd = !norm_cwd.is_empty() && normalize_path_key(&entry.cwd) == norm_cwd;
    let same_profile = entry.profile_id.as_deref() == norm_profile;
    (
        same_cwd,
        same_profile,
        entry.pinned,
        entry.timestamp_ms,
        entry.run_count,
    )
}

fn find_best_entry_index(
    entries: &[HistoryEntry],
    command: &str,
    norm_cwd: &str,
    norm_profile: Option<&str>,
) -> Option<usize> {
    entries
        .iter()
        .enumerate()
        .filter(|(_, entry)| entry.command == command)
        .max_by_key(|(_, entry)| entry_preference_key(entry, norm_cwd, norm_profile))
        .map(|(idx, _)| idx)
}

fn prune_entries(entries: &mut Vec<HistoryEntry>, max_entries: usize) {
    let mut pinned = Vec::new();
    let mut unpinned = Vec::new();
    for entry in entries.drain(..) {
        if entry.pinned {
            pinned.push(entry);
        } else {
            unpinned.push(entry);
        }
    }

    if unpinned.len() > max_entries {
        unpinned.sort_by_key(|a| std::cmp::Reverse(a.timestamp_ms));
        unpinned.truncate(max_entries);
    }

    entries.extend(pinned);
    entries.extend(unpinned);
}

fn score_command(command: &str, query_lower: &str, tokens: &[&str]) -> Option<i64> {
    let cmd_lower = command.to_lowercase();

    if cmd_lower.starts_with(query_lower) {
        return Some(1000 - (command.len().min(200) as i64));
    }

    if let Some(pos) = cmd_lower.find(query_lower) {
        return Some(750 - (pos.min(200) as i64));
    }

    if tokens.len() > 1 && tokens.iter().all(|tok| cmd_lower.contains(tok)) {
        return Some(550 - (command.len().min(150) as i64));
    }

    None
}

fn load_native_history_cached(
    cache: &mut Option<NativeShellCache>,
    override_paths: Option<&[PathBuf]>,
) -> Vec<NativeShellCommand> {
    let paths = match override_paths {
        Some(custom) => custom.to_vec(),
        None => discover_native_history_paths(),
    };

    let fingerprints: Vec<FileFingerprint> = paths
        .iter()
        .map(|path| match fs::metadata(path) {
            Ok(meta) => FileFingerprint {
                path: path.clone(),
                modified: meta.modified().ok(),
                len: meta.len(),
            },
            Err(_) => FileFingerprint {
                path: path.clone(),
                modified: None,
                len: 0,
            },
        })
        .collect();

    if let Some(existing) = cache
        && existing.fingerprints == fingerprints
    {
        return existing.entries.clone();
    }

    let entries = read_native_history_files(&paths);
    *cache = Some(NativeShellCache {
        fingerprints,
        entries: entries.clone(),
    });
    entries
}

fn discover_native_history_paths() -> Vec<PathBuf> {
    let mut candidates = Vec::new();

    #[cfg(target_os = "windows")]
    {
        if let Some(config_dir) = dirs::config_dir() {
            candidates.push(
                config_dir
                    .join("Microsoft")
                    .join("Windows")
                    .join("PowerShell")
                    .join("PSReadLine")
                    .join("ConsoleHost_history.txt"),
            );
        }
        if let Some(data_dir) = dirs::data_dir() {
            candidates.push(
                data_dir
                    .join("Microsoft")
                    .join("Windows")
                    .join("PowerShell")
                    .join("PSReadLine")
                    .join("ConsoleHost_history.txt"),
            );
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Ok(histfile) = std::env::var("HISTFILE")
            && !histfile.trim().is_empty()
        {
            candidates.push(PathBuf::from(histfile.trim()));
        }
        if let Some(home) = dirs::home_dir() {
            candidates.push(home.join(".zsh_history"));
            candidates.push(home.join(".bash_history"));
            candidates.push(home.join(".local/share/fish/fish_history"));
        }
    }

    let mut seen = HashSet::new();
    candidates
        .into_iter()
        .filter(|path| path.is_file() && seen.insert(path.clone()))
        .collect()
}

fn read_native_history_files(paths: &[PathBuf]) -> Vec<NativeShellCommand> {
    let mut combined: Vec<(String, u64)> = Vec::new();

    for path in paths {
        let Some(raw) = read_tail_utf8_lossy(path, MAX_NATIVE_HISTORY_BYTES) else {
            continue;
        };
        let file_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_lowercase();

        let parsed = if file_name.contains("fish_history") {
            parse_fish_history(&raw)
        } else if file_name.contains("zsh") {
            parse_zsh_history(&raw)
        } else if file_name.contains("bash") {
            parse_bash_history(&raw)
        } else {
            parse_psreadline_history(&raw)
        };

        combined.extend(parsed);
    }

    let mut seen = HashSet::new();
    let mut deduped = Vec::new();
    let mut recency_rank = combined.len();

    for (cmd, ts) in combined.into_iter().rev() {
        let trimmed = cmd.trim();
        if trimmed.is_empty() || !seen.insert(trimmed.to_string()) {
            continue;
        }
        deduped.push(NativeShellCommand {
            command: trimmed.to_string(),
            timestamp_ms: ts,
            recency_rank,
        });
        recency_rank = recency_rank.saturating_sub(1);
        if deduped.len() >= MAX_NATIVE_HISTORY_ENTRIES {
            break;
        }
    }

    deduped
}

fn read_tail_utf8_lossy(path: &Path, max_bytes: u64) -> Option<String> {
    let mut file = File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let start = len.saturating_sub(max_bytes);
    if start > 0 {
        file.seek(SeekFrom::Start(start)).ok()?;
    }

    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).ok()?;

    // If we sliced into the middle of the file, drop the likely partial first line.
    if start > 0
        && let Some(pos) = bytes.iter().position(|&b| b == b'\n')
    {
        bytes.drain(..=pos);
    }

    Some(String::from_utf8_lossy(&bytes).into_owned())
}

pub fn parse_psreadline_history(raw: &str) -> Vec<(String, u64)> {
    let mut out = Vec::new();
    let mut current = String::new();

    for line in raw.lines() {
        if let Some(stripped) = line.strip_suffix('`') {
            current.push_str(stripped);
            current.push('\n');
        } else {
            current.push_str(line);
            let clean = current.trim_end_matches(['\r', '\n']).to_string();
            current.clear();
            if !clean.trim().is_empty() {
                out.push((clean, 0));
            }
        }
    }

    if !current.trim().is_empty() {
        out.push((current.trim_end_matches(['\r', '\n']).to_string(), 0));
    }

    out
}

pub fn parse_zsh_history(raw: &str) -> Vec<(String, u64)> {
    let mut out = Vec::new();
    let mut current_cmd = String::new();
    let mut current_ts = 0_u64;
    let mut continuing = false;

    for line in raw.lines() {
        let line = line.trim_end_matches('\r');
        if continuing {
            if let Some(stripped) = line.strip_suffix('\\') {
                current_cmd.push_str(stripped);
                current_cmd.push('\n');
            } else {
                current_cmd.push_str(line);
                continuing = false;
                if !current_cmd.trim().is_empty() {
                    out.push((std::mem::take(&mut current_cmd), current_ts));
                } else {
                    current_cmd.clear();
                }
            }
            continue;
        }

        let (ts, body) = if let Some(rest) = line.strip_prefix(": ")
            && let Some((meta, cmd)) = rest.split_once(';')
            && let Some((secs_str, _dur)) = meta.split_once(':')
            && let Ok(secs) = secs_str.trim().parse::<u64>()
        {
            (secs.saturating_mul(1000), cmd)
        } else {
            (0, line)
        };

        if let Some(stripped) = body.strip_suffix('\\') {
            current_ts = ts;
            current_cmd.push_str(stripped);
            current_cmd.push('\n');
            continuing = true;
        } else if !body.trim().is_empty() {
            out.push((body.to_string(), ts));
        }
    }

    if !current_cmd.trim().is_empty() {
        out.push((current_cmd, current_ts));
    }

    out
}

pub fn parse_bash_history(raw: &str) -> Vec<(String, u64)> {
    let mut out = Vec::new();
    let mut pending_ts = 0_u64;

    for line in raw.lines() {
        let trimmed = line.trim_end_matches('\r');
        if let Some(rest) = trimmed.strip_prefix('#')
            && !rest.is_empty()
            && rest.bytes().all(|b| b.is_ascii_digit())
            && let Ok(secs) = rest.parse::<u64>()
        {
            pending_ts = secs.saturating_mul(1000);
            continue;
        }

        if !trimmed.trim().is_empty() {
            out.push((trimmed.to_string(), pending_ts));
        }
        pending_ts = 0;
    }

    out
}

pub fn parse_fish_history(raw: &str) -> Vec<(String, u64)> {
    let mut out = Vec::new();
    let mut current_cmd: Option<String> = None;
    let mut current_ts = 0_u64;

    for line in raw.lines() {
        let trimmed = line.trim_end_matches('\r');
        if let Some(cmd) = trimmed.strip_prefix("- cmd: ") {
            if let Some(prev) = current_cmd.take()
                && !prev.trim().is_empty()
            {
                out.push((prev, current_ts));
            }
            current_cmd = Some(cmd.replace("\\n", "\n").replace("\\\\", "\\"));
            current_ts = 0;
        } else if let Some(when_str) = trimmed.trim_start().strip_prefix("when: ")
            && let Ok(secs) = when_str.trim().parse::<u64>()
        {
            current_ts = secs.saturating_mul(1000);
        }
    }

    if let Some(prev) = current_cmd
        && !prev.trim().is_empty()
    {
        out.push((prev, current_ts));
    }

    out
}

fn clean_path_display(raw: &str) -> String {
    let trimmed = raw.trim();
    trimmed.strip_prefix(r"\\?\").unwrap_or(trimmed).to_string()
}

fn normalize_path_key(raw: &str) -> String {
    let stripped = clean_path_display(raw);
    let forward = stripped.replace('\\', "/");
    let trimmed = if forward.ends_with('/') && forward.len() > 1 && !forward.ends_with(":/") {
        forward.trim_end_matches('/').to_string()
    } else {
        forward
    };

    if cfg!(windows) {
        trimmed.to_lowercase()
    } else {
        trimmed
    }
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Returns the OS-native path for EinsTerm's persisted `history.json`.
pub fn default_history_path() -> PathBuf {
    if let Some(base) = dirs::config_dir() {
        return base.join("einsterm").join("history.json");
    }
    PathBuf::from("einsterm-history.json")
}

fn load_history_from(path: &Path) -> HistoryStoreData {
    let Ok(raw) = fs::read_to_string(path) else {
        return HistoryStoreData::default();
    };
    serde_json::from_str::<HistoryStoreData>(&raw).unwrap_or_default()
}

fn save_history_to(path: &Path, data: &HistoryStoreData) -> Result<(), String> {
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent)
            .map_err(|err| format!("Failed to create history directory: {err}"))?;
    }

    let json = serde_json::to_string_pretty(data)
        .map_err(|err| format!("Failed to serialize history: {err}"))?;

    let tmp_path = path.with_extension("json.tmp");
    if fs::write(&tmp_path, &json).is_ok() && fs::rename(&tmp_path, path).is_ok() {
        return Ok(());
    }

    let _ = fs::remove_file(&tmp_path);
    fs::write(path, json).map_err(|err| format!("Failed to write history file: {err}"))
}

/// Queries persisted and native shell command history for the floating palette.
#[tauri::command]
pub async fn history_query(
    state: State<'_, HistoryManager>,
    request: HistoryQueryRequest,
) -> Result<HistoryQueryResponse, String> {
    let manager = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || manager.query(request))
        .await
        .map_err(|err| format!("History query task failed: {err}"))
}

/// Records an executed command in EinsTerm's persistent history store.
#[tauri::command]
pub async fn history_record(
    state: State<'_, HistoryManager>,
    request: HistoryRecordRequest,
) -> Result<(), String> {
    let manager = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || manager.record(request))
        .await
        .map_err(|err| format!("History record task failed: {err}"))?
}

/// Toggles the pinned status of a command in EinsTerm's persistent history store.
#[tauri::command]
pub async fn history_toggle_pin(
    state: State<'_, HistoryManager>,
    command: String,
    cwd: String,
    profile_id: Option<String>,
) -> Result<bool, String> {
    let manager = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || manager.toggle_pin(&command, &cwd, profile_id))
        .await
        .map_err(|err| format!("History pin task failed: {err}"))?
}

/// Deletes a command from EinsTerm's history and suppresses native shell reappearance.
#[tauri::command]
pub async fn history_delete(
    state: State<'_, HistoryManager>,
    command: String,
) -> Result<(), String> {
    let manager = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || manager.delete(&command))
        .await
        .map_err(|err| format!("History delete task failed: {err}"))?
}

/// Clears EinsTerm's stored command history (optionally preserving pinned commands).
#[tauri::command]
pub async fn history_clear(
    state: State<'_, HistoryManager>,
    keep_pinned: bool,
) -> Result<usize, String> {
    let manager = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || manager.clear(keep_pinned))
        .await
        .map_err(|err| format!("History clear task failed: {err}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_history_manager() -> (HistoryManager, PathBuf) {
        let dir = std::env::temp_dir().join(format!("einsterm-hist-test-{}", Uuid::new_v4()));
        let path = dir.join("history.json");
        (HistoryManager::with_path(path.clone()), dir)
    }

    #[test]
    fn record_dedups_ignores_space_prefixed_and_preserves_pinned_on_prune() {
        let (manager, dir) = temp_history_manager();

        manager
            .record_at(
                HistoryRecordRequest {
                    command: " secret-token-cmd".to_string(),
                    cwd: "C:/repo".to_string(),
                    profile_id: None,
                    exit_code: Some(0),
                    max_entries: 100,
                    ignore_space_prefixed: true,
                },
                1000,
            )
            .expect("space-prefixed should succeed");

        manager
            .record_at(
                HistoryRecordRequest {
                    command: "cargo test".to_string(),
                    cwd: "C:/repo".to_string(),
                    profile_id: None,
                    exit_code: Some(0),
                    max_entries: 100,
                    ignore_space_prefixed: true,
                },
                2000,
            )
            .expect("record 1");

        manager
            .record_at(
                HistoryRecordRequest {
                    command: "cargo test".to_string(),
                    cwd: "C:/repo".to_string(),
                    profile_id: None,
                    exit_code: Some(1),
                    max_entries: 100,
                    ignore_space_prefixed: true,
                },
                3000,
            )
            .expect("record 2 dedup");

        assert!(
            manager
                .toggle_pin("cargo test", "C:/repo", None)
                .expect("should pin")
        );

        for idx in 0..105 {
            manager
                .record_at(
                    HistoryRecordRequest {
                        command: format!("echo cmd-{idx}"),
                        cwd: "C:/repo".to_string(),
                        profile_id: None,
                        exit_code: Some(0),
                        max_entries: 100,
                        ignore_space_prefixed: true,
                    },
                    4000 + idx as u64,
                )
                .expect("record filler");
        }

        let resp = manager.query_with_native_paths(
            HistoryQueryRequest {
                query: String::new(),
                scope: "pinned".to_string(),
                cwd: Some("C:/repo".to_string()),
                profile_id: None,
                include_native_shell: false,
                limit: Some(50),
                sort_mode: None,
            },
            Some(&[]),
        );

        assert_eq!(resp.entries.len(), 1);
        assert_eq!(resp.entries[0].command, "cargo test");
        assert_eq!(resp.entries[0].run_count, 2);
        assert_eq!(resp.entries[0].last_exit_code, Some(1));
        assert!(resp.entries[0].pinned);

        let all_resp = manager.query_with_native_paths(
            HistoryQueryRequest {
                query: "secret".to_string(),
                scope: "global".to_string(),
                cwd: None,
                profile_id: None,
                include_native_shell: false,
                limit: Some(50),
                sort_mode: None,
            },
            Some(&[]),
        );
        assert!(all_resp.entries.is_empty());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn scope_filtering_and_fallback_to_global_work() {
        let (manager, dir) = temp_history_manager();

        manager
            .record_at(
                HistoryRecordRequest {
                    command: "npm run dev".to_string(),
                    cwd: "C:/alpha".to_string(),
                    profile_id: Some("prof-web".to_string()),
                    exit_code: Some(0),
                    max_entries: 1000,
                    ignore_space_prefixed: true,
                },
                1000,
            )
            .unwrap();
        manager
            .record_at(
                HistoryRecordRequest {
                    command: "cargo clippy".to_string(),
                    cwd: "C:/beta".to_string(),
                    profile_id: Some("prof-rust".to_string()),
                    exit_code: Some(0),
                    max_entries: 1000,
                    ignore_space_prefixed: true,
                },
                2000,
            )
            .unwrap();

        let folder_alpha = manager.query_with_native_paths(
            HistoryQueryRequest {
                query: String::new(),
                scope: "folder".to_string(),
                cwd: Some("C:/alpha".to_string()),
                profile_id: Some("prof-web".to_string()),
                include_native_shell: false,
                limit: Some(50),
                sort_mode: None,
            },
            Some(&[]),
        );
        assert_eq!(folder_alpha.effective_scope, "folder");
        assert!(!folder_alpha.fallback_to_global);
        assert_eq!(folder_alpha.entries.len(), 1);
        assert_eq!(folder_alpha.entries[0].command, "npm run dev");

        let folder_empty = manager.query_with_native_paths(
            HistoryQueryRequest {
                query: String::new(),
                scope: "folder".to_string(),
                cwd: Some("C:/gamma".to_string()),
                profile_id: None,
                include_native_shell: false,
                limit: Some(50),
                sort_mode: None,
            },
            Some(&[]),
        );
        assert_eq!(folder_empty.effective_scope, "global");
        assert!(folder_empty.fallback_to_global);
        assert_eq!(folder_empty.entries.len(), 2);

        let profile_rust = manager.query_with_native_paths(
            HistoryQueryRequest {
                query: String::new(),
                scope: "profile".to_string(),
                cwd: Some("C:/beta".to_string()),
                profile_id: Some("prof-rust".to_string()),
                include_native_shell: false,
                limit: Some(50),
                sort_mode: None,
            },
            Some(&[]),
        );
        assert_eq!(profile_rust.effective_scope, "profile");
        assert_eq!(profile_rust.entries.len(), 1);
        assert_eq!(profile_rust.entries[0].command, "cargo clippy");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn fuzzy_prefix_and_multitoken_matching_ranks_prefix_first() {
        let (manager, dir) = temp_history_manager();
        for (idx, cmd) in [
            "echo run git status now",
            "git commit -m 'fix'",
            "git status --short",
        ]
        .iter()
        .enumerate()
        {
            manager
                .record_at(
                    HistoryRecordRequest {
                        command: (*cmd).to_string(),
                        cwd: "C:/repo".to_string(),
                        profile_id: None,
                        exit_code: Some(0),
                        max_entries: 1000,
                        ignore_space_prefixed: true,
                    },
                    1000 + idx as u64,
                )
                .unwrap();
        }

        let prefix = manager.query_with_native_paths(
            HistoryQueryRequest {
                query: "git st".to_string(),
                scope: "global".to_string(),
                cwd: Some("C:/repo".to_string()),
                profile_id: None,
                include_native_shell: false,
                limit: Some(10),
                sort_mode: None,
            },
            Some(&[]),
        );
        assert_eq!(prefix.entries.len(), 2);
        assert_eq!(prefix.entries[0].command, "git status --short");

        let multitoken = manager.query_with_native_paths(
            HistoryQueryRequest {
                query: "git fix".to_string(),
                scope: "global".to_string(),
                cwd: Some("C:/repo".to_string()),
                profile_id: None,
                include_native_shell: false,
                limit: Some(10),
                sort_mode: None,
            },
            Some(&[]),
        );
        assert_eq!(multitoken.entries.len(), 1);
        assert_eq!(multitoken.entries[0].command, "git commit -m 'fix'");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn promotes_native_shell_command_on_pin_and_suppresses_on_delete() {
        let (manager, dir) = temp_history_manager();
        fs::create_dir_all(&dir).unwrap();
        let native_file = dir.join("ConsoleHost_history.txt");
        fs::write(&native_file, "git log --oneline\nrm -rf bad-cmd\n").unwrap();
        let native_paths = [native_file];

        assert!(
            manager
                .toggle_pin("git log --oneline", "C:/repo", None)
                .expect("should promote and pin")
        );

        manager
            .delete("rm -rf bad-cmd")
            .expect("should suppress deleted shell command");

        let resp = manager.query_with_native_paths(
            HistoryQueryRequest {
                query: String::new(),
                scope: "global".to_string(),
                cwd: Some("C:/repo".to_string()),
                profile_id: None,
                include_native_shell: true,
                limit: Some(50),
                sort_mode: None,
            },
            Some(&native_paths),
        );

        assert_eq!(resp.entries.len(), 1);
        assert_eq!(resp.entries[0].command, "git log --oneline");
        assert!(resp.entries[0].pinned);
        assert_eq!(resp.entries[0].source, "einsterm");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_zsh_bash_fish_and_psreadline_histories() {
        let ps = parse_psreadline_history("git status\r\necho `\r\nhello\r\n");
        assert_eq!(
            ps,
            vec![
                ("git status".to_string(), 0),
                ("echo \nhello".to_string(), 0)
            ]
        );

        let zsh = parse_zsh_history(": 1700000000:0;cargo build\nplain-cmd\n");
        assert_eq!(
            zsh,
            vec![
                ("cargo build".to_string(), 1_700_000_000_000),
                ("plain-cmd".to_string(), 0),
            ]
        );

        let bash = parse_bash_history("#1700000100\nls -la\npwd\n");
        assert_eq!(
            bash,
            vec![
                ("ls -la".to_string(), 1_700_000_100_000),
                ("pwd".to_string(), 0),
            ]
        );

        let fish = parse_fish_history("- cmd: docker ps\n  when: 1700000200\n- cmd: echo a\\\\b\n");
        assert_eq!(
            fish,
            vec![
                ("docker ps".to_string(), 1_700_000_200_000),
                ("echo a\\b".to_string(), 0),
            ]
        );
    }

    #[test]
    fn query_recent_sort_mode_orders_strictly_by_timestamp() {
        let (manager, dir) = temp_history_manager();

        for idx in 0..5 {
            manager
                .record_at(
                    HistoryRecordRequest {
                        command: "frequent-old-cmd".to_string(),
                        cwd: "C:/repo".to_string(),
                        profile_id: None,
                        exit_code: Some(0),
                        max_entries: 1000,
                        ignore_space_prefixed: true,
                    },
                    1000 + idx as u64,
                )
                .unwrap();
        }

        manager
            .record_at(
                HistoryRecordRequest {
                    command: "latest-single-cmd".to_string(),
                    cwd: "C:/repo".to_string(),
                    profile_id: None,
                    exit_code: Some(0),
                    max_entries: 1000,
                    ignore_space_prefixed: true,
                },
                5000,
            )
            .unwrap();

        let recent_resp = manager.query_with_native_paths(
            HistoryQueryRequest {
                query: String::new(),
                scope: "folder".to_string(),
                cwd: Some("C:/repo".to_string()),
                profile_id: None,
                include_native_shell: false,
                limit: Some(10),
                sort_mode: Some("recent".to_string()),
            },
            Some(&[]),
        );

        assert_eq!(recent_resp.entries.len(), 2);
        assert_eq!(recent_resp.entries[0].command, "latest-single-cmd");
        assert_eq!(recent_resp.entries[1].command, "frequent-old-cmd");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn query_does_not_match_scattered_non_contiguous_letters() {
        let (manager, dir) = temp_history_manager();

        for (idx, cmd) in [
            "try { if (Get-Module -Name PSReadLine) {} }",
            "tar -xvf elements-set.gz",
            "cargo test --quiet",
            "git status --short",
        ]
        .iter()
        .enumerate()
        {
            manager
                .record_at(
                    HistoryRecordRequest {
                        command: (*cmd).to_string(),
                        cwd: "C:/repo".to_string(),
                        profile_id: None,
                        exit_code: Some(0),
                        max_entries: 1000,
                        ignore_space_prefixed: true,
                    },
                    1000 + idx as u64,
                )
                .unwrap();
        }

        let test_resp = manager.query_with_native_paths(
            HistoryQueryRequest {
                query: "test".to_string(),
                scope: "global".to_string(),
                cwd: Some("C:/repo".to_string()),
                profile_id: None,
                include_native_shell: false,
                limit: Some(20),
                sort_mode: None,
            },
            Some(&[]),
        );
        assert_eq!(test_resp.entries.len(), 1);
        assert_eq!(test_resp.entries[0].command, "cargo test --quiet");

        let multitoken_resp = manager.query_with_native_paths(
            HistoryQueryRequest {
                query: "git st".to_string(),
                scope: "global".to_string(),
                cwd: Some("C:/repo".to_string()),
                profile_id: None,
                include_native_shell: false,
                limit: Some(20),
                sort_mode: None,
            },
            Some(&[]),
        );
        assert_eq!(multitoken_resp.entries.len(), 1);
        assert_eq!(multitoken_resp.entries[0].command, "git status --short");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn filters_and_purges_internal_shell_bootstrap_hook() {
        let dir = std::env::temp_dir().join(format!("einsterm-hist-hook-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("history.json");

        let legacy_store = HistoryStoreData {
            entries: vec![
                HistoryEntry {
                    id: "hook-1".to_string(),
                    command: "try { if (Get-Module -Name PSReadLine) {} }; $global:__et_p = $function:prompt; $global:__et_hid = 0".to_string(),
                    cwd: "C:/repo".to_string(),
                    profile_id: None,
                    timestamp_ms: 1000,
                    run_count: 1,
                    last_exit_code: Some(0),
                    pinned: false,
                    source: "einsterm".to_string(),
                },
                HistoryEntry {
                    id: "cmd-1".to_string(),
                    command: "npm run build".to_string(),
                    cwd: "C:/repo".to_string(),
                    profile_id: None,
                    timestamp_ms: 2000,
                    run_count: 1,
                    last_exit_code: Some(0),
                    pinned: false,
                    source: "einsterm".to_string(),
                },
            ],
            suppressed_shell_commands: Vec::new(),
        };
        save_history_to(&path, &legacy_store).unwrap();

        let manager = HistoryManager::with_path(path.clone());
        manager
            .record_at(
                HistoryRecordRequest {
                    command: "try { if (Get-Module -Name PSReadLine) {} }; $global:__et_hid = 0".to_string(),
                    cwd: "C:/repo".to_string(),
                    profile_id: None,
                    exit_code: Some(0),
                    max_entries: 1000,
                    ignore_space_prefixed: true,
                },
                3000,
            )
            .unwrap();

        let resp = manager.query_with_native_paths(
            HistoryQueryRequest {
                query: String::new(),
                scope: "global".to_string(),
                cwd: Some("C:/repo".to_string()),
                profile_id: None,
                include_native_shell: false,
                limit: Some(20),
                sort_mode: None,
            },
            Some(&[]),
        );
        assert_eq!(resp.entries.len(), 1);
        assert_eq!(resp.entries[0].command, "npm run build");

        let reloaded = load_history_from(&path);
        assert_eq!(reloaded.entries.len(), 1);
        assert_eq!(reloaded.entries[0].command, "npm run build");

        let _ = fs::remove_dir_all(&dir);
    }
}
