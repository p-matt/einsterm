mod osc;

use osc::{OscEvent, OscParser};

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::Serialize;
use tauri::State;
use tauri::ipc::Channel;
use uuid::Uuid;

/// Events streamed from a PTY session to the frontend via a Tauri channel.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "event", content = "data")]
pub enum PtyEvent {
    /// Decoded UTF-8 output chunk from the PTY.
    #[serde(rename_all = "camelCase")]
    Data { chunk: String },
    /// Emitted when the shell reports a working directory change via OSC 7 or OSC 9;9.
    #[serde(rename_all = "camelCase")]
    CwdChanged { cwd: String },
    /// Emitted when the shell reports an executed command via OSC 633.
    #[serde(rename_all = "camelCase")]
    CommandExecuted {
        command: String,
        cwd: String,
        exit_code: Option<i32>,
    },
    /// Emitted when the child shell process terminates on its own.
    #[serde(rename_all = "camelCase")]
    Exit { exit_code: Option<u32> },
}

/// Optional shell integration preferences applied when spawning a new PTY session.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PtySpawnOptions {
    pub inline_suggestions: bool,
    pub prefix_history_arrows: bool,
}

impl Default for PtySpawnOptions {
    fn default() -> Self {
        Self {
            inline_suggestions: true,
            prefix_history_arrows: true,
        }
    }
}

/// Metadata returned when a new PTY shell session is spawned.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpawnPtyResponse {
    pub id: String,
    pub shell: String,
    pub cwd: String,
}

/// Resolved shell executable, arguments, environment overrides, and short display name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShellSpec {
    pub program: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub display_name: String,
}

struct PtySession {
    window_label: String,
    master: Mutex<Option<Box<dyn MasterPty + Send>>>,
    writer: Mutex<Option<Box<dyn Write + Send>>>,
    child: Mutex<Box<dyn Child + Send + Sync>>,
    closed: AtomicBool,
    has_external_write: AtomicBool,
}

impl PtySession {
    fn shutdown(&self) {
        self.closed.store(true, Ordering::SeqCst);

        if let Ok(mut writer_guard) = self.writer.lock() {
            writer_guard.take();
        }

        if let Ok(mut child_guard) = self.child.lock() {
            let _ = child_guard.kill();
            let _ = child_guard.wait();
        }

        // Dropping master closes the underlying PTY/ConPTY pipe and unblocks the reader thread.
        if let Ok(mut master_guard) = self.master.lock() {
            master_guard.take();
        }
    }
}

#[derive(Default)]
struct PtyManagerInner {
    sessions: Mutex<HashMap<String, Arc<PtySession>>>,
}

impl PtyManagerInner {
    fn kill_all(&self) {
        let drained: Vec<Arc<PtySession>> = {
            let mut map = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
            map.drain().map(|(_, session)| session).collect()
        };

        for session in drained {
            session.shutdown();
        }
    }
}

impl Drop for PtyManagerInner {
    fn drop(&mut self) {
        self.kill_all();
    }
}

/// Thread-safe manager owning all active PTY sessions.
#[derive(Clone, Default)]
pub struct PtyManager {
    inner: Arc<PtyManagerInner>,
}

impl PtyManager {
    pub fn new() -> Self {
        Self::default()
    }

    /// Spawns the detected OS default shell inside a new PTY and streams events to `on_event`.
    pub fn spawn(
        &self,
        window_label: String,
        cols: u16,
        rows: u16,
        cwd: Option<String>,
        options: PtySpawnOptions,
        on_event: Channel<PtyEvent>,
    ) -> Result<SpawnPtyResponse, String> {
        self.spawn_with_sink(window_label, cols, rows, cwd, options, move |event| {
            let _ = on_event.send(event);
        })
    }

    /// Spawns a PTY session and forwards events to an arbitrary callback sink.
    pub fn spawn_with_sink<F>(
        &self,
        window_label: String,
        cols: u16,
        rows: u16,
        cwd: Option<String>,
        options: PtySpawnOptions,
        emit: F,
    ) -> Result<SpawnPtyResponse, String>
    where
        F: Fn(PtyEvent) + Send + 'static,
    {
        let cols = cols.max(2);
        let rows = rows.max(1);
        let shell = detect_default_shell_with_options(options);
        let resolved_cwd = resolve_cwd(cwd.as_deref());

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|err| format!("Failed to open PTY: {err}"))?;

