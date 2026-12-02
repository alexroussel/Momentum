//! App blocker (DESIGN §6.2, ADR-045): every ~0.6 s during a session with blocked apps, look
//! at the frontmost app; if it is on the list, hide (minimize) it or ask it to quit, then show a
//! small "Focused on: …" overlay. Never touches protected system processes or Momentum.
//!
//! Per OS:
//! - Windows: `GetForegroundWindow` → process image name; minimize, or `WM_CLOSE`.
//! - macOS: `NSWorkspace.frontmostApplication`; `-hide` or `-terminate` (a normal quit).
//! - Linux X11 (and X apps under XWayland): `_NET_ACTIVE_WINDOW` + `_NET_WM_PID`; iconify via
//!   `WM_CHANGE_STATE`, or `_NET_CLOSE_WINDOW`.
//! - Wayland-native windows cannot be observed: in "quit" mode the blocker falls back to
//!   asking matching processes of the user to terminate (SIGTERM); "hide" is not available.

use crate::state::AppState;
use momentum_core::blocking::{app_matches, is_protected_app, AppAction, AppIdentity};
use serde::Serialize;
use specta::Type;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter as _, Manager, WebviewUrl, WebviewWindowBuilder};

pub const OVERLAY_LABEL: &str = "overlay";
const OVERLAY_WIDTH: f64 = 380.0;
const OVERLAY_HEIGHT: f64 = 64.0;

/// What the app blocker can do on this system.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AppSupport {
    pub hide: bool,
    pub quit: bool,
    /// `wayland` when only the degraded process fallback is available.
    pub limitation: Option<String>,
}

/// An app the user can add to a list (from the running apps).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RunningApp {
    pub name: String,
    /// The value stored in the list (executable name, or bundle id on macOS).
    pub pattern: String,
}

pub struct Foreground {
    pub pid: u32,
    pub identity: AppIdentity,
    /// Window handle (Windows HWND / X11 window id); 0 when not applicable.
    pub window: u64,
    /// Window title (Windows, X11); the app name on macOS, where titles need extra permissions.
    pub title: String,
}

/// The app in front, for the window tracker (ADR-051).
pub fn foreground() -> Option<Foreground> {
    os::frontmost()
}

pub fn support() -> AppSupport {
    #[cfg(target_os = "linux")]
    if os::wayland_only() {
        return AppSupport {
            hide: false,
            quit: true,
            limitation: Some("wayland".into()),
        };
    }
    AppSupport {
        hide: true,
        quit: true,
        limitation: None,
    }
}

/// Running apps with a window, for the picker (protected apps and Momentum left out).
pub fn running_apps() -> Vec<RunningApp> {
    let mut apps: Vec<RunningApp> = os::running_apps()
        .into_iter()
        .filter(|(identity, _)| !is_protected_app(identity))
        .map(|(identity, pattern)| RunningApp {
            name: if identity.name.is_empty() {
                identity.exe.clone()
            } else {
                identity.name.clone()
            },
            pattern,
        })
        .collect();
    apps.sort_by_key(|a| a.name.to_lowercase());
    apps.dedup_by(|a, b| a.pattern.eq_ignore_ascii_case(&b.pattern));
    apps
}

/// The watcher thread.
pub fn spawn_watcher(app: &AppHandle) {
    let app = app.clone();
    let spawned = std::thread::Builder::new()
        .name("app-blocker".into())
        .spawn(move || {
            let own_pid = std::process::id();
            let mut last: Option<(u32, u64, Instant)> = None;
            let mut last_fallback = Instant::now() - Duration::from_secs(60);
            loop {
                let policy = app.state::<AppState>().blocker.app_policy();
                if !policy.active {
                    std::thread::sleep(Duration::from_secs(1));
                    continue;
                }
                std::thread::sleep(Duration::from_millis(600));
                let action = policy.action.unwrap_or(AppAction::Hide);
                let matches = |id: &AppIdentity| {
                    !is_protected_app(id) && policy.patterns.iter().any(|p| app_matches(p, id))
                };
                match os::frontmost() {
                    Some(fg) if fg.pid != own_pid && matches(&fg.identity) => {
                        // Give the OS a moment to act before trying again on the same window.
                        if last.is_some_and(|(pid, w, at)| {
                            pid == fg.pid
                                && w == fg.window
                                && at.elapsed() < Duration::from_millis(1500)
                        }) {
                            continue;
                        }
                        log::info!("app blocker: {:?} {}", action, fg.identity.exe);
                        os::act(&fg, action);
                        last = Some((fg.pid, fg.window, Instant::now()));
                        if policy.overlay {
                            show_overlay(&app);
                        }
                    }
                    None if action == AppAction::Quit
                        && support().limitation.is_some()
                        && last_fallback.elapsed() > Duration::from_secs(3) =>
                    {
                        last_fallback = Instant::now();
                        #[cfg(target_os = "linux")]
                        os::terminate_matching(own_pid, &matches);
                    }
                    _ => {}
                }
            }
        });
    if let Err(e) = spawned {
        log::warn!("app blocker: could not start: {e}");
    }
}

