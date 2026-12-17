use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

const VALID_THEMES: [&str; 4] = ["obsidian", "paper", "glass", "midnight"];
const VALID_CURSOR_STYLES: [&str; 3] = ["block", "bar", "underline"];
const VALID_SUGGESTION_ACCEPT_KEYS: [&str; 3] = ["tab", "right", "both"];
const VALID_HISTORY_ARROW_MODES: [&str; 3] = ["popup", "prefix", "native"];
const VALID_HISTORY_SCOPES: [&str; 3] = ["folder", "profile", "global"];
const VALID_HISTORY_ENTER_ACTIONS: [&str; 2] = ["insert", "run"];

fn default_true() -> bool {
    true
}

fn default_scrollback_lines() -> u32 {
    5000
}

fn default_font_size() -> u8 {
    13
}

fn default_cursor_style() -> String {
    "block".to_string()
}

fn default_history_scope() -> String {
    "global".to_string()
}

fn default_history_enter_action() -> String {
    "insert".to_string()
}

fn default_history_max_entries() -> usize {
    10_000
}

fn default_suggestion_accept_key() -> String {
    "both".to_string()
}

fn default_history_arrow_mode() -> String {
    "popup".to_string()
}

/// Global terminal behavior and command history preferences.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneralSettings {
    #[serde(default = "default_scrollback_lines")]
    pub scrollback_lines: u32,
    #[serde(default = "default_font_size")]
    pub font_size: u8,
    #[serde(default = "default_cursor_style")]
    pub cursor_style: String,
    #[serde(default = "default_true")]
    pub cursor_blink: bool,
    #[serde(default = "default_true")]
    pub inline_suggestions: bool,
    #[serde(default = "default_suggestion_accept_key")]
    pub suggestion_accept_key: String,
    #[serde(default = "default_history_arrow_mode")]
    pub history_arrow_mode: String,
    #[serde(default = "default_history_scope")]
    pub history_default_scope: String,
    #[serde(default = "default_history_enter_action")]
    pub history_enter_action: String,
    #[serde(default = "default_history_max_entries")]
    pub history_max_entries: usize,
    #[serde(default = "default_true")]
    pub include_native_shell_history: bool,
    #[serde(default = "default_true")]
    pub ignore_space_prefixed: bool,
    #[serde(default = "default_true")]
    pub restore_open_profiles: bool,
}

impl Default for GeneralSettings {
    fn default() -> Self {
        Self {
            scrollback_lines: default_scrollback_lines(),
            font_size: default_font_size(),
            cursor_style: default_cursor_style(),
            cursor_blink: true,
            inline_suggestions: true,
            suggestion_accept_key: default_suggestion_accept_key(),
            history_arrow_mode: default_history_arrow_mode(),
            history_default_scope: default_history_scope(),
            history_enter_action: default_history_enter_action(),
            history_max_entries: default_history_max_entries(),
            include_native_shell_history: true,
            ignore_space_prefixed: true,
            restore_open_profiles: true,
        }
    }
}

impl GeneralSettings {
    fn sanitized(mut self) -> Self {
        self.scrollback_lines = self.scrollback_lines.clamp(500, 50_000);
        self.font_size = self.font_size.clamp(11, 20);
        if !VALID_CURSOR_STYLES.contains(&self.cursor_style.as_str()) {
            self.cursor_style = default_cursor_style();
        }
        if !VALID_SUGGESTION_ACCEPT_KEYS.contains(&self.suggestion_accept_key.as_str()) {
            self.suggestion_accept_key = default_suggestion_accept_key();
        }
        if !VALID_HISTORY_ARROW_MODES.contains(&self.history_arrow_mode.as_str()) {
            self.history_arrow_mode = default_history_arrow_mode();
        }
        if !VALID_HISTORY_SCOPES.contains(&self.history_default_scope.as_str()) {
            self.history_default_scope = default_history_scope();
        }
        if !VALID_HISTORY_ENTER_ACTIONS.contains(&self.history_enter_action.as_str()) {
            self.history_enter_action = default_history_enter_action();
        }
        self.history_max_entries = self.history_max_entries.clamp(100, 50_000);
        self
    }
}

/// Configuration template for a single terminal cell inside a workspace layout.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalTemplate {
    pub id: String,
    pub col: u8,
    pub row: u8,
    pub col_span: u8,
    pub row_span: u8,
    pub label: String,
    #[serde(default)]
    pub cwd: String,
    #[serde(default)]
    pub startup_command: Option<String>,
}