        let mut cmd = CommandBuilder::new(&shell.program);
        cmd.args(&shell.args);
        cmd.cwd(&resolved_cwd);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        for (key, value) in &shell.env {
            cmd.env(key, value);
        }

        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|err| format!("Failed to spawn shell '{}': {err}", shell.program))?;

        // Drop the slave handle immediately so the master reader receives EOF when the child exits.
        drop(pair.slave);

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|err| format!("Failed to clone PTY reader: {err}"))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|err| format!("Failed to take PTY writer: {err}"))?;

        let id = Uuid::new_v4().to_string();
        let session = Arc::new(PtySession {
            window_label,
            master: Mutex::new(Some(pair.master)),
            writer: Mutex::new(Some(writer)),
            child: Mutex::new(child),
            closed: AtomicBool::new(false),
            has_external_write: AtomicBool::new(false),
        });

        {
            let mut map = self
                .inner
                .sessions
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            map.insert(id.clone(), Arc::clone(&session));
        }

        let manager_inner = Arc::clone(&self.inner);
        let session_id = id.clone();
        let session_ref = Arc::clone(&session);
        let initial_cwd = resolved_cwd.clone();

        std::thread::Builder::new()
            .name(format!("pty-read-{id}"))
            .spawn(move || {
                let mut buffer = [0_u8; 4096];
                let mut pending = Vec::new();
                let mut osc_parser = OscParser::new();
                let mut last_cwd = initial_cwd;
                #[cfg(target_os = "windows")]
                let spawn_time = std::time::Instant::now();
                #[cfg(target_os = "windows")]
                let mut answered_initial_dsr = false;

                loop {
                    match reader.read(&mut buffer) {
                        Ok(0) => break,
                        Ok(n) => {
                            #[cfg_attr(not(target_os = "windows"), allow(unused_mut))]
                            let mut chunk = decode_utf8_stream(&mut pending, &buffer[..n]);
                            if !chunk.is_empty() && !session_ref.closed.load(Ordering::SeqCst) {
                                // ConPTY emits an initial `\x1b[6n` cursor-position probe before
                                // starting the shell; answer it once immediately so startup never
                                // deadlocks if the frontend is still awaiting `pty_spawn`.
                                #[cfg(target_os = "windows")]
                                if !answered_initial_dsr
                                    && !session_ref.has_external_write.load(Ordering::SeqCst)
                                    && spawn_time.elapsed() < std::time::Duration::from_secs(2)
                                    && chunk.contains("\x1b[6n")
                                {
                                    answered_initial_dsr = true;
                                    if let Ok(mut writer_guard) = session_ref.writer.lock()
                                        && let Some(writer) = writer_guard.as_mut()
                                    {
                                        let _ = writer.write_all(b"\x1b[1;1R");
                                        let _ = writer.flush();
                                    }
                                    chunk = chunk.replacen("\x1b[6n", "", 1);
                                    if chunk.is_empty() {
                                        continue;
                                    }
                                }

                                let detected_events = osc_parser.feed(&chunk);
                                emit(PtyEvent::Data { chunk });
                                for osc_event in detected_events {
                                    match osc_event {
                                        OscEvent::CommandExecuted { command, exit_code } => {
                                            emit(PtyEvent::CommandExecuted {
                                                command,
                                                cwd: normalize_cwd_string(&last_cwd),
                                                exit_code,
                                            });
                                        }
                                        OscEvent::Cwd(path) => {
                                            if path != last_cwd && path.is_dir() {
                                                last_cwd = path;
                                                emit(PtyEvent::CwdChanged {
                                                    cwd: normalize_cwd_string(&last_cwd),
                                                });
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        Err(_) => break,
                    }
                }

                let trailing = flush_pending_utf8(&mut pending);
                if !trailing.is_empty() && !session_ref.closed.load(Ordering::SeqCst) {
                    emit(PtyEvent::Data { chunk: trailing });
                }

                {
                    let mut map = manager_inner
                        .sessions
                        .lock()
                        .unwrap_or_else(|e| e.into_inner());
                    map.remove(&session_id);
                }

                if !session_ref.closed.load(Ordering::SeqCst) {
                    let exit_code = session_ref
                        .child
                        .lock()
                        .ok()
                        .and_then(|mut child| child.wait().ok())
                        .map(|status| status.exit_code());
                    emit(PtyEvent::Exit { exit_code });
                }
            })
            .map_err(|err| {
                if let Ok(mut map) = self.inner.sessions.lock() {
                    map.remove(&id);
                }
                session.shutdown();
                format!("Failed to start PTY reader thread: {err}")
            })?;

        Ok(SpawnPtyResponse {
            id,
            shell: shell.display_name,
            cwd: resolved_cwd.display().to_string(),
        })
    }

    /// Writes raw input bytes to an active PTY session.
    pub fn write(&self, id: &str, data: &[u8]) -> Result<(), String> {
        let session = self.get_session(id)?;
        session.has_external_write.store(true, Ordering::SeqCst);
        let mut writer_guard = session
            .writer
            .lock()
            .map_err(|_| "PTY writer lock poisoned".to_string())?;
        let writer = writer_guard
            .as_mut()
            .ok_or_else(|| format!("PTY session '{id}' is already closed"))?;

        writer
            .write_all(data)
            .map_err(|err| format!("Failed to write to PTY '{id}': {err}"))?;
        writer
            .flush()
            .map_err(|err| format!("Failed to flush PTY '{id}': {err}"))?;
        Ok(())
    }

    /// Resizes an active PTY session to the given character grid dimensions.
    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let session = self.get_session(id)?;
        let master_guard = session
            .master
            .lock()
            .map_err(|_| "PTY master lock poisoned".to_string())?;
        let master = master_guard
            .as_ref()
            .ok_or_else(|| format!("PTY session '{id}' is already closed"))?;

        master
            .resize(PtySize {
                rows: rows.max(1),
                cols: cols.max(2),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|err| format!("Failed to resize PTY '{id}': {err}"))?;
        Ok(())
    }

    /// Terminates and cleans up a single PTY session (idempotent if already closed).
    pub fn kill(&self, id: &str) -> Result<(), String> {
        let session = {
            let mut map = self
                .inner
                .sessions
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            map.remove(id)
        };

        if let Some(session) = session {
            session.shutdown();
        }
        Ok(())
    }

    /// Terminates and cleans up all PTY sessions belonging to a specific window.
    pub fn kill_by_window(&self, window_label: &str) {
        let matching: Vec<Arc<PtySession>> = {
            let mut map = self
                .inner
                .sessions
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            let keys: Vec<String> = map
                .iter()
                .filter(|(_, session)| session.window_label == window_label)
                .map(|(id, _)| id.clone())
                .collect();
            keys.into_iter().filter_map(|id| map.remove(&id)).collect()
        };

        for session in matching {
            session.shutdown();
        }
    }

    /// Terminates and cleans up all active PTY sessions.
    pub fn kill_all(&self) {
        self.inner.kill_all();
    }

    fn get_session(&self, id: &str) -> Result<Arc<PtySession>, String> {
        let map = self
            .inner
            .sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        map.get(id)
            .cloned()
            .ok_or_else(|| format!("Unknown PTY session '{id}'"))
    }
}

/// Detects the default interactive shell for the current operating system.
pub fn detect_default_shell() -> ShellSpec {
    detect_default_shell_with_options(PtySpawnOptions::default())
}

/// Detects the default interactive shell and configures shell integration options.
pub fn detect_default_shell_with_options(options: PtySpawnOptions) -> ShellSpec {
    #[cfg(target_os = "windows")]
    {
        let ps_prompt_args = || {
            let _ = options.inline_suggestions;
            let prefix_arrows_cmd = if options.prefix_history_arrows {
                "Set-PSReadLineKeyHandler -Key UpArrow -Function HistorySearchBackward -ErrorAction SilentlyContinue; Set-PSReadLineKeyHandler -Key DownArrow -Function HistorySearchForward -ErrorAction SilentlyContinue;"
            } else {
                ""
            };
            // Reset PSReadLine token syntax colors to uniform terminal foreground and disable native predictions so ghost text is seamless.
            let psreadline_setup = format!(
                "try {{ if (Get-Module -Name PSReadLine) {{ $r = ([char]27) + '[39m'; Set-PSReadLineOption -Colors @{{ Command=$r; Parameter=$r; Operator=$r; String=$r; Default=$r; Number=$r; Member=$r; Variable=$r; Type=$r; Keyword=$r; Comment=$r; Error=$r; Emphasis=$r; ContinuationPrompt=$r }} -ErrorAction SilentlyContinue; if ((Get-Command Set-PSReadLineOption).Parameters.ContainsKey('PredictionSource')) {{ Set-PSReadLineOption -PredictionSource None -ErrorAction SilentlyContinue }}; {prefix_arrows_cmd} }} }} catch {{}}"
            );
            let prompt_hook = "$global:__et_p = $function:prompt; $global:__et_hid = 0; function global:prompt { $__ok = $?; $h = Get-History -Count 1; if ($h -and $h.Id -ne $global:__et_hid) { $global:__et_hid = $h.Id; if ($h.CommandLine -notlike '*__et_hid*') { $b = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($h.CommandLine)); $ec = if ($__ok) { 0 } else { 1 }; [Console]::Write(([char]27) + ']633;ET;' + $ec + ';' + $b + ([char]7)) } }; $l = $ExecutionContext.SessionState.Path.CurrentFileSystemLocation.ProviderPath; [Console]::Write(([char]27) + ']9;9;' + $l + ([char]7)); $__p = if ($global:__et_p) { & $global:__et_p } else { 'PS ' + $l + '> ' }; if ($null -eq $__p) { $__p = '' }; \"$__p$([char]27)]633;B$([char]7)\" }";
            vec![
                "-NoLogo".to_string(),
                "-NoExit".to_string(),
                "-Command".to_string(),
                format!("{psreadline_setup}; {prompt_hook}"),
            ]
        };

        if let Some(pwsh) = find_executable_in_path("pwsh.exe") {
            return ShellSpec {
                program: pwsh.to_string_lossy().into_owned(),
                args: ps_prompt_args(),
                env: Vec::new(),
                display_name: "pwsh".to_string(),
            };
        }

        if let Some(powershell) = find_executable_in_path("powershell.exe") {
            return ShellSpec {
                program: powershell.to_string_lossy().into_owned(),
                args: ps_prompt_args(),
                env: Vec::new(),
                display_name: "powershell".to_string(),
            };
        }

        let sys_powershell = std::env::var_os("SystemRoot")
            .map(PathBuf::from)
            .map(|root| root.join("System32\\WindowsPowerShell\\v1.0\\powershell.exe"));
        if let Some(path) = sys_powershell.filter(|p| p.is_file()) {
            return ShellSpec {
                program: path.to_string_lossy().into_owned(),
                args: ps_prompt_args(),
                env: Vec::new(),
                display_name: "powershell".to_string(),
            };
        }

        let comspec = std::env::var("COMSPEC")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| "cmd.exe".to_string());
        ShellSpec {
            program: comspec,
            args: Vec::new(),
            env: Vec::new(),
            display_name: "cmd".to_string(),
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = options;
        let program = std::env::var("SHELL")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| {
                for candidate in ["/bin/zsh", "/bin/bash", "/bin/sh"] {
                    if std::path::Path::new(candidate).exists() {
                        return candidate.to_string();
                    }
                }
                "/bin/sh".to_string()
            });

        let display_name = std::path::Path::new(&program)
            .file_stem()
            .and_then(|s| s.to_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("sh")
            .to_string();

        let (args, env) = if display_name == "bash"
            && let Some(rc_path) = prepare_bash_rcfile()
        {
            (
                vec![
                    "--rcfile".to_string(),
                    rc_path.to_string_lossy().into_owned(),
                    "-i".to_string(),
                ],
                Vec::new(),
            )
        } else if display_name == "zsh"
            && let Some(zdotdir) = prepare_zsh_zdotdir()
        {
            let args = if cfg!(target_os = "macos") {
                vec!["-l".to_string()]
            } else {
                Vec::new()
            };
            let env = vec![
                (
                    "EINSTERM_ORIG_ZDOTDIR".to_string(),
                    std::env::var("ZDOTDIR").unwrap_or_default(),
                ),
                (
                    "ZDOTDIR".to_string(),
                    zdotdir.to_string_lossy().into_owned(),
                ),
            ];
            (args, env)
        } else {
            let args = if cfg!(target_os = "macos") {
                vec!["-l".to_string()]
            } else {
                Vec::new()
            };
            (args, Vec::new())
        };

        ShellSpec {
            program,
            args,
            env,
            display_name,
        }
    }
}

#[cfg(not(target_os = "windows"))]
const BASH_RC_SCRIPT: &str = r##"if [ -f /etc/bash.bashrc ]; then . /etc/bash.bashrc; fi
if [ -f "$HOME/.bashrc" ]; then . "$HOME/.bashrc"; fi

__et_orig_pc=""
if [[ "$(declare -p PROMPT_COMMAND 2>/dev/null)" == "declare -a"* ]]; then
  for __et_pc_item in "${PROMPT_COMMAND[@]}"; do
    [ -n "$__et_pc_item" ] && __et_orig_pc="${__et_orig_pc:+$__et_orig_pc; }$__et_pc_item"
  done
  unset __et_pc_item
elif [ -n "${PROMPT_COMMAND:-}" ]; then
  __et_orig_pc="$PROMPT_COMMAND"
fi

__et_ready=0
__et_in_cmd=0
__et_cmd=""

__et_preexec() {
  [ "$__et_ready" -eq 1 ] || return 0
  [ "$__et_in_cmd" -eq 0 ] || return 0
  [ -n "${COMP_LINE:-}" ] && return 0
  case "$BASH_COMMAND" in
    __et_prompt_cmd|__et_prompt_cmd\ *|__et_*) return 0 ;;
  esac
  __et_cmd="$BASH_COMMAND"
  __et_in_cmd=1
}

__et_prompt_cmd() {
  local __et_ec=$?
  if [ "$__et_in_cmd" -eq 1 ]; then
    __et_in_cmd=0
    if [ -n "$__et_cmd" ]; then
      if command -v base64 >/dev/null 2>&1; then
        local __et_b64
        __et_b64=$(builtin printf '%s' "$__et_cmd" | base64 | tr -d '\r\n')
        builtin printf '\033]633;ET;%s;%s\007' "$__et_ec" "$__et_b64"
      else
        builtin printf '\033]633;E;%s\007' "$__et_cmd"
      fi
    fi
    __et_cmd=""
  fi
  if [ -n "$__et_orig_pc" ]; then
    eval "$__et_orig_pc"
  fi
  builtin printf '\033]9;9;%s\007' "$PWD"
  case "$PS1" in
    *'633;B'*) ;;
    *) PS1="${PS1}\[\e]633;B\a\]" ;;
  esac
  __et_ready=1
}

PROMPT_COMMAND="__et_prompt_cmd"
trap '__et_preexec' DEBUG
"##;

#[cfg(not(target_os = "windows"))]
const ZSH_ENV_SCRIPT: &str = r##"__et_orig_zdotdir="${EINSTERM_ORIG_ZDOTDIR:-$HOME}"
if [ -f "$__et_orig_zdotdir/.zshenv" ]; then
  ZDOTDIR="$__et_orig_zdotdir" builtin source "$__et_orig_zdotdir/.zshenv"
fi
"##;

#[cfg(not(target_os = "windows"))]
const ZSH_PROFILE_SCRIPT: &str = r##"__et_orig_zdotdir="${EINSTERM_ORIG_ZDOTDIR:-$HOME}"
if [ -f "$__et_orig_zdotdir/.zprofile" ]; then
  ZDOTDIR="$__et_orig_zdotdir" builtin source "$__et_orig_zdotdir/.zprofile"
fi
"##;

#[cfg(not(target_os = "windows"))]
const ZSH_RC_SCRIPT: &str = r##"__et_orig_zdotdir="${EINSTERM_ORIG_ZDOTDIR:-$HOME}"
if [ -n "$EINSTERM_ORIG_ZDOTDIR" ]; then
  export ZDOTDIR="$EINSTERM_ORIG_ZDOTDIR"
else
  unset ZDOTDIR
fi
unset EINSTERM_ORIG_ZDOTDIR
if [ -f "$__et_orig_zdotdir/.zshrc" ]; then
  builtin source "$__et_orig_zdotdir/.zshrc"
fi

__et_in_cmd=0
__et_cmd=""

__et_preexec() {
  __et_cmd="$1"
  __et_in_cmd=1
}

__et_precmd() {
  local __et_ec=$?
  if [ "$__et_in_cmd" -eq 1 ]; then
    __et_in_cmd=0
    if [ -n "$__et_cmd" ]; then
      if command -v base64 >/dev/null 2>&1; then
        local __et_b64
        __et_b64=$(builtin printf '%s' "$__et_cmd" | base64 | tr -d '\r\n')
        builtin printf '\033]633;ET;%s;%s\007' "$__et_ec" "$__et_b64"
      else
        builtin printf '\033]633;E;%s\007' "$__et_cmd"
      fi
    fi
    __et_cmd=""
  fi
  builtin printf '\033]9;9;%s\007' "$PWD"
  case "$PS1" in
    *'633;B'*) ;;
    *) PS1="${PS1}%{"$'\033]633;B\007'"%}" ;;
  esac
}