static OVERLAY_GEN: AtomicU64 = AtomicU64::new(0);

/// "Focused on: …" for 2.5 s at the top of the primary screen, without taking focus.
fn show_overlay(app: &AppHandle) {
    let generation = OVERLAY_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(w) = handle.get_webview_window(OVERLAY_LABEL) {
            let _ = w.show();
            let _ = w.emit("overlay-refresh", ());
        } else {
            let mut builder = WebviewWindowBuilder::new(
                &handle,
                OVERLAY_LABEL,
                WebviewUrl::App("index.html".into()),
            )
            .title("Momentum")
            .inner_size(OVERLAY_WIDTH, OVERLAY_HEIGHT)
            .resizable(false)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible_on_all_workspaces(true)
            .focused(false);
            if let Ok(Some(monitor)) = handle.primary_monitor() {
                let scale = monitor.scale_factor();
                let size = monitor.size().to_logical::<f64>(scale);
                let pos = monitor.position().to_logical::<f64>(scale);
                builder =
                    builder.position(pos.x + (size.width - OVERLAY_WIDTH) / 2.0, pos.y + 72.0);
            }
            if let Err(e) = builder.build() {
                log::warn!("app blocker: could not show the overlay: {e}");
            }
        }
    });
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(2500)).await;
        if OVERLAY_GEN.load(Ordering::SeqCst) == generation {
            let h = handle.clone();
            let _ = handle.run_on_main_thread(move || {
                if let Some(w) = h.get_webview_window(OVERLAY_LABEL) {
                    let _ = w.close();
                }
            });
        }
    });
}

fn stem(path: &str) -> String {
    std::path::Path::new(path)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default()
}

// ---------------------------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------------------------

#[cfg(windows)]
#[allow(unsafe_code)]
mod os {
    use super::{stem, Foreground};
    use momentum_core::blocking::{AppAction, AppIdentity};
    use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM};
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetForegroundWindow, GetWindow, GetWindowTextLengthW, GetWindowTextW,
        GetWindowThreadProcessId, IsWindowVisible, PostMessageW, ShowWindow, GW_OWNER, SW_MINIMIZE,
        WM_CLOSE,
    };

    fn image_path(pid: u32) -> Option<String> {
        // SAFETY: plain Win32 calls; the handle is closed before returning and the buffer
        // outlives the call that fills it (its length is passed in `len`).
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if process.is_null() {
                return None;
            }
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let ok =
                QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut len);
            CloseHandle(process);
            (ok != 0).then(|| String::from_utf16_lossy(&buf[..len as usize]))
        }
    }

    fn identity(pid: u32) -> Option<AppIdentity> {
        let path = image_path(pid)?;
        let exe = stem(&path);
        Some(AppIdentity {
            name: exe.clone(),
            exe,
            bundle_id: None,
        })
    }

    pub fn frontmost() -> Option<Foreground> {
        // SAFETY: GetForegroundWindow has no preconditions; `pid` is a valid out pointer.
        let (hwnd, pid) = unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_null() {
                return None;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, &mut pid);
            (hwnd, pid)
        };
        let mut buf = [0u16; 512];
        // SAFETY: the buffer length is passed and outlives the call.
        let len = unsafe { GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
        let title = String::from_utf16_lossy(&buf[..usize::try_from(len).unwrap_or(0)]);
        Some(Foreground {
            pid,
            identity: identity(pid)?,
            window: hwnd as u64,
            title,
        })
    }

    pub fn act(fg: &Foreground, action: AppAction) {
        let hwnd = fg.window as HWND;
        // SAFETY: the handle came from GetForegroundWindow; a stale handle only makes these
        // calls fail.
        unsafe {
            match action {
                AppAction::Hide => {
                    ShowWindow(hwnd, SW_MINIMIZE);
                }
                AppAction::Quit => {
                    PostMessageW(hwnd, WM_CLOSE, 0, 0);
                }
            }
        }
    }

    unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> windows_sys::core::BOOL {
        // SAFETY: `lparam` is the `&mut Vec<u32>` passed to EnumWindows below, alive for the
        // whole enumeration.
        let pids = unsafe { &mut *(lparam as *mut Vec<u32>) };
        // SAFETY: `hwnd` is provided by EnumWindows.
        unsafe {
            if IsWindowVisible(hwnd) != 0
                && GetWindowTextLengthW(hwnd) > 0
                && GetWindow(hwnd, GW_OWNER).is_null()
            {
                let mut pid = 0u32;
                GetWindowThreadProcessId(hwnd, &mut pid);
                if !pids.contains(&pid) {
                    pids.push(pid);
                }
            }
        }
        1
    }

    pub fn running_apps() -> Vec<(AppIdentity, String)> {
        let mut pids: Vec<u32> = Vec::new();
        // SAFETY: the callback only uses `lparam` as the vector above during this call.
        unsafe {
            EnumWindows(Some(collect), &mut pids as *mut Vec<u32> as LPARAM);
        }
        pids.into_iter()
            .filter_map(identity)
            .map(|id| {
                let pattern = id.exe.clone();
                (id, pattern)
            })
            .collect()
    }
}

