# EinsTerm

Fast, local-first multi-terminal workspace with discrete grid layouts, an integrated file & Git inspector, and reusable profiles — built with **Tauri v2**, **Rust**, and **React**.

[![CircleCI](https://dl.circleci.com/status-badge/img/circleci/HRpW3LP3cjyf6n99BcKuDF/KKU1WYsLsSfH6uWQi4nshw/tree/main.svg?style=svg)](https://dl.circleci.com/status-badge/redirect/circleci/HRpW3LP3cjyf6n99BcKuDF/KKU1WYsLsSfH6uWQi4nshw/tree/main)
[![Release](https://img.shields.io/github/v/release/p-matt/einsterm)](https://github.com/p-matt/einsterm/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey)

![EinsTerm Demo](docs/demo.svg)

## Features

- **Discrete Terminal Grid:** Integer `cols × rows` layout with drag-and-drop swapping, empty `+` slot cards (closing a pane never reflows others), and 4-directional integer resizing.
- **Workspaces & Profile Builder:** Manage multiple workspace tabs or launch reusable profiles in a new tab or independent window with custom startup commands, working directories, and sidebar defaults.
- **Explorer & Content Search:** Collapsible left sidebar with `.gitignore`-aware file tree, live file watcher, and regex/case/path-filtered search.
- **Native Git & Inline Code Editor:** Inspect changed files, review diffs, and edit code inline with CodeMirror 6 (`Ctrl/Cmd+Click` go-to-definition) — no modal popups.
- **Unified Find (`Ctrl/Cmd+F`):** Search consistently across terminals, open files, diffs, and changed file lists.
- **Local Command History:** Fuzzy command palette and inline ghost suggestions synced with PowerShell, `zsh`, `bash`, and `fish`.
- **4 Synchronized Themes:** `Obsidian`, `Paper`, `Liquid Glass` (native Acrylic/Mica on Windows, vibrancy on macOS), and `Midnight`.
- **100% Local-First:** No cloud accounts, no telemetry, and no built-in AI chat.

## Download & Install

Prebuilt installers for Windows, macOS, and Linux are published on the [GitHub Releases](https://github.com/p-matt/einsterm/releases/latest) page:

| Platform | Formats |
| --- | --- |
| **Windows** | `.msi`, `.exe` (NSIS) |
| **macOS** | `.dmg` (Apple Silicon `aarch64` & Intel `x86_64`) |
| **Linux** | `.AppImage`, `.deb`, `.rpm` |

> **Note on unsigned binaries:** Release builds are currently unsigned.
> - **Windows (SmartScreen):** Click **More info** → **Run anyway**.
> - **macOS (Gatekeeper):** After moving EinsTerm to `/Applications`, run `xattr -cr /Applications/EinsTerm.app`.

## Development

### Prerequisites

- **Node.js** 22+ and `npm`
- **Rust** (via [`rustup`](https://rustup.rs/), which automatically reads the pinned version in `rust-toolchain.toml`)
- **Linux only:** WebKitGTK & tray libraries:
  ```bash
  sudo apt-get update
  sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf
  ```

### Run & Verify

```bash
# Install frontend dependencies
npm ci

# Start desktop app in dev mode
npm run tauri dev

# Frontend checks & production bundle
npm run typecheck
npm run build

# Rust lints & unit tests
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
```

## License

Licensed under the [MIT](LICENSE) License.