autoload -Uz add-zsh-hook
add-zsh-hook preexec __et_preexec
add-zsh-hook precmd __et_precmd
"##;

#[cfg(not(target_os = "windows"))]
fn write_integration_file(path: &std::path::Path, content: &str) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    if std::fs::read_to_string(path).ok().as_deref() == Some(content) {
        return Ok(());
    }
    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("einsterm");
    let tmp_path = path.with_file_name(format!("{file_name}.{}.tmp", Uuid::new_v4().simple()));
    std::fs::write(&tmp_path, content)?;
    std::fs::rename(&tmp_path, path)?;
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn prepare_bash_rcfile() -> Option<PathBuf> {
    let base = std::env::temp_dir().join("einsterm-shell-integration");
    let rc_path = base.join("bashrc");
    write_integration_file(&rc_path, BASH_RC_SCRIPT).ok()?;
    Some(rc_path)
}

#[cfg(not(target_os = "windows"))]
fn prepare_zsh_zdotdir() -> Option<PathBuf> {
    let zdotdir = std::env::temp_dir()
        .join("einsterm-shell-integration")
        .join("zsh");
    write_integration_file(&zdotdir.join(".zshenv"), ZSH_ENV_SCRIPT).ok()?;
    write_integration_file(&zdotdir.join(".zprofile"), ZSH_PROFILE_SCRIPT).ok()?;
    write_integration_file(&zdotdir.join(".zshrc"), ZSH_RC_SCRIPT).ok()?;
    Some(zdotdir)
}

