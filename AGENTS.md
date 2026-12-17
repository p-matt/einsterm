# EinsTerm — Agent Guidelines (`AGENTS.md`)

Local-first, cross-platform (Windows, macOS, Linux) terminal workspace built with **Tauri v2 (Rust)** and **React + TypeScript**.

## Language
- **Code & UI:** 100% **English** (UI strings, labels, identifiers, comments).

## Stack
- **Frontend (`src/`):** React 19, TypeScript (strict), Tailwind CSS v4, Zustand, Lucide, `@xterm/xterm` (`fit` + `webgl`), CodeMirror 6.
- **Backend (`src-tauri/`):** Tauri v2, `portable-pty`, `git2` (`vendored-libgit2`, local-only), `ignore` + `notify`, `window-vibrancy`, `serde_json`.
- **Hygiene:** Keep frontend dependencies minimal and lockfiles (`Cargo.lock`, `package-lock.json`, `rust-toolchain.toml`) pinned. No built-in AI chat or cloud accounts.

## Architecture
- `src/components/topbar/` — Custom integrated titlebar (`TopBar`, `AppMenuButton`, `WorkspaceTabs`, `SplitNewButton`, `WindowControls`).
- `src/components/sidebar-left/` — Collapsible Explorer & Content Search (`LeftSidebar`, `FileExplorer`, `ContentSearch`).
- `src/components/terminal-grid/` — Discrete terminal grid & history (`GridContainer`, `TerminalPane`, `EmptySlotCard`, `HistoryPalette`, `PromptHistoryPopover`).
- `src/components/sidebar-right/` — Unified Inspector (`RightSidebar`, `ChangesView`, `EditableDiffViewer`, `FileViewer`, `CodeMirrorEditor`).
- `src/components/settings/` — `SettingsModal`, `GeneralSettingsTab`, `ProfileBuilderTab`, `InteractiveGridPicker`, `SettingsControls`, `WorkingDirectoryInput`.
- `src/components/onboarding/` & `src/components/release-notes/` — First-launch setup (`SetupBanner`, `SetupGuideModal`, `setupPresets`) and `ReleaseNotesModal`.
- `src/components/ui/` — Shared UI primitives (`ContextMenu`, `Dropdown`, `EinsLoader`, `FindBar`, `WorkspaceGridIcon`).
- `src/stores/workspaceStore.ts`, `src/lib/` (`tauri.ts`, `themes.ts`, `gridMath.ts`, `diffView.ts`, `codeLanguages.ts`, `codeMirrorTheme.ts`, `codeReferences.ts`, `clipboard.ts`, `findEvents.ts`, `terminalSearch.ts`, `textSearch.ts`, `sidebarBounds.ts`, `releaseNotes.ts`), `src/styles/themes.css`.
- `src-tauri/src/` — `lib.rs` (commands & window lifecycle), `pty/` (`portable-pty` + OSC 7 / OSC 9;9 / OSC 633 tracking), `fs/` (`ignore` + `notify`, directory picker/completion, reference resolution), `git/` (native `git2`), `history/` (local + native shell history sync), `config/` (JSON settings/profiles).

## Core UX Invariants
- **Top Bar `(d)`:** Left/Right sidebar toggles aligned over `(a)`/`(c)`; `[ + | ▾ ]` split button (`+` = Default Workspace, `▾` = Profiles with new-tab / new-window launch); no grid dimension picker in `(d)`.
- **Discrete Grid `(b)`:** Integer `cols × rows` CSS Grid. Closing a terminal never auto-reflows others (renders `+` empty slot cards). DnD moves onto `+` or swaps terminals. 4-directional resize moves strictly in integer steps of 1 and never overlaps occupied cells.
- **Sidebars `(a)` & `(c)`:** Both collapsed by default (configurable per workspace/profile) and width-resizable only. Opening any file or diff happens **inline in `(c)` — never in a modal**.
- **Themes:** Maintain parity across all 4 themes (`Obsidian`, `Paper`, `Liquid Glass`, `Midnight`) for UI, xterm.js, and CodeMirror 6.

## Engineering & Cross-Platform Rules
- **Never block the Tauri main thread:** Run PTY I/O, FS walks/search, and `git2` calls on async/background (`spawn_blocking`) threads.
- **Native Git only:** Use `git2` directly (never shell out to `git`); keep `default-features = false, features = ["vendored-libgit2"]`.
- **Typed IPC:** Keep all Tauri commands and events strictly typed in both `src-tauri/src/` and `src/lib/tauri.ts`.
- **Cross-platform safeguards:**
  - Normalize paths with `std::path::PathBuf` on Rust (strip Windows `\\?\` verbatim prefixes where returned to the UI); map shortcuts dynamically (`Cmd`/`Mod` on macOS, `Ctrl` on Windows/Linux).
  - Preserve OSC 7 (`zsh`/`bash`) and OSC 9;9 / PowerShell prompt hook `cwd` tracking on Windows.
  - Gate `window-vibrancy` calls with `#[cfg(target_os = "macos")]` / `#[cfg(target_os = "windows")]` (CSS frosted fallback on Linux).
- **Verification before finishing changes:**
  - `npm run typecheck` and `npm run build`
  - `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
  - `cargo test --manifest-path src-tauri/Cargo.toml`