/// Grid dimensions, default sidebar visibility, and terminal templates for a workspace.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceLayoutConfig {
    pub cols: u8,
    pub rows: u8,
    #[serde(default)]
    pub left_open: bool,
    #[serde(default)]
    pub right_open: bool,
    #[serde(default)]
    pub terminals: Vec<TerminalTemplate>,
}

/// Named reusable workspace profile persisted in config.json.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceProfile {
    pub id: String,
    pub name: String,
    pub color: String,
    #[serde(flatten)]
    pub layout: WorkspaceLayoutConfig,
}

/// Top-level persisted EinsTerm application configuration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub theme: String,
    pub default_workspace: WorkspaceLayoutConfig,
    #[serde(default)]
    pub profiles: Vec<WorkspaceProfile>,
    #[serde(default)]
    pub general: GeneralSettings,
    #[serde(default)]
    pub onboarding_dismissed: bool,
    #[serde(default)]
    pub last_session_profile_ids: Vec<String>,
    #[serde(default)]
    pub last_active_profile_id: Option<String>,
}

/// Persisted configuration paired with whether `config.json` existed on disk.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedConfig {
    #[serde(flatten)]
    pub config: AppConfig,
    pub is_first_launch: bool,
}

impl Default for WorkspaceLayoutConfig {
    fn default() -> Self {
        Self {
            cols: 2,
            rows: 2,
            left_open: false,
            right_open: false,
            terminals: vec![TerminalTemplate {
                id: "default-t1".to_string(),
                col: 0,
                row: 0,
                col_span: 1,
                row_span: 1,
                label: "Shell 1".to_string(),
                cwd: String::new(),
                startup_command: None,
            }],
        }
    }
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            theme: "obsidian".to_string(),
            default_workspace: WorkspaceLayoutConfig::default(),
            profiles: Vec::new(),
            general: GeneralSettings::default(),
            onboarding_dismissed: false,
            last_session_profile_ids: Vec::new(),
            last_active_profile_id: None,
        }
    }
}

impl WorkspaceLayoutConfig {
    fn sanitized(mut self) -> Self {
        self.cols = self.cols.clamp(1, 4);
        self.rows = self.rows.clamp(1, 4);

        let cols = self.cols;
        let rows = self.rows;

        self.terminals = self
            .terminals
            .into_iter()
            .filter(|t| t.col < cols && t.row < rows)
            .map(|mut t| {
                t.col_span = t.col_span.clamp(1, cols - t.col);
                t.row_span = t.row_span.clamp(1, rows - t.row);
                if t.label.trim().is_empty() {
                    t.label = "Shell".to_string();
                }
                t.cwd = t.cwd.trim().to_string();
                t.startup_command = t
                    .startup_command
                    .map(|cmd| cmd.trim().to_string())
                    .filter(|cmd| !cmd.is_empty());
                t
            })
            .collect();

        self
    }
}

impl AppConfig {
    /// Normalizes theme and layout bounds so persisted JSON is always safe to apply.
    pub fn sanitized(mut self) -> Self {
        if !VALID_THEMES.contains(&self.theme.as_str()) {
            self.theme = "obsidian".to_string();
        }
        self.default_workspace = self.default_workspace.sanitized();
        self.profiles = self
            .profiles
            .into_iter()
            .map(|mut profile| {
                if profile.name.trim().is_empty() {
                    profile.name = "Untitled Profile".to_string();
                }
                if profile.color.trim().is_empty() {
                    profile.color = "#3B82F6".to_string();
                }
                profile.layout = profile.layout.sanitized();
                profile
            })
            .collect();
        self.general = self.general.sanitized();
        let valid_profile_ids: Vec<&str> = self.profiles.iter().map(|p| p.id.as_str()).collect();
        self.last_session_profile_ids
            .retain(|id| valid_profile_ids.contains(&id.as_str()));
        self.last_session_profile_ids.truncate(10);
        if let Some(active_id) = &self.last_active_profile_id
            && !self.last_session_profile_ids.contains(active_id)
        {
            self.last_active_profile_id = None;
        }
        self
    }
}

/// Returns the OS-native path for EinsTerm's persisted `config.json`.
pub fn default_config_path() -> PathBuf {
    if let Some(base) = dirs::config_dir() {
        return base.join("einsterm").join("config.json");
    }
    PathBuf::from("einsterm-config.json")
}

