use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectorySuggestion {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryCompleteResponse {
    pub home_dir: Option<String>,
    pub exists: bool,
    pub suggestions: Vec<DirectorySuggestion>,
}

fn strip_verbatim_prefix(path: &Path) -> String {
    let raw = path.to_string_lossy();
    if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{rest}");
    }
    if let Some(rest) = raw.strip_prefix(r"\\?\") {
        return rest.to_string();
    }
    raw.into_owned()
}

fn expand_home_dir(input: &str) -> (PathBuf, bool) {
    let trimmed = input.trim();
    if trimmed == "~"
        && let Some(home) = dirs::home_dir()
    {
        return (home, true);
    }

    if let Some(rest) = trimmed
        .strip_prefix("~/")
        .or_else(|| trimmed.strip_prefix(r"~\"))
        && let Some(home) = dirs::home_dir()
    {
        let mut path = home;
        for part in rest.split(['/', '\\']) {
            if !part.is_empty() && part != "." {
                path.push(part);
            }
        }
        return (path, true);
    }

    (PathBuf::from(trimmed), false)
}

fn format_display_path(full_path: &Path, use_tilde: bool, sep_char: char) -> String {
    let normalized = strip_verbatim_prefix(full_path);
    if use_tilde && let Some(home) = dirs::home_dir() {
        let home_str = strip_verbatim_prefix(&home);
        let rel = full_path
            .strip_prefix(&home)
            .ok()
            .or_else(|| Path::new(&normalized).strip_prefix(Path::new(&home_str)).ok());
        if let Some(rel) = rel {
            let rel_str = rel
                .to_string_lossy()
                .replace(['/', '\\'], &sep_char.to_string());
            if rel_str.is_empty() {
                return "~".to_string();
            }
            return format!("~{sep_char}{rel_str}");
        }
    }
    normalized
}

fn resolve_completion_parts(input: &str) -> (PathBuf, String, bool, char) {
    let trimmed = input.trim();
    let sep_char = if trimmed.contains('\\') || cfg!(windows) && !trimmed.contains('/') {
        '\\'
    } else {
        '/'
    };
    let (expanded, used_tilde) = expand_home_dir(trimmed);

    if trimmed == "~" || trimmed.ends_with('/') || trimmed.ends_with('\\') {
        if expanded.as_os_str().to_string_lossy().ends_with(':') {
            return (
                PathBuf::from(format!("{}\\", expanded.to_string_lossy())),
                String::new(),
                used_tilde,
                sep_char,
            );
        }
        return (expanded, String::new(), used_tilde, sep_char);
    }

    // Handle bare Windows drive letter like "C:" -> list C:\
    let exp_str = expanded.to_string_lossy();
    if cfg!(windows) && exp_str.len() == 2 && exp_str.as_bytes()[1] == b':' {
        return (
            PathBuf::from(format!("{exp_str}\\")),
            String::new(),
            used_tilde,
            sep_char,
        );
    }

    if let Some(last_sep) = trimmed.rfind(['/', '\\']) {
        let prefix = trimmed[last_sep + 1..].to_string();
        let before_sep = &trimmed[..last_sep];
        let raw_parent = if last_sep == 0 || before_sep.ends_with(':') {
            &trimmed[..=last_sep]
        } else {
            before_sep
        };
        let (parent, _) = expand_home_dir(raw_parent);
        return (parent, prefix, used_tilde, sep_char);
    }

    (PathBuf::from("."), trimmed.to_string(), used_tilde, sep_char)
}

/// Validates a typed directory path and returns immediate subdirectory completions.
pub fn complete_directories(input: &str, limit: usize) -> DirectoryCompleteResponse {
    let home_dir = dirs::home_dir().map(|p| strip_verbatim_prefix(&p));
    let trimmed = input.trim();

    if trimmed.is_empty() {
        return DirectoryCompleteResponse {
            home_dir,
            exists: true,
            suggestions: Vec::new(),
        };
    }

    let (expanded, _) = expand_home_dir(trimmed);
    let exists = expanded.is_dir();

    let (parent_dir, prefix, used_tilde, sep_char) = resolve_completion_parts(trimmed);
    let mut suggestions = Vec::new();

    if parent_dir.is_dir()
        && let Ok(entries) = fs::read_dir(&parent_dir)
    {
        let prefix_lower = prefix.to_lowercase();
        let allow_hidden = prefix.starts_with('.');

        for entry in entries.flatten() {
            let entry_path = entry.path();
            if !entry_path.is_dir() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            if !allow_hidden && name.starts_with('.') {
                continue;
            }
            if !prefix_lower.is_empty() && !name.to_lowercase().starts_with(&prefix_lower) {
                continue;
            }

            suggestions.push(DirectorySuggestion {
                name,
                path: format_display_path(&entry_path, used_tilde, sep_char),
            });
        }
    }

    suggestions.sort_by_key(|a| a.name.to_lowercase());
    suggestions.truncate(limit.clamp(1, 50));

    DirectoryCompleteResponse {
        home_dir,
        exists,
        suggestions,
    }
}

fn resolve_initial_directory(initial_dir: Option<&str>) -> Option<PathBuf> {
    if let Some(raw) = initial_dir.map(str::trim).filter(|s| !s.is_empty()) {
        let (mut current, _) = expand_home_dir(raw);
        loop {
            if current.is_dir() {
                return Some(current);
            }
            if !current.pop() {
                break;
            }
        }
    }
    dirs::home_dir().filter(|p| p.is_dir())
}

/// Opens the native OS folder selection dialog and returns the selected directory path.
pub fn pick_directory_native(
    owner_hwnd_raw: isize,
    initial_dir: Option<&str>,
) -> Result<Option<String>, String> {
    let initial = resolve_initial_directory(initial_dir);

    #[cfg(target_os = "windows")]
    {
        pick_directory_windows(owner_hwnd_raw, initial)
    }

    #[cfg(target_os = "macos")]
    {
        let _ = owner_hwnd_raw;
        pick_directory_macos(initial)
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = owner_hwnd_raw;
        pick_directory_linux(initial)
    }
}

#[cfg(target_os = "windows")]
fn pick_directory_windows(
    owner_hwnd_raw: isize,
    initial: Option<PathBuf>,
) -> Result<Option<String>, String> {
    std::thread::spawn(move || -> Result<Option<String>, String> {
        use std::ffi::c_void;
        use windows::Win32::Foundation::{ERROR_CANCELLED, HWND};
        use windows::Win32::System::Com::{
            CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
            CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize,
        };
        use windows::Win32::UI::Shell::{
            FOS_FORCEFILESYSTEM, FOS_PATHMUSTEXIST, FOS_PICKFOLDERS, FileOpenDialog, IFileOpenDialog,
            IShellItem, SHCreateItemFromParsingName, SIGDN_FILESYSPATH,
        };
        use windows::core::{HSTRING, PCWSTR};

        unsafe {
            let hr_init = CoInitializeEx(
                None,
                COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE,
            );
            let should_uninit = hr_init.is_ok();
            if hr_init.is_err() {
                return Err(format!("Failed to initialize Windows COM dialog: {hr_init:?}"));
            }

            let result = (|| -> Result<Option<String>, String> {
                let dialog: IFileOpenDialog =
                    CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)
                        .map_err(|e| format!("Failed to create folder picker dialog: {e}"))?;

                let options = dialog
                    .GetOptions()
                    .map_err(|e| format!("Failed to read dialog options: {e}"))?;
                dialog
                    .SetOptions(
                        options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST,
                    )
                    .map_err(|e| format!("Failed to configure folder picker: {e}"))?;

                let title = HSTRING::from("Select Working Directory");
                let _ = dialog.SetTitle(PCWSTR(title.as_ptr()));

                if let Some(dir) = initial.as_ref() {
                    let dir_hstring = HSTRING::from(strip_verbatim_prefix(dir));
                    if let Ok(item) = SHCreateItemFromParsingName::<_, _, IShellItem>(
                        PCWSTR(dir_hstring.as_ptr()),
                        None,
                    ) {
                        let _ = dialog.SetFolder(&item);
                    }
                }

                let owner = if owner_hwnd_raw != 0 {
                    Some(HWND(owner_hwnd_raw as *mut c_void))
                } else {
                    None
                };

                if let Err(err) = dialog.Show(owner) {
                    if err.code() == ERROR_CANCELLED.to_hresult() {
                        return Ok(None);
                    }
                    return Err(format!("Folder picker failed: {err}"));
                }

                let item = dialog
                    .GetResult()
                    .map_err(|e| format!("Failed to retrieve selected folder: {e}"))?;
                let pwstr = item
                    .GetDisplayName(SIGDN_FILESYSPATH)
                    .map_err(|e| format!("Failed to read selected folder path: {e}"))?;

                let selected = pwstr
                    .to_string()
                    .map_err(|e| format!("Invalid UTF-16 folder path: {e}"));
                CoTaskMemFree(Some(pwstr.0 as *const c_void));

                selected.map(|path| Some(strip_verbatim_prefix(Path::new(&path))))
            })();

            if should_uninit {
                CoUninitialize();
            }

            result
        }
    })
    .join()
    .map_err(|_| "Folder picker thread panicked".to_string())?
}

#[cfg(target_os = "macos")]
fn pick_directory_macos(initial: Option<PathBuf>) -> Result<Option<String>, String> {
    use std::process::Command;

    let script = if initial.is_some() {
        r#"on run argv
set defaultPath to POSIX file (item 1 of argv)
set chosenFolder to choose folder with prompt "Select Working Directory" default location defaultPath
return POSIX path of chosenFolder
end run"#
    } else {
        r#"set chosenFolder to choose folder with prompt "Select Working Directory"
return POSIX path of chosenFolder"#
    };

    let mut cmd = Command::new("osascript");
    cmd.arg("-e").arg(script);
    if let Some(dir) = initial {
        cmd.arg(strip_verbatim_prefix(&dir));
    }

    let output = cmd
        .output()
        .map_err(|e| format!("Failed to launch macOS folder picker: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        if stderr.contains("-128") {
            return Ok(None);
        }
        return Err(format!("Folder picker failed: {}", stderr.trim()));
    }

    let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if chosen.is_empty() {
        Ok(None)
    } else {
        Ok(Some(chosen))
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn pick_directory_linux(initial: Option<PathBuf>) -> Result<Option<String>, String> {
    use std::process::Command;

    let mut zenity = Command::new("zenity");
    zenity
        .arg("--file-selection")
        .arg("--directory")
        .arg("--title=Select Working Directory");
    if let Some(dir) = initial.as_ref() {
        zenity.arg(format!("--filename={}/", strip_verbatim_prefix(dir)));
    }

    if let Ok(output) = zenity.output() {
        if output.status.success() {
            let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
            return Ok((!chosen.is_empty()).then_some(chosen));
        }
        if output.status.code() == Some(1) {
            return Ok(None);
        }
    }

    let mut kdialog = Command::new("kdialog");
    kdialog.arg("--getexistingdirectory");
    if let Some(dir) = initial.as_ref() {
        kdialog.arg(strip_verbatim_prefix(dir));
    }
    kdialog.arg("--title").arg("Select Working Directory");

    let output = kdialog
        .output()
        .map_err(|_| "No native folder picker (zenity or kdialog) available on this system".to_string())?;
    if !output.status.success() {
        return Ok(None);
    }

    let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Ok((!chosen.is_empty()).then_some(chosen))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "einsterm-dir-test-{label}-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&dir).expect("create temp test dir");
        dir
    }

    #[test]
    fn empty_input_returns_exists_true_and_empty_suggestions() {
        let res = complete_directories("   ", 20);
        assert!(res.exists);
        assert!(res.suggestions.is_empty());
    }

    #[test]
    fn trailing_separator_lists_only_non_hidden_subdirectories() {
        let root = make_temp_dir("trailing");
        fs::create_dir_all(root.join("alpha")).unwrap();
        fs::create_dir_all(root.join("Beta")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(root.join("file.txt"), "hello").unwrap();

        let query = format!("{}{}", root.display(), std::path::MAIN_SEPARATOR);
        let res = complete_directories(&query, 20);
        assert!(res.exists);
        let names: Vec<&str> = res.suggestions.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, vec!["alpha", "Beta"]);

        let hidden_query = format!("{query}.");
        let hidden_res = complete_directories(&hidden_query, 20);
        let hidden_names: Vec<&str> = hidden_res
            .suggestions
            .iter()
            .map(|s| s.name.as_str())
            .collect();
        assert_eq!(hidden_names, vec![".git"]);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn prefix_filtering_is_case_insensitive_and_reports_exists_accurately() {
        let root = make_temp_dir("prefix");
        fs::create_dir_all(root.join("ProjectAlpha")).unwrap();
        fs::create_dir_all(root.join("projectBeta")).unwrap();
        fs::create_dir_all(root.join("other")).unwrap();

        let partial = root.join("pro");
        let res = complete_directories(&partial.to_string_lossy(), 20);
        assert!(!res.exists);
        let names: Vec<&str> = res.suggestions.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, vec!["ProjectAlpha", "projectBeta"]);

        let exact = root.join("ProjectAlpha");
        let exact_res = complete_directories(&exact.to_string_lossy(), 20);
        assert!(exact_res.exists);
        assert_eq!(exact_res.suggestions.len(), 1);
        assert_eq!(exact_res.suggestions[0].name, "ProjectAlpha");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn nonexistent_parent_returns_exists_false_and_empty_suggestions() {
        let root = make_temp_dir("missing");
        let _ = fs::remove_dir_all(&root);
        let missing = root.join("does-not-exist").join("sub");
        let res = complete_directories(&missing.to_string_lossy(), 20);
        assert!(!res.exists);
        assert!(res.suggestions.is_empty());
    }
}
