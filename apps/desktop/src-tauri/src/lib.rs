//! Tauri glue for Momentum: window setup, typed commands, timer engine wiring.
//! Domain logic lives in `momentum-core`; persistence in `momentum-store`.

mod ambient;
mod audio;
mod backups;
mod blocker;
pub mod cli;
mod commands;
mod control;
mod dnd;
mod engine;
mod events;
mod i18n;
mod integration_commands;
mod integrations;
mod notify;
mod presence;
#[cfg(debug_assertions)]
mod showcase;
mod smoke;
mod state;
mod system;
mod tray;
mod updater;
mod window;

use state::AppState;
use tauri::Manager;

/// Builds the typed command/event registry shared by the app and the bindings exporter.
pub fn specta_builder() -> tauri_specta::Builder<tauri::Wry> {
    tauri_specta::Builder::<tauri::Wry>::new()
        .commands(tauri_specta::collect_commands![
            commands::get_app_info,
            commands::get_preferences,
            commands::set_preferences,
            commands::set_ui_language,
            commands::frontend_ready,
            commands::get_timer,
            commands::timer_command,
            commands::get_timer_config,
            commands::set_timer_config,
            commands::get_today_summary,
            commands::intent_suggestions,
            commands::last_session,
            commands::list_sessions,
            commands::update_session,
            commands::add_session,
            commands::set_session_deleted,
            commands::search_sessions,
            commands::export_sessions,
            commands::import_sessions_file,
            commands::import_sessions_text,
            commands::list_backups,
            commands::backup_now,
            commands::restore_backup,
            commands::list_categories,
            commands::create_category,
            commands::update_category,
            commands::set_category_archived,
            commands::delete_category,
            commands::reorder_categories,
            commands::play_sound,
            commands::get_sound_settings,
            commands::set_sound_settings,
            commands::get_system_settings,
            commands::set_system_settings,
            commands::perform_action,
            commands::run_url,
            commands::take_pending_notes,
            commands::get_blocker,
            commands::set_blocker_settings,
            commands::add_block_entry,
            commands::delete_block_entry,
            commands::remove_pairing,
            commands::new_pairing_code,
            commands::running_apps,
            commands::emergency_used,
            commands::open_dnd_settings,
            commands::check_for_update,
            commands::install_update,
            commands::get_auto_update,
            commands::set_auto_update,
            integration_commands::get_integrations,
            integration_commands::set_oauth_clients,
            integration_commands::add_ics_calendar,
            integration_commands::connect_calendar_account,
            integration_commands::account_calendars,
            integration_commands::add_account_calendar,
            integration_commands::update_calendar_source,
            integration_commands::delete_calendar_source,
            integration_commands::test_calendar,
            integration_commands::external_events,
            integration_commands::export_calendar,
            integration_commands::remove_account,
            integration_commands::connect_slack,
            integration_commands::test_slack,
            integration_commands::set_slack_settings,
            integration_commands::connect_task_account,
            integration_commands::test_task_source,
            integration_commands::set_task_settings,
            integration_commands::task_suggestions,
            integration_commands::set_automation_settings,
            integration_commands::add_webhook,
            integration_commands::set_automation_enabled,
            integration_commands::delete_automation,
            integration_commands::automation_runs,
            integration_commands::test_automation,
            integration_commands::write_automation_template,
            integration_commands::open_scripts_folder,
            integration_commands::set_tracker_settings,
            integration_commands::add_tracker_rule,
            integration_commands::delete_tracker_rule,
            integration_commands::tracker_prompt,
            integration_commands::respond_tracker_prompt,
            integration_commands::test_tracker_prompt,
            integration_commands::set_ambient_settings,
            integration_commands::preview_ambient,
            integration_commands::import_ambient_sound,
            integration_commands::delete_ambient_sound,
        ])
        .events(tauri_specta::collect_events![
            events::TimerChanged,
            events::TimerEventFired,
            events::SessionsChanged,
            events::BlockerChanged,
            events::Navigate,
            events::SystemSettingsChanged,
            events::IntegrationsChanged,
            events::UpdateAvailable,
        ])
}