// ---------------------------------------------------------------------------------------------
// macOS
// ---------------------------------------------------------------------------------------------

#[cfg(target_os = "macos")]
mod os {
    use super::{stem, Foreground};
    use momentum_core::blocking::{AppAction, AppIdentity};
    use objc2_app_kit::{NSApplicationActivationPolicy, NSRunningApplication, NSWorkspace};

    fn identity(app: &NSRunningApplication) -> AppIdentity {
        let name = app
            .localizedName()
            .map(|s| s.to_string())
            .unwrap_or_default();
        let exe = app
            .executableURL()
            .and_then(|u| u.path())
            .map(|p| stem(&p.to_string()))
            .unwrap_or_else(|| name.clone());
        AppIdentity {
            name,
            exe,
            bundle_id: app.bundleIdentifier().map(|s| s.to_string()),
        }
    }

    pub fn frontmost() -> Option<Foreground> {
        let app = NSWorkspace::sharedWorkspace().frontmostApplication()?;
        let pid = u32::try_from(app.processIdentifier()).ok()?;
        let identity = identity(&app);
        Some(Foreground {
            pid,
            title: identity.name.clone(),
            identity,
            window: 0,
        })
    }

    pub fn act(fg: &Foreground, action: AppAction) {
        let Ok(pid) = i32::try_from(fg.pid) else {
            return;
        };
        if let Some(app) = NSRunningApplication::runningApplicationWithProcessIdentifier(pid) {
            match action {
                AppAction::Hide => {
                    app.hide();
                }
                AppAction::Quit => {
                    app.terminate();
                }
            }
        }
    }

    pub fn running_apps() -> Vec<(AppIdentity, String)> {
        NSWorkspace::sharedWorkspace()
            .runningApplications()
            .iter()
            .filter(|a| a.activationPolicy() == NSApplicationActivationPolicy::Regular)
            .map(|a| {
                let id = identity(&a);
                let pattern = id.bundle_id.clone().unwrap_or_else(|| id.name.clone());
                (id, pattern)
            })
            .collect()
    }
}

// ---------------------------------------------------------------------------------------------
// Linux
// ---------------------------------------------------------------------------------------------

#[cfg(target_os = "linux")]
mod os {
    use super::{stem, Foreground};
    use momentum_core::blocking::{AppAction, AppIdentity};
    use x11rb::connection::Connection;
    use x11rb::protocol::xproto::{AtomEnum, ClientMessageEvent, ConnectionExt, EventMask};
    use x11rb::rust_connection::RustConnection;

    /// A pure Wayland session where X11 is not reachable at all.
    pub fn wayland_only() -> bool {
        std::env::var_os("WAYLAND_DISPLAY").is_some() && std::env::var_os("DISPLAY").is_none()
    }

    fn connect() -> Option<(RustConnection, u32)> {
        let (conn, screen) = x11rb::connect(None).ok()?;
        let root = conn.setup().roots.get(screen)?.root;
        Some((conn, root))
    }

    fn atom(conn: &RustConnection, name: &[u8]) -> Option<u32> {
        Some(conn.intern_atom(false, name).ok()?.reply().ok()?.atom)
    }

    fn identity(pid: u32) -> Option<AppIdentity> {
        let comm = std::fs::read_to_string(format!("/proc/{pid}/comm")).ok()?;
        let exe = std::fs::read_link(format!("/proc/{pid}/exe"))
            .ok()
            .map(|p| stem(&p.to_string_lossy()))
            .unwrap_or_else(|| comm.trim().to_owned());
        Some(AppIdentity {
            name: comm.trim().to_owned(),
            exe,
            bundle_id: None,
        })
    }