#[cfg(target_os = "windows")]
fn find_executable_in_path(binary: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    std::env::split_paths(&path_var)
        .map(|dir| dir.join(binary))
        .find(|candidate| candidate.is_file())
}

pub fn expand_tilde_path(raw: &str) -> Option<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    if trimmed == "~" {
        return dirs::home_dir();
    }

    if let Some(rest) = trimmed.strip_prefix("~/").or_else(|| trimmed.strip_prefix("~\\")) {
        let home = dirs::home_dir()?;
        return Some(home.join(rest));
    }

    Some(PathBuf::from(trimmed))
}

fn resolve_cwd(requested: Option<&str>) -> PathBuf {
    if let Some(candidate) = requested.and_then(expand_tilde_path)
        && candidate.is_dir()
    {
        return candidate;
    }

    if let Some(home) = dirs::home_dir().filter(|p| p.is_dir()) {
        return home;
    }

    if let Ok(current) = std::env::current_dir() {
        return current;
    }

    PathBuf::from(".")
}

/// Incrementally decodes UTF-8 bytes while preserving trailing incomplete multi-byte sequences.
pub fn decode_utf8_stream(pending: &mut Vec<u8>, input: &[u8]) -> String {
    pending.extend_from_slice(input);
    let mut output = String::new();

    loop {
        match std::str::from_utf8(pending) {
            Ok(valid) => {
                output.push_str(valid);
                pending.clear();
                break;
            }
            Err(err) => {
                let valid_up_to = err.valid_up_to();
                if valid_up_to > 0 {
                    let valid_prefix = std::str::from_utf8(&pending[..valid_up_to])
                        .expect("prefix up to valid_up_to is guaranteed valid UTF-8");
                    output.push_str(valid_prefix);
                }

                if let Some(invalid_len) = err.error_len() {
                    output.push('\u{FFFD}');
                    pending.drain(..valid_up_to + invalid_len);
                } else {
                    pending.drain(..valid_up_to);
                    break;
                }
            }
        }
    }

    output
}