/// Loads configuration from `path`, returning defaults when missing or malformed.
pub fn load_config_from(path: &Path) -> AppConfig {
    let Ok(raw) = fs::read_to_string(path) else {
        return AppConfig::default();
    };
    serde_json::from_str::<AppConfig>(&raw)
        .map(AppConfig::sanitized)
        .unwrap_or_default()
}

/// Loads configuration from `path` along with whether `config.json` was absent on disk.
pub fn load_config_with_status(path: &Path) -> LoadedConfig {
    if !path.exists() {
        return LoadedConfig {
            config: AppConfig::default(),
            is_first_launch: true,
        };
    }
    LoadedConfig {
        config: load_config_from(path),
        is_first_launch: false,
    }
}

/// Atomically writes `config` as pretty JSON to `path`.
pub fn save_config_to(path: &Path, config: &AppConfig) -> Result<(), String> {
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent)
            .map_err(|err| format!("Failed to create config directory: {err}"))?;
    }

    let clean = config.clone().sanitized();
    let json = serde_json::to_string_pretty(&clean)
        .map_err(|err| format!("Failed to serialize config: {err}"))?;

    let tmp_path = path.with_extension("json.tmp");
    if fs::write(&tmp_path, &json).is_ok() && fs::rename(&tmp_path, path).is_ok() {
        return Ok(());
    }

    let _ = fs::remove_file(&tmp_path);
    fs::write(path, json).map_err(|err| format!("Failed to write config file: {err}"))
}

/// Loads persisted application configuration from the OS config directory.
#[tauri::command]
pub async fn config_load() -> Result<LoadedConfig, String> {
    tauri::async_runtime::spawn_blocking(|| load_config_with_status(&default_config_path()))
        .await
        .map_err(|err| format!("Config load task failed: {err}"))
}

