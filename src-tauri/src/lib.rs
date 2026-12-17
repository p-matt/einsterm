pub mod config;
pub mod fs;
pub mod git;
pub mod history;
pub mod pty;

use fs::FsWatcherManager;
use history::HistoryManager;
use pty::PtyManager;
use tauri::{Manager, RunEvent, WindowEvent};

/// Toggles native OS window vibrancy / Mica-Acrylic for the Liquid Glass theme.
#[tauri::command]
fn set_window_vibrancy(window: tauri::WebviewWindow, enabled: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        if enabled {
            let _ = window_vibrancy::clear_mica(&window);
            if window_vibrancy::apply_acrylic(&window, Some((10, 14, 24, 115))).is_err() {
                let _ = window_vibrancy::apply_mica(&window, Some(true));
            }
        } else {
            let _ = window_vibrancy::clear_mica(&window);
            let _ = window_vibrancy::clear_acrylic(&window);
        }
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        if enabled {
            window_vibrancy::apply_vibrancy(
                &window,
                window_vibrancy::NSVisualEffectMaterial::HudWindow,
                None,
                None,
            )
            .map_err(|err| format!("Failed to apply macOS vibrancy: {err}"))?;
        } else {
            let _ = window_vibrancy::clear_vibrancy(&window);
        }
        Ok(())
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = (window, enabled);
        Ok(())
    }
}

/// Disables WebView2's built-in browser accelerator keys (such as Ctrl+F, F3, Ctrl+P)
/// on Windows so EinsTerm's frontend shortcuts handle them exclusively.
#[cfg(target_os = "windows")]
fn disable_browser_accelerator_keys(window: &tauri::WebviewWindow) {
    let _ = window.with_webview(|webview| {
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
        use windows_core::Interface;

        unsafe {
            if let Ok(core) = webview.controller().CoreWebView2()
                && let Ok(settings) = core.Settings()
                && let Ok(settings3) = settings.cast::<ICoreWebView2Settings3>()
            {
                let _ = settings3.SetAreBrowserAcceleratorKeysEnabled(false);
            }
        }
    });
}

/// Opens a saved workspace profile in a new independent native Tauri window.
#[tauri::command]
async fn open_profile_window(app: tauri::AppHandle, profile_id: String) -> Result<(), String> {
    let profile = tauri::async_runtime::spawn_blocking(move || {
        let cfg = config::load_config_from(&config::default_config_path());
        cfg.profiles
            .into_iter()
            .find(|p| p.id == profile_id)
            .ok_or_else(|| format!("Profile '{profile_id}' not found"))
    })
    .await
    .map_err(|err| format!("Failed to load profile: {err}"))??;

    let label = format!("einsterm-{}", uuid::Uuid::new_v4().simple());
    let url_path = format!("index.html?profile={}", profile.id);
    let url = tauri::WebviewUrl::App(std::path::PathBuf::from(url_path));

    let builder = tauri::WebviewWindowBuilder::new(&app, label, url)
        .title(format!("EinsTerm — {}", profile.name))
        .inner_size(1200.0, 780.0)
        .min_inner_size(640.0, 400.0)
        .shadow(true)
        .transparent(true)
        .decorations(cfg!(target_os = "macos"))
        .disable_drag_drop_handler();

    #[cfg(target_os = "macos")]
    let builder = builder.title_bar_style(tauri::TitleBarStyle::Overlay);

    let window = builder
        .build()
        .map_err(|err| format!("Failed to open profile window: {err}"))?;

    #[cfg(target_os = "windows")]
    disable_browser_accelerator_keys(&window);
    #[cfg(not(target_os = "windows"))]
    let _ = window;

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(PtyManager::new())
        .manage(FsWatcherManager::new())
        .manage(HistoryManager::new())
        .setup(|app| {
            #[cfg(target_os = "windows")]
            if let Some(window) = app.get_webview_window("main") {
                disable_browser_accelerator_keys(&window);
            }
            #[cfg(target_os = "macos")]
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_decorations(true);
                let _ = window.set_title_bar_style(tauri::TitleBarStyle::Overlay);
            }
            #[cfg(not(any(target_os = "windows", target_os = "macos")))]
            let _ = app;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            config::config_load,
            config::config_save,
            open_profile_window,
            set_window_vibrancy,
            fs::fs_list_dir,
            fs::fs_filter_files,
            fs::fs_search_content,
            fs::fs_read_file,
            fs::fs_write_file,
            fs::fs_resolve_reference,
            fs::fs_complete_directories,
            fs::fs_pick_directory,
            fs::fs_watch_dir,
            fs::fs_unwatch,
            git::git_discover_repos,
            git::git_repo_status,
            git::git_file_diff,
            history::history_query,
            history::history_record,
            history::history_toggle_pin,
            history::history_delete,
            history::history_clear,
        ])
        .on_window_event(|window, event| {
            if let WindowEvent::Destroyed = event {
                let handle = window.app_handle();
                handle.state::<PtyManager>().kill_by_window(window.label());
                handle
                    .state::<FsWatcherManager>()
                    .unwatch_window(window.label());
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building EinsTerm");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            app_handle.state::<PtyManager>().kill_all();
            app_handle.state::<FsWatcherManager>().stop_all();
        }
    });
}