pub fn run() {
    let smoke_test = std::env::args().any(|a| a == "--smoke-test");
    // Launched at login: stay in the tray if the user asked for it (DESIGN §4.8 General).
    let autostarted = std::env::args().any(|a| a == "--autostart");
    let builder = specta_builder();

    let mut app = tauri::Builder::default();
    if !smoke_test {
        // Must be the first plugin: a second launch (or a `momentum://` link on Windows/Linux)
        // is forwarded here, and the deep-link feature hands URLs to `on_open_url`.
        app = app.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if !argv.iter().any(|a| a.starts_with("momentum:")) {
                presence::show_main(app);
            }
        }));
    }
    app = app
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_deep_link::init());
    if !smoke_test {
        // Remembers window sizes and positions (main and mini player). Visibility is ours to
        // decide (start hidden at login, hidden to the tray), so it is not restored.
        app = app
            .plugin(
                tauri_plugin_window_state::Builder::default()
                    .with_state_flags(
                        tauri_plugin_window_state::StateFlags::all()
                            & !tauri_plugin_window_state::StateFlags::VISIBLE,
                    )
                    .build(),
            )
            .plugin(tauri_plugin_global_shortcut::Builder::new().build())
            .plugin(tauri_plugin_autostart::init(
                tauri_plugin_autostart::MacosLauncher::LaunchAgent,
                Some(vec!["--autostart"]),
            ));
    }
    let app = app
        .invoke_handler(builder.invoke_handler())
        .setup(move |app| {
            builder.mount_events(app);
            let state = AppState::init(app.handle(), smoke_test)?;
            let start_hidden =
                autostarted && state.system.lock().map(|s| s.start_hidden).unwrap_or(false);
            app.manage(state);
            app.manage(updater::UpdateState::default());
            if let Some(main) = app.get_webview_window("main") {
                window::apply_platform_style(&main);
                if !start_hidden {
                    let _ = main.show();
                }
            }
            // Resume the persisted timer (possibly straight into overtime) and start the loop.
            app.state::<AppState>().engine.tick(app.handle());
            engine::spawn_loop(app.handle().clone());
            if smoke_test {
                smoke::arm_timeout(app.handle().clone());
                return Ok(());
            }
            if let Err(e) = tray::setup(app.handle()) {
                log::warn!("tray unavailable: {e}");
                presence::show_main(app.handle());
            }
            presence::apply(app.handle());
            #[cfg(debug_assertions)]
            showcase::apply(app.handle());
            setup_deep_links(app.handle());
            if let Err(e) = cli::serve(app.handle()) {
                log::warn!("command-line control unavailable: {e}");
            }
            blocker::ws::serve(app.handle());
            blocker::apps::spawn_watcher(app.handle());
            integrations::tracker::spawn(app.handle());
            updater::spawn(app.handle());
            // Slack: restore a status left over by a crash, or show the running session.
            let snapshot = app.state::<AppState>().engine.snapshot();
            integrations::on_snapshot(app.handle(), &snapshot);
            app.state::<AppState>().ambient.on_snapshot(&snapshot);
            // Daily backup off the main thread so it never delays the first frame.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                if let Err(e) = backups::auto_backup(&handle, &handle.state::<AppState>()) {
                    log::warn!("automatic backup failed: {e}");
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    presence::on_main_close_requested(window.app_handle(), api);
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Momentum");

    app.run(|handle, event| match event {
        // macOS: clicking the Dock icon brings the hidden window back.
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => presence::show_main(handle),
        tauri::RunEvent::Exit => cli::cleanup(handle),
        _ => {}
    });
}

/// `momentum://` links: registered with the OS at runtime on Windows/Linux (installers do it
/// too), handled while running, and the link that launched the app is replayed once the UI has
/// had time to load.
fn setup_deep_links(app: &tauri::AppHandle) {
    use tauri_plugin_deep_link::DeepLinkExt;
    #[cfg(any(windows, target_os = "linux"))]
    if let Err(e) = app.deep_link().register_all() {
        log::warn!("could not register the momentum:// scheme: {e}");
    }
    let handle = app.clone();
    app.deep_link().on_open_url(move |event| {
        for url in event.urls() {
            control::handle_url(&handle, url.as_str());
        }
    });
    if let Ok(Some(urls)) = app.deep_link().get_current() {
        let handle = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(1500));
            for url in urls {
                control::handle_url(&handle, url.as_str());
            }
        });
    }
}

#[cfg(test)]
mod tests {
    /// Regenerates `src/bindings.ts`. CI runs this and fails if the file changed (ADR-005).
    #[test]
    fn export_bindings() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../src/bindings.ts");
        super::specta_builder()
            .export(
                specta_typescript::Typescript::default()
                    .header("// @ts-nocheck\n// Generated by tauri-specta. Do not edit.\n"),
                path,
            )
            .expect("failed to export TypeScript bindings");
    }
}
