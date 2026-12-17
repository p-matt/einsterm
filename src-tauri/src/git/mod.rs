use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};

use git2::{DiffOptions, ErrorCode, ObjectType, Patch, Repository, Status, StatusOptions};
use serde::Serialize;

const MAX_DIFF_FILE_BYTES: usize = 2 * 1024 * 1024;

/// Metadata for a discovered Git repository.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRepoInfo {
    pub root: String,
    pub name: String,
    pub branch: String,
}

/// Git working-tree / index status entry for a file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileStatus {
    pub path: String,
    pub abs_path: String,
    pub status: String,
    pub staged: bool,
    pub additions: usize,
    pub deletions: usize,
}

/// Combined repository info and file status list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRepoStatusResponse {
    pub repo: GitRepoInfo,
    pub files: Vec<GitFileStatus>,
}

/// Single line within a unified/inline diff.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub kind: String,
    pub old_num: Option<usize>,
    pub new_num: Option<usize>,
    pub text: String,
}

/// Full original vs current file payload and computed line diff.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileDiff {
    pub repo_root: String,
    pub path: String,
    pub abs_path: String,
    pub status: String,
    pub original_content: String,
    pub current_content: String,
    pub additions: usize,
    pub deletions: usize,
    pub is_binary: bool,
    pub lines: Vec<DiffLine>,
}

fn clean_path(path: &Path) -> PathBuf {
    let resolved = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    #[cfg(target_os = "windows")]
    {
        let raw = resolved.to_string_lossy();
        if let Some(stripped) = raw.strip_prefix(r"\\?\") {
            return PathBuf::from(stripped);
        }
    }
    resolved
}

fn repo_dedup_key(path: &Path) -> String {
    let cleaned = clean_path(path).display().to_string();
    #[cfg(target_os = "windows")]
    {
        cleaned.to_lowercase()
    }
    #[cfg(not(target_os = "windows"))]
    {
        cleaned
    }
}