    pub fn frontmost() -> Option<Foreground> {
        if wayland_only() {
            return None;
        }
        let (conn, root) = connect()?;
        let active = atom(&conn, b"_NET_ACTIVE_WINDOW")?;
        let window = conn
            .get_property(false, root, active, AtomEnum::WINDOW, 0, 1)
            .ok()?
            .reply()
            .ok()?
            .value32()?
            .next()
            .filter(|w| *w != 0)?;
        let pid_atom = atom(&conn, b"_NET_WM_PID")?;
        let pid = conn
            .get_property(false, window, pid_atom, AtomEnum::CARDINAL, 0, 1)
            .ok()?
            .reply()
            .ok()?
            .value32()?
            .next()?;
        let title = atom(&conn, b"_NET_WM_NAME")
            .zip(atom(&conn, b"UTF8_STRING"))
            .and_then(|(name, utf8)| {
                conn.get_property(false, window, name, utf8, 0, 256)
                    .ok()?
                    .reply()
                    .ok()
            })
            .map(|r| String::from_utf8_lossy(&r.value).into_owned())
            .unwrap_or_default();
        Some(Foreground {
            pid,
            identity: identity(pid)?,
            window: u64::from(window),
            title,
        })
    }

    pub fn act(fg: &Foreground, action: AppAction) {
        let Some((conn, root)) = connect() else {
            return;
        };
        let Ok(window) = u32::try_from(fg.window) else {
            return;
        };
        let (name, data): (&[u8], [u32; 5]) = match action {
            // ICCCM: WM_CHANGE_STATE with IconicState (3) asks the WM to minimize.
            AppAction::Hide => (b"WM_CHANGE_STATE", [3, 0, 0, 0, 0]),
            // EWMH: _NET_CLOSE_WINDOW, source indication 2 (pager / tool).
            AppAction::Quit => (b"_NET_CLOSE_WINDOW", [0, 2, 0, 0, 0]),
        };
        let Some(kind) = atom(&conn, name) else {
            return;
        };
        let event = ClientMessageEvent::new(32, window, kind, data);
        let _ = conn.send_event(
            false,
            root,
            EventMask::SUBSTRUCTURE_REDIRECT | EventMask::SUBSTRUCTURE_NOTIFY,
            event,
        );
        let _ = conn.flush();
    }

    fn own_uid() -> Option<String> {
        uid_of("self")
    }

    fn uid_of(pid: &str) -> Option<String> {
        let status = std::fs::read_to_string(format!("/proc/{pid}/status")).ok()?;
        status
            .lines()
            .find_map(|l| l.strip_prefix("Uid:"))
            .and_then(|v| v.split_whitespace().next())
            .map(str::to_owned)
    }

    /// The user's processes (pid, identity).
    fn user_processes() -> Vec<(u32, AppIdentity)> {
        let Some(uid) = own_uid() else {
            return Vec::new();
        };
        let Ok(dir) = std::fs::read_dir("/proc") else {
            return Vec::new();
        };
        dir.filter_map(|e| e.ok()?.file_name().to_str()?.parse::<u32>().ok())
            .filter(|pid| uid_of(&pid.to_string()).as_deref() == Some(uid.as_str()))
            .filter_map(|pid| Some((pid, identity(pid)?)))
            .collect()
    }

    /// Wayland fallback for "quit": SIGTERM to the user's matching processes.
    pub fn terminate_matching(own_pid: u32, matches: &dyn Fn(&AppIdentity) -> bool) {
        for (pid, id) in user_processes() {
            if pid != own_pid && matches(&id) {
                log::info!("app blocker: SIGTERM {} ({pid})", id.exe);
                let _ = std::process::Command::new("kill")
                    .args(["-TERM", &pid.to_string()])
                    .status();
            }
        }
    }

    pub fn running_apps() -> Vec<(AppIdentity, String)> {
        // Processes with an executable under the usual app locations (not daemons or shells).
        user_processes()
            .into_iter()
            .filter(|(pid, _)| {
                std::fs::read_link(format!("/proc/{pid}/exe")).is_ok_and(|p| {
                    let p = p.to_string_lossy();
                    [
                        "/usr/bin/",
                        "/usr/lib/",
                        "/opt/",
                        "/snap/",
                        "/app/",
                        "/usr/share/",
                    ]
                    .iter()
                    .any(|prefix| p.starts_with(prefix))
                        || p.contains("/.local/")
                })
            })
            .map(|(_, id)| {
                let pattern = id.exe.clone();
                (id, pattern)
            })
            .collect()
    }
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
mod os {
    use super::Foreground;
    use momentum_core::blocking::{AppAction, AppIdentity};
    pub fn frontmost() -> Option<Foreground> {
        None
    }
    pub fn act(_: &Foreground, _: AppAction) {}
    pub fn running_apps() -> Vec<(AppIdentity, String)> {
        Vec::new()
    }
}