fn flush_pending_utf8(pending: &mut Vec<u8>) -> String {
    if pending.is_empty() {
        return String::new();
    }
    let flushed = String::from_utf8_lossy(pending).into_owned();
    pending.clear();
    flushed
}

fn normalize_cwd_string(path: &std::path::Path) -> String {
    let raw = path.display().to_string();
    raw.strip_prefix(r"\\?\").unwrap_or(&raw).to_string()
}

/// Spawns a new PTY shell session and streams its output over `on_event`.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn pty_spawn(
    window: tauri::WebviewWindow,
    state: State<'_, PtyManager>,
    cols: u16,
    rows: u16,
    cwd: Option<String>,
    inline_suggestions: Option<bool>,
    prefix_history_arrows: Option<bool>,
    on_event: Channel<PtyEvent>,
) -> Result<SpawnPtyResponse, String> {
    let manager = state.inner().clone();
    let window_label = window.label().to_string();
    let options = PtySpawnOptions {
        inline_suggestions: inline_suggestions.unwrap_or(true),
        prefix_history_arrows: prefix_history_arrows.unwrap_or(true),
    };
    tauri::async_runtime::spawn_blocking(move || {
        manager.spawn(window_label, cols, rows, cwd, options, on_event)
    })
    .await
    .map_err(|err| format!("PTY spawn task failed: {err}"))?
}