/// Saves application configuration to the OS config directory.
#[tauri::command]
pub async fn config_save(config: AppConfig) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || save_config_to(&default_config_path(), &config))
        .await
        .map_err(|err| format!("Config save task failed: {err}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn default_config_uses_obsidian_and_collapsed_sidebars() {
        let cfg = AppConfig::default();
        assert_eq!(cfg.theme, "obsidian");
        assert_eq!(cfg.default_workspace.cols, 2);
        assert_eq!(cfg.default_workspace.rows, 2);
        assert!(!cfg.default_workspace.left_open);
        assert!(!cfg.default_workspace.right_open);
        assert_eq!(cfg.default_workspace.terminals.len(), 1);
        assert!(cfg.profiles.is_empty());
        assert!(!cfg.onboarding_dismissed);
    }

    #[test]
    fn save_and_load_round_trip_with_profiles() {
        let dir = std::env::temp_dir().join(format!("einsterm-cfg-test-{}", Uuid::new_v4()));
        let path = dir.join("config.json");

        let config = AppConfig {
            theme: "midnight".to_string(),
            default_workspace: WorkspaceLayoutConfig::default(),
            general: GeneralSettings::default(),
            onboarding_dismissed: true,
            last_session_profile_ids: vec!["prof-1".to_string()],
            last_active_profile_id: Some("prof-1".to_string()),
            profiles: vec![WorkspaceProfile {
                id: "prof-1".to_string(),
                name: "Rust Core".to_string(),
                color: "#F59E0B".to_string(),
                layout: WorkspaceLayoutConfig {
                    cols: 2,
                    rows: 1,
                    left_open: true,
                    right_open: false,
                    terminals: vec![TerminalTemplate {
                        id: "t1".to_string(),
                        col: 0,
                        row: 0,
                        col_span: 1,
                        row_span: 1,
                        label: "Watch".to_string(),
                        cwd: "~/projects/einsterm".to_string(),
                        startup_command: Some("cargo test --quiet".to_string()),
                    }],
                },
            }],
        };

        save_config_to(&path, &config).expect("config should save");
        let loaded = load_config_from(&path);
        assert_eq!(loaded, config);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_json_falls_back_to_default() {
        let dir = std::env::temp_dir().join(format!("einsterm-cfg-bad-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("temp dir should exist");
        let path = dir.join("config.json");
        fs::write(&path, "{ not valid json").expect("should write corrupt fixture");

        let loaded = load_config_from(&path);
        assert_eq!(loaded, AppConfig::default());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn legacy_config_without_general_loads_with_defaults() {
        let dir = std::env::temp_dir().join(format!("einsterm-cfg-legacy-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("temp dir should exist");
        let path = dir.join("config.json");
        let legacy_json = r#"{
            "theme": "paper",
            "defaultWorkspace": {
                "cols": 2,
                "rows": 2,
                "leftOpen": false,
                "rightOpen": false,
                "terminals": []
            },
            "profiles": []
        }"#;
        fs::write(&path, legacy_json).expect("should write legacy fixture");

        let loaded = load_config_from(&path);
        assert_eq!(loaded.theme, "paper");
        assert_eq!(loaded.general, GeneralSettings::default());
        assert!(loaded.general.restore_open_profiles);
        assert!(!loaded.onboarding_dismissed);
        assert!(loaded.last_session_profile_ids.is_empty());
        assert_eq!(loaded.last_active_profile_id, None);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn load_config_with_status_detects_first_launch() {
        let dir = std::env::temp_dir().join(format!("einsterm-cfg-first-{}", Uuid::new_v4()));
        let path = dir.join("config.json");

        let before_save = load_config_with_status(&path);
        assert!(before_save.is_first_launch);
        assert_eq!(before_save.config, AppConfig::default());

        save_config_to(&path, &AppConfig::default()).expect("config should save");
        let after_save = load_config_with_status(&path);
        assert!(!after_save.is_first_launch);
        assert_eq!(after_save.config, AppConfig::default());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn general_settings_sanitizes_out_of_bounds_values() {
        let dirty = GeneralSettings {
            scrollback_lines: 10,
            font_size: 99,
            cursor_style: "invalid".to_string(),
            cursor_blink: false,
            inline_suggestions: false,
            suggestion_accept_key: "space".to_string(),
            history_arrow_mode: "bogus".to_string(),
            history_default_scope: "unknown".to_string(),
            history_enter_action: "explode".to_string(),
            history_max_entries: 5,
            include_native_shell_history: false,
            ignore_space_prefixed: false,
            restore_open_profiles: false,
        };

        let clean = dirty.sanitized();
        assert_eq!(clean.scrollback_lines, 500);
        assert_eq!(clean.font_size, 20);
        assert_eq!(clean.cursor_style, "block");
        assert!(!clean.cursor_blink);
        assert!(!clean.inline_suggestions);
        assert_eq!(clean.suggestion_accept_key, "both");
        assert_eq!(clean.history_arrow_mode, "popup");
        assert_eq!(clean.history_default_scope, "global");
        assert_eq!(clean.history_enter_action, "insert");
        assert_eq!(clean.history_max_entries, 100);
        assert!(!clean.include_native_shell_history);
        assert!(!clean.ignore_space_prefixed);
        assert!(!clean.restore_open_profiles);
    }

    #[test]
    fn sanitized_prunes_stale_session_profile_ids() {
        let dirty = AppConfig {
            theme: "obsidian".to_string(),
            default_workspace: WorkspaceLayoutConfig::default(),
            profiles: vec![WorkspaceProfile {
                id: "prof-keep".to_string(),
                name: "Keep".to_string(),
                color: "#3B82F6".to_string(),
                layout: WorkspaceLayoutConfig::default(),
            }],
            general: GeneralSettings::default(),
            onboarding_dismissed: true,
            last_session_profile_ids: vec![
                "prof-missing".to_string(),
                "prof-keep".to_string(),
            ],
            last_active_profile_id: Some("prof-missing".to_string()),
        };

        let clean = dirty.sanitized();
        assert_eq!(clean.last_session_profile_ids, vec!["prof-keep".to_string()]);
        assert_eq!(clean.last_active_profile_id, None);
    }

    #[test]
    fn legacy_general_with_prefix_history_arrows_defaults_arrow_mode_to_popup() {
        let dir = std::env::temp_dir().join(format!("einsterm-cfg-arrow-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("temp dir should exist");
        let path = dir.join("config.json");
        let legacy_json = r#"{
            "theme": "obsidian",
            "defaultWorkspace": {
                "cols": 2,
                "rows": 2,
                "leftOpen": false,
                "rightOpen": false,
                "terminals": []
            },
            "profiles": [],
            "general": {
                "prefixHistoryArrows": true,
                "fontSize": 14
            }
        }"#;
        fs::write(&path, legacy_json).expect("should write legacy fixture");

        let loaded = load_config_from(&path);
        assert_eq!(loaded.general.font_size, 14);
        assert_eq!(loaded.general.history_arrow_mode, "popup");

        let _ = fs::remove_dir_all(&dir);
    }
}
