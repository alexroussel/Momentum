//! Debug builds only: prepares the real app for the README's per-OS captures
//! (`.github/workflows/screenshots.yml`, ADR-059). Two environment variables:
//!
//! - `MOMENTUM_SHOWCASE_IMPORT=<file.json>`: imports a Momentum JSON export at startup (the demo
//!   history written by `scripts/screenshots/demo-data.mjs`), through the regular import path.
//! - `MOMENTUM_SHOWCASE_GEOMETRY=<file.json>`: moves the main window to the top-left corner and,
//!   once it has settled, writes its outer position and size in physical pixels, so a full-screen
//!   capture can be cropped to the window.

use std::time::Duration;
use tauri::{AppHandle, LogicalPosition, Manager};

use crate::state::AppState;

pub fn apply(app: &AppHandle) {
    if let Some(path) = std::env::var_os("MOMENTUM_SHOWCASE_IMPORT") {
        let result = std::fs::read_to_string(&path)
            .map_err(|e| e.to_string())
            .and_then(|content| {
                crate::commands::import_content(app, &app.state::<AppState>(), &content)
                    .map_err(|e| format!("{e:?}"))
            });
        match result {
            Ok(report) => println!("showcase: imported {report:?}"),
            Err(e) => eprintln!("showcase: import failed: {e}"),
        }
    }

    if let Some(out) = std::env::var_os("MOMENTUM_SHOWCASE_GEOMETRY") {
        let Some(main) = app.get_webview_window("main") else {
            return;
        };
        let _ = main.set_position(LogicalPosition::new(48.0, 64.0));
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(3));
            let (Ok(pos), Ok(size), Ok(scale)) = (
                main.outer_position(),
                main.outer_size(),
                main.scale_factor(),
            ) else {
                eprintln!("showcase: window geometry unavailable");
                return;
            };
            let json = serde_json::json!({
                "x": pos.x, "y": pos.y, "width": size.width, "height": size.height, "scale": scale,
            });
            if let Err(e) = std::fs::write(&out, json.to_string()) {
                eprintln!("showcase: cannot write geometry: {e}");
            } else {
                println!("showcase: geometry {json}");
            }
        });
    }
}