/// Writes UTF-8 keyboard/input data to an active PTY session.
#[tauri::command]
pub async fn pty_write(
    state: State<'_, PtyManager>,
    id: String,
    data: String,
) -> Result<(), String> {
    let manager = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || manager.write(&id, data.as_bytes()))
        .await
        .map_err(|err| format!("PTY write task failed: {err}"))?
}

/// Resizes an active PTY session to match the terminal viewport dimensions.
#[tauri::command]
pub async fn pty_resize(
    state: State<'_, PtyManager>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let manager = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || manager.resize(&id, cols, rows))
        .await
        .map_err(|err| format!("PTY resize task failed: {err}"))?
}

/// Terminates an active PTY session and frees its resources.
#[tauri::command]
pub async fn pty_kill(state: State<'_, PtyManager>, id: String) -> Result<(), String> {
    let manager = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || manager.kill(&id))
        .await
        .map_err(|err| format!("PTY kill task failed: {err}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    #[test]
    fn detects_default_shell() {
        let shell = detect_default_shell();
        assert!(!shell.program.trim().is_empty());
        assert!(!shell.display_name.trim().is_empty());
    }

    #[test]
    fn decodes_split_utf8_sequences_without_corruption() {
        let bytes = "➜ café 🚀".as_bytes();
        let mut pending = Vec::new();
        let mut reconstructed = String::new();

        for chunk in bytes.chunks(2) {
            reconstructed.push_str(&decode_utf8_stream(&mut pending, chunk));
        }
        reconstructed.push_str(&flush_pending_utf8(&mut pending));

        assert_eq!(reconstructed, "➜ café 🚀");
        assert!(pending.is_empty());
    }

    #[test]
    fn replaces_invalid_utf8_bytes_cleanly() {
        let mut pending = Vec::new();
        let decoded = decode_utf8_stream(&mut pending, &[b'a', 0xff, b'b']);
        assert_eq!(decoded, "a\u{FFFD}b");
        assert!(pending.is_empty());
    }

    #[test]
    fn pty_lifecycle_spawn_write_resize_and_kill() {
        let manager = PtyManager::new();
        let (tx, rx) = mpsc::channel::<PtyEvent>();

        let spawned = manager
            .spawn_with_sink(
                "main".to_string(),
                80,
                24,
                None,
                PtySpawnOptions::default(),
                move |event| {
                    let _ = tx.send(event);
                },
            )
            .expect("should spawn default OS shell");

        assert!(!spawned.id.is_empty());
        assert!(!spawned.shell.is_empty());

        manager
            .resize(&spawned.id, 100, 30)
            .expect("should resize active PTY");

        let marker = "EINSTERM_PTY_OK";
        manager
            .write(&spawned.id, format!("echo {marker}\r\n").as_bytes())
            .expect("should write command to PTY");

        let deadline = Instant::now() + Duration::from_secs(15);
        let mut collected = String::new();
        let mut answered_dsr = false;
        while Instant::now() < deadline {
            if let Ok(PtyEvent::Data { chunk }) = rx.recv_timeout(Duration::from_millis(250)) {
                // ConPTY / PSReadLine queries cursor position via DSR (`ESC[6n`) on startup.
                if !answered_dsr && chunk.contains("\x1b[6n") {
                    answered_dsr = true;
                    let _ = manager.write(&spawned.id, b"\x1b[1;1R");
                }
                collected.push_str(&chunk);
                if collected.contains(marker) {
                    break;
                }
            }
        }

        assert!(
            collected.contains(marker),
            "expected PTY output to contain '{marker}', got: {collected:?}"
        );

        manager.kill(&spawned.id).expect("should kill PTY cleanly");
        manager
            .kill(&spawned.id)
            .expect("kill should be idempotent");
    }

    #[test]
    fn expands_tilde_paths_against_home_directory() {
        let home = dirs::home_dir().expect("home directory should exist");
        assert_eq!(expand_tilde_path("~"), Some(home.clone()));
        assert_eq!(
            expand_tilde_path("~/projects"),
            Some(home.join("projects"))
        );
        assert_eq!(expand_tilde_path("   "), None);
    }

    #[test]
    fn kill_by_window_only_terminates_matching_window_sessions() {
        let manager = PtyManager::new();
        let pty_a = manager
            .spawn_with_sink(
                "win-a".to_string(),
                80,
                24,
                None,
                PtySpawnOptions::default(),
                |_| {},
            )
            .expect("should spawn PTY in win-a");
        let pty_b = manager
            .spawn_with_sink(
                "win-b".to_string(),
                80,
                24,
                None,
                PtySpawnOptions::default(),
                |_| {},
            )
            .expect("should spawn PTY in win-b");

        manager.kill_by_window("win-a");

        assert!(manager.resize(&pty_a.id, 90, 25).is_err());
        assert!(manager.resize(&pty_b.id, 90, 25).is_ok());
        manager.kill_all();
    }

    #[test]
    fn pty_tracks_cwd_change_on_cd() {
        let base = std::env::temp_dir();
        let target_dir = base.join(format!("einsterm-cwd-test-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&target_dir).expect("temp subdir should exist");

        let manager = PtyManager::new();
        let (tx, rx) = mpsc::channel::<PtyEvent>();

        let spawned = manager
            .spawn_with_sink(
                "main".to_string(),
                80,
                24,
                Some(base.display().to_string()),
                PtySpawnOptions::default(),
                move |event| {
                    let _ = tx.send(event);
                },
            )
            .expect("should spawn shell");

        manager
            .write(
                &spawned.id,
                format!("cd \"{}\"\r\n", target_dir.display()).as_bytes(),
            )
            .expect("should send cd command");

        let deadline = Instant::now() + Duration::from_secs(15);
        let mut answered_dsr = false;
        let mut tracked_cwd: Option<String> = None;
        let expected_canonical = std::fs::canonicalize(&target_dir).unwrap_or(target_dir.clone());

        while Instant::now() < deadline {
            match rx.recv_timeout(Duration::from_millis(250)) {
                Ok(PtyEvent::Data { chunk }) => {
                    if !answered_dsr && chunk.contains("\x1b[6n") {
                        answered_dsr = true;
                        let _ = manager.write(&spawned.id, b"\x1b[1;1R");
                    }
                }
                Ok(PtyEvent::CwdChanged { cwd }) => {
                    let canonical =
                        std::fs::canonicalize(&cwd).unwrap_or_else(|_| PathBuf::from(&cwd));
                    if canonical == expected_canonical {
                        tracked_cwd = Some(cwd);
                        break;
                    }
                }
                Ok(PtyEvent::CommandExecuted { .. }) | Ok(PtyEvent::Exit { .. }) | Err(_) => {}
            }
        }

        manager.kill_all();
        let _ = std::fs::remove_dir_all(&target_dir);

        assert!(
            tracked_cwd.is_some(),
            "expected PtyEvent::CwdChanged for {}",
            expected_canonical.display()
        );
    }

    #[test]
    fn pty_emits_command_executed_event() {
        let manager = PtyManager::new();
        let (tx, rx) = mpsc::channel::<PtyEvent>();

        let spawned = manager
            .spawn_with_sink(
                "main".to_string(),
                80,
                24,
                None,
                PtySpawnOptions::default(),
                move |event| {
                    let _ = tx.send(event);
                },
            )
            .expect("should spawn shell");

        let marker = format!("EINSTERM_CMD_MARKER_{}", Uuid::new_v4().simple());
        let expected_cmd = format!("echo {marker}");
        manager
            .write(&spawned.id, format!("{expected_cmd}\r\n").as_bytes())
            .expect("should write command");

        let deadline = Instant::now() + Duration::from_secs(15);
        let mut answered_dsr = false;
        let mut captured: Option<(String, Option<i32>)> = None;
        let mut saw_internal_hook = false;

        while Instant::now() < deadline {
            match rx.recv_timeout(Duration::from_millis(250)) {
                Ok(PtyEvent::Data { chunk }) => {
                    if !answered_dsr && chunk.contains("\x1b[6n") {
                        answered_dsr = true;
                        let _ = manager.write(&spawned.id, b"\x1b[1;1R");
                    }
                }
                Ok(PtyEvent::CommandExecuted {
                    command, exit_code, ..
                }) => {
                    if command.contains("__et_hid") || command.contains("Get-Module -Name PSReadLine") {
                        saw_internal_hook = true;
                    }
                    if command.contains(&marker) {
                        captured = Some((command, exit_code));
                        break;
                    }
                }
                Ok(PtyEvent::CwdChanged { .. }) | Ok(PtyEvent::Exit { .. }) | Err(_) => {}
            }
        }

        manager.kill_all();
        assert!(
            !saw_internal_hook,
            "internal startup hook should not be emitted as CommandExecuted"
        );
        assert_eq!(captured, Some((expected_cmd, Some(0))));
    }

    #[test]
    fn pty_emits_prompt_ready_osc633_b() {
        let manager = PtyManager::new();
        let (tx, rx) = mpsc::channel::<PtyEvent>();

        let spawned = manager
            .spawn_with_sink(
                "main".to_string(),
                80,
                24,
                None,
                PtySpawnOptions::default(),
                move |event| {
                    let _ = tx.send(event);
                },
            )
            .expect("should spawn shell");

        let deadline = Instant::now() + Duration::from_secs(15);
        let mut answered_dsr = false;
        let mut collected = String::new();
        let mut saw_prompt_ready = false;

        while Instant::now() < deadline {
            if let Ok(PtyEvent::Data { chunk }) = rx.recv_timeout(Duration::from_millis(250)) {
                if !answered_dsr && chunk.contains("\x1b[6n") {
                    answered_dsr = true;
                    let _ = manager.write(&spawned.id, b"\x1b[1;1R");
                }
                collected.push_str(&chunk);
                if collected.contains("\x1b]633;B\x07") || collected.contains("\x1b]633;B\x1b\\") {
                    saw_prompt_ready = true;
                    break;
                }
            }
        }

        manager.kill_all();
        assert!(
            saw_prompt_ready,
            "expected prompt-ready OSC 633;B marker in PTY output, got: {collected:?}"
        );
    }

    #[test]
    fn pty_parallel_spawns_all_reach_prompt_without_hanging() {
        let manager = PtyManager::new();
        let handles: Vec<_> = (0..3)
            .map(|_| {
                let mgr = manager.clone();
                std::thread::spawn(move || {
                    let (tx, rx) = mpsc::channel::<PtyEvent>();
                    let _spawned = mgr
                        .spawn_with_sink(
                            "main".to_string(),
                            80,
                            24,
                            None,
                            PtySpawnOptions::default(),
                            move |event| {
                                let _ = tx.send(event);
                            },
                        )
                        .expect("should spawn shell");

                    let deadline = Instant::now() + Duration::from_secs(15);
                    let mut collected = String::new();
                    while Instant::now() < deadline {
                        if let Ok(PtyEvent::Data { chunk }) =
                            rx.recv_timeout(Duration::from_millis(250))
                        {
                            collected.push_str(&chunk);
                            let ready = if cfg!(target_os = "windows") {
                                collected.contains("\x1b]633;B\x07")
                                    || collected.contains("\x1b]633;B\x1b\\")
                            } else {
                                !collected.trim().is_empty()
                            };
                            if ready {
                                return Ok(());
                            }
                        }
                    }
                    Err(collected)
                })
            })
            .collect();

        let results: Vec<_> = handles
            .into_iter()
            .map(|h| h.join().expect("spawn test thread should not panic"))
            .collect();
        manager.kill_all();

        for (idx, res) in results.into_iter().enumerate() {
            assert!(
                res.is_ok(),
                "parallel PTY #{idx} stalled before prompt without manual DSR reply; output={:?}",
                res.err()
            );
        }
    }
}