fn to_posix_rel_path(rel: &Path) -> String {
    rel.components()
        .filter_map(|comp| match comp {
            Component::Normal(part) => Some(part.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn join_rel_path(root: &Path, rel_posix: &str) -> PathBuf {
    let mut joined = root.to_path_buf();
    for segment in rel_posix.split(['/', '\\']) {
        if !segment.is_empty() && segment != "." {
            joined.push(segment);
        }
    }
    joined
}

fn is_probably_binary(bytes: &[u8]) -> bool {
    let check_len = bytes.len().min(8192);
    bytes[..check_len].contains(&0)
}

fn resolve_branch_name(repo: &Repository) -> String {
    match repo.head() {
        Ok(head) => {
            if head.is_branch() {
                head.shorthand().unwrap_or("HEAD").to_string()
            } else if let Some(oid) = head.target() {
                let hex = oid.to_string();
                let short = hex.get(..7).unwrap_or(&hex);
                format!("detached@{short}")
            } else {
                "HEAD".to_string()
            }
        }
        Err(err) if err.code() == ErrorCode::UnbornBranch => repo
            .find_reference("HEAD")
            .ok()
            .and_then(|head_ref| {
                head_ref
                    .symbolic_target()
                    .map(|target| target.strip_prefix("refs/heads/").unwrap_or(target).to_string())
            })
            .unwrap_or_else(|| "main".to_string()),
        Err(_) => "HEAD".to_string(),
    }
}

fn build_repo_info(repo: &Repository, workdir: &Path) -> GitRepoInfo {
    let cleaned = clean_path(workdir);
    let name = cleaned
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| cleaned.display().to_string());

    GitRepoInfo {
        root: cleaned.display().to_string(),
        name,
        branch: resolve_branch_name(repo),
    }
}

fn map_status_code(status: Status) -> &'static str {
    if status.intersects(Status::WT_DELETED | Status::INDEX_DELETED) {
        "D"
    } else if status.intersects(Status::INDEX_RENAMED | Status::WT_RENAMED) {
        "R"
    } else if status.contains(Status::WT_NEW) {
        "U"
    } else if status.contains(Status::INDEX_NEW) {
        "A"
    } else {
        "M"
    }
}

fn normalize_newlines_for_diff(input: &str) -> String {
    if input.contains("\r\n") {
        input.replace("\r\n", "\n")
    } else {
        input.to_string()
    }
}

/// Discovers and deduplicates Git repositories across terminal working directories.
pub fn discover_repos(cwds: &[String]) -> Vec<GitRepoInfo> {
    let mut seen = HashSet::new();
    let mut repos = Vec::new();

    for cwd in cwds {
        let trimmed = cwd.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(repo) = Repository::discover(Path::new(trimmed)) else {
            continue;
        };
        let Some(workdir) = repo.workdir() else {
            continue;
        };
        let key = repo_dedup_key(workdir);
        if seen.insert(key) {
            repos.push(build_repo_info(&repo, workdir));
        }
    }

    repos
}

/// Returns branch metadata and changed/untracked file statuses for the repo containing `path`.
pub fn get_repo_status(path: &Path) -> Result<Option<GitRepoStatusResponse>, String> {
    let repo = match Repository::discover(path) {
        Ok(repo) => repo,
        Err(err) if err.code() == ErrorCode::NotFound => return Ok(None),
        Err(err) => return Err(format!("Failed to inspect Git repository: {err}")),
    };

    let Some(workdir_raw) = repo.workdir() else {
        return Ok(None);
    };
    let workdir = clean_path(workdir_raw);
    let repo_info = build_repo_info(&repo, &workdir);

    // Compute +/- line counts comparing HEAD tree (if present) against working tree + index.
    let head_tree = repo.head().ok().and_then(|head| head.peel_to_tree().ok());
    let mut diff_opts = DiffOptions::new();
    diff_opts
        .include_untracked(false)
        .recurse_untracked_dirs(false)
        .ignore_submodules(true);

    let mut stats_by_path: HashMap<String, (usize, usize)> = HashMap::new();
    if let Ok(diff) =
        repo.diff_tree_to_workdir_with_index(head_tree.as_ref(), Some(&mut diff_opts))
    {
        for idx in 0..diff.deltas().len() {
            let Some(delta) = diff.get_delta(idx) else {
                continue;
            };
            let rel_path = delta
                .new_file()
                .path()
                .or_else(|| delta.old_file().path())
                .map(to_posix_rel_path);
            let Some(rel_posix) = rel_path else {
                continue;
            };
            if let Ok(Some(patch)) = Patch::from_diff(&diff, idx)
                && let Ok((_, additions, deletions)) = patch.line_stats()
            {
                stats_by_path.insert(rel_posix, (additions, deletions));
            }
        }
    }

    let mut status_opts = StatusOptions::new();
    status_opts
        .include_untracked(true)
        .recurse_untracked_dirs(true)
        .include_ignored(false)
        .renames_head_to_index(true);

    let statuses = repo
        .statuses(Some(&mut status_opts))
        .map_err(|err| format!("Failed to read Git status: {err}"))?;

    let mut files = Vec::new();
    for entry in statuses.iter() {
        let status = entry.status();
        let Some(raw_rel) = entry.path() else {
            continue;
        };
        let rel_posix = to_posix_rel_path(Path::new(raw_rel));
        if rel_posix.is_empty() {
            continue;
        }

        let code = map_status_code(status);
        let staged = status.intersects(
            Status::INDEX_NEW
                | Status::INDEX_MODIFIED
                | Status::INDEX_DELETED
                | Status::INDEX_RENAMED
                | Status::INDEX_TYPECHANGE,
        );
        let abs_path = join_rel_path(&workdir, &rel_posix);

        let (additions, deletions) = if let Some(&(adds, dels)) = stats_by_path.get(&rel_posix) {
            (adds, dels)
        } else if code == "U" && abs_path.is_file() {
            let count = fs::metadata(&abs_path)
                .ok()
                .filter(|meta| meta.len() <= MAX_DIFF_FILE_BYTES as u64)
                .and_then(|_| fs::read(&abs_path).ok())
                .filter(|bytes| !is_probably_binary(bytes))
                .map(|bytes| String::from_utf8_lossy(&bytes).lines().count())
                .unwrap_or(0);
            (count, 0)
        } else {
            (0, 0)
        };

        files.push(GitFileStatus {
            path: rel_posix,
            abs_path: abs_path.display().to_string(),
            status: code.to_string(),
            staged,
            additions,
            deletions,
        });
    }

    files.sort_by_key(|f| f.path.to_lowercase());

    Ok(Some(GitRepoStatusResponse {
        repo: repo_info,
        files,
    }))
}

fn read_head_blob_bytes(repo: &Repository, rel_posix: &str) -> Result<Option<Vec<u8>>, String> {
    let Ok(head) = repo.head() else {
        return Ok(None);
    };
    let Ok(tree) = head.peel_to_tree() else {
        return Ok(None);
    };
    let Ok(entry) = tree.get_path(Path::new(rel_posix)) else {
        return Ok(None);
    };
    if entry.kind() != Some(ObjectType::Blob) {
        return Ok(None);
    }
    let blob = repo
        .find_blob(entry.id())
        .map_err(|err| format!("Failed to read HEAD blob for '{rel_posix}': {err}"))?;
    let bytes = blob.content();
    if bytes.len() > MAX_DIFF_FILE_BYTES {
        return Err(format!(
            "HEAD file '{rel_posix}' is too large to diff ({} bytes)",
            bytes.len()
        ));
    }
    Ok(Some(bytes.to_vec()))
}

fn read_working_tree_bytes(abs_path: &Path, rel_posix: &str) -> Result<Option<Vec<u8>>, String> {
    if !abs_path.is_file() {
        return Ok(None);
    }
    let meta = fs::metadata(abs_path)
        .map_err(|err| format!("Failed to inspect '{rel_posix}': {err}"))?;
    if meta.len() > MAX_DIFF_FILE_BYTES as u64 {
        return Err(format!(
            "File '{rel_posix}' is too large to diff ({} bytes)",
            meta.len()
        ));
    }
    let bytes =
        fs::read(abs_path).map_err(|err| format!("Failed to read '{rel_posix}': {err}"))?;
    Ok(Some(bytes))
}

/// Computes full HEAD-vs-working-tree diff lines and raw contents for inline editing.
pub fn get_file_diff(repo_root: &Path, relative_path: &str) -> Result<GitFileDiff, String> {
    let repo = Repository::discover(repo_root)
        .map_err(|err| format!("Failed to open repository '{}': {err}", repo_root.display()))?;
    let workdir_raw = repo
        .workdir()
        .ok_or_else(|| "Bare repositories are not supported".to_string())?;
    let workdir = clean_path(workdir_raw);
    let rel_posix = to_posix_rel_path(Path::new(&relative_path.replace('\\', "/")));
    if rel_posix.is_empty() {
        return Err("Relative file path cannot be empty".to_string());
    }

    let abs_path = join_rel_path(&workdir, &rel_posix);
    let abs_path_str = abs_path.display().to_string();
    let repo_root_str = workdir.display().to_string();

    let original_bytes = read_head_blob_bytes(&repo, &rel_posix)?;
    let current_bytes = read_working_tree_bytes(&abs_path, &rel_posix)?;

    let status = match (&original_bytes, &current_bytes) {
        (_, None) => "D".to_string(),
        (None, Some(_)) => match repo.status_file(Path::new(&rel_posix)) {
            Ok(st) if st.contains(Status::INDEX_NEW) => "A".to_string(),
            _ => "U".to_string(),
        },
        (Some(_), Some(_)) => match repo.status_file(Path::new(&rel_posix)) {
            Ok(st) if st != Status::CURRENT => map_status_code(st).to_string(),
            _ => "M".to_string(),
        },
    };

    if original_bytes
        .as_deref()
        .is_some_and(is_probably_binary)
        || current_bytes.as_deref().is_some_and(is_probably_binary)
    {
        return Ok(GitFileDiff {
            repo_root: repo_root_str,
            path: rel_posix,
            abs_path: abs_path_str,
            status,
            original_content: String::new(),
            current_content: String::new(),
            additions: 0,
            deletions: 0,
            is_binary: true,
            lines: Vec::new(),
        });
    }

    let original_content = original_bytes
        .as_deref()
        .map(|b| String::from_utf8_lossy(b).into_owned())
        .unwrap_or_default();
    let current_content = current_bytes
        .as_deref()
        .map(|b| String::from_utf8_lossy(b).into_owned())
        .unwrap_or_default();

    let orig_norm = normalize_newlines_for_diff(&original_content);
    let curr_norm = normalize_newlines_for_diff(&current_content);

    let max_lines = orig_norm
        .lines()
        .count()
        .max(curr_norm.lines().count())
        .saturating_add(16)
        .min(u32::MAX as usize) as u32;

    let mut diff_opts = DiffOptions::new();
    diff_opts.context_lines(max_lines);

    let patch = Patch::from_buffers(
        orig_norm.as_bytes(),
        Some(Path::new(&rel_posix)),
        curr_norm.as_bytes(),
        Some(Path::new(&rel_posix)),
        Some(&mut diff_opts),
    )
    .map_err(|err| format!("Failed to compute diff for '{rel_posix}': {err}"))?;

    let mut lines = Vec::new();
    let mut additions = 0usize;
    let mut deletions = 0usize;

    for hunk_idx in 0..patch.num_hunks() {
        let line_count = patch
            .num_lines_in_hunk(hunk_idx)
            .map_err(|err| format!("Failed to read diff hunk: {err}"))?;
        for line_idx in 0..line_count {
            let line = patch
                .line_in_hunk(hunk_idx, line_idx)
                .map_err(|err| format!("Failed to read diff line: {err}"))?;

            let kind = match line.origin() {
                '+' => {
                    additions += 1;
                    "add"
                }
                '-' => {
                    deletions += 1;
                    "del"
                }
                ' ' => "ctx",
                _ => continue,
            };

            let raw_text = String::from_utf8_lossy(line.content());
            let clean_text = raw_text
                .strip_suffix("\r\n")
                .or_else(|| raw_text.strip_suffix('\n'))
                .unwrap_or(&raw_text)
                .to_string();

            lines.push(DiffLine {
                kind: kind.to_string(),
                old_num: line.old_lineno().map(|n| n as usize),
                new_num: line.new_lineno().map(|n| n as usize),
                text: clean_text,
            });
        }
    }

    // If working tree matches HEAD (e.g., reverted edits on disk), expose context lines cleanly.
    if lines.is_empty() && !curr_norm.is_empty() {
        for (idx, line_text) in curr_norm.lines().enumerate() {
            let num = idx + 1;
            lines.push(DiffLine {
                kind: "ctx".to_string(),
                old_num: Some(num),
                new_num: Some(num),
                text: line_text.to_string(),
            });
        }
    }

    Ok(GitFileDiff {
        repo_root: repo_root_str,
        path: rel_posix,
        abs_path: abs_path_str,
        status,
        original_content,
        current_content,
        additions,
        deletions,
        is_binary: false,
        lines,
    })
}

/// Discovers unique Git repositories across open terminal working directories.
#[tauri::command]
pub async fn git_discover_repos(cwds: Vec<String>) -> Result<Vec<GitRepoInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || discover_repos(&cwds))
        .await
        .map_err(|err| format!("Git discovery task failed: {err}"))
}

