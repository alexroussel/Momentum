// Prevents an extra console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `momentum start …`, `momentum status --json`…: act as a client of the running app.
    if let Some(code) = momentum_app::cli::run_if_cli() {
        std::process::exit(code);
    }
    momentum_app::run();
}