/// Returns repository metadata and status entries for the repo containing `path`.
#[tauri::command]
pub async fn git_repo_status(path: String) -> Result<Option<GitRepoStatusResponse>, String> {
    tauri::async_runtime::spawn_blocking(move || get_repo_status(Path::new(&path)))
        .await
        .map_err(|err| format!("Git status task failed: {err}"))?
}

/// Computes inline diff data and editable file contents for `relative_path` inside `repo_root`.
#[tauri::command]
pub async fn git_file_diff(
    repo_root: String,
    relative_path: String,
) -> Result<GitFileDiff, String> {
    tauri::async_runtime::spawn_blocking(move || get_file_diff(Path::new(&repo_root), &relative_path))
        .await
        .map_err(|err| format!("Git diff task failed: {err}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use git2::Signature;
    use uuid::Uuid;

    fn init_temp_repo() -> (PathBuf, Repository) {
        let root = std::env::temp_dir().join(format!("einsterm-git-test-{}", Uuid::new_v4()));
        fs::create_dir_all(root.join("src")).expect("create src dir");
        let repo = Repository::init(&root).expect("init git repo");
        (root, repo)
    }

    fn commit_all(repo: &Repository, message: &str) {
        let mut index = repo.index().expect("repo index");
        index
            .add_all(["*"].iter(), git2::IndexAddOption::DEFAULT, None)
            .expect("stage files");
        index.write().expect("write index");

        let tree_id = index.write_tree().expect("write tree");
        let tree = repo.find_tree(tree_id).expect("find tree");
        let sig = Signature::now("EinsTerm Test", "test@einsterm.local").expect("signature");

        let parents = repo
            .head()
            .ok()
            .and_then(|head| head.peel_to_commit().ok())
            .into_iter()
            .collect::<Vec<_>>();
        let parent_refs = parents.iter().collect::<Vec<_>>();

        repo.commit(Some("HEAD"), &sig, &sig, message, &tree, &parent_refs)
            .expect("commit");
    }

    #[test]
    fn discovers_deduplicates_and_tracks_unborn_repo() {
        let (root, _repo) = init_temp_repo();
        let file_path = root.join("src").join("hello.rs");
        fs::write(&file_path, "fn main() {}\nprintln!(\"hi\");\n").expect("write hello.rs");

        let discovered = discover_repos(&[
            root.display().to_string(),
            root.join("src").display().to_string(),
        ]);
        assert_eq!(discovered.len(), 1);
        assert_eq!(
            clean_path(Path::new(&discovered[0].root)),
            clean_path(&root)
        );

        let status = get_repo_status(&root)
            .expect("status succeeds")
            .expect("repo detected");
        assert_eq!(status.files.len(), 1);
        assert_eq!(status.files[0].status, "U");
        assert_eq!(status.files[0].path, "src/hello.rs");
        assert_eq!(status.files[0].additions, 2);

        let diff = get_file_diff(&root, "src/hello.rs").expect("untracked diff");
        assert_eq!(diff.additions, 2);
        assert_eq!(diff.deletions, 0);
        assert!(diff.lines.iter().all(|l| l.kind == "add"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn computes_status_diff_and_recalculates_after_edit() {
        let (root, repo) = init_temp_repo();
        let tracked = root.join("src").join("lib.rs");
        let doomed = root.join("old.txt");

        fs::write(&tracked, "line 1\nline 2\nline 3\nline 4\nline 5\n").expect("write lib.rs");
        fs::write(&doomed, "bye\n").expect("write old.txt");
        commit_all(&repo, "Initial commit");

        // Modify tracked, add untracked, delete doomed.
        fs::write(&tracked, "line 1\nline TWO\nline 3\nline 4\nline 5\n").expect("modify lib.rs");
        fs::write(root.join("notes.md"), "# Notes\n").expect("write notes.md");
        fs::remove_file(&doomed).expect("delete old.txt");

        let status = get_repo_status(&root)
            .expect("status succeeds")
            .expect("repo present");

        let find = |p: &str| status.files.iter().find(|f| f.path == p).expect("entry exists");
        let lib_status = find("src/lib.rs");
        assert_eq!(lib_status.status, "M");
        assert_eq!(lib_status.additions, 1);
        assert_eq!(lib_status.deletions, 1);
        assert_eq!(find("notes.md").status, "U");
        assert_eq!(find("old.txt").status, "D");

        let diff = get_file_diff(&root, "src/lib.rs").expect("diff lib.rs");
        assert_eq!(diff.additions, 1);
        assert_eq!(diff.deletions, 1);
        assert!(diff.lines.iter().any(|l| l.kind == "del" && l.text == "line 2"));
        assert!(diff.lines.iter().any(|l| l.kind == "add" && l.text == "line TWO"));
        assert!(diff.lines.iter().any(|l| l.kind == "ctx" && l.text == "line 5"));

        // Edit file via fs::write_file_content and verify live diff recalculation.
        crate::fs::write_file_content(&tracked, "line 1\nline 2\nline 3\nline 4\nline 5\n")
            .expect("revert edit");
        let reverted = get_file_diff(&root, "src/lib.rs").expect("recomputed diff");
        assert_eq!(reverted.additions, 0);
        assert_eq!(reverted.deletions, 0);
        assert!(reverted.lines.iter().all(|l| l.kind == "ctx"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn returns_none_for_non_git_directory() {
        let dir = std::env::temp_dir().join(format!("einsterm-nongit-test-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("create non-git dir");
        // Verify behavior only if system temp_dir is not inside a git repo.
        if Repository::discover(&dir).is_err() {
            let status = get_repo_status(&dir).expect("should not error");
            assert!(status.is_none());
        }
        let _ = fs::remove_dir_all(&dir);
    }
}
