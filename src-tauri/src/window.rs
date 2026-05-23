//! Window management utilities
//!
//! Handles window positioning, resize constraints,
//! and macOS-specific overlay behavior.

use tauri::{AppHandle, WebviewWindow};

/// Set up the main window with overlay properties
pub fn setup(app_handle: &AppHandle, window: WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        // macOS-specific window setup can go here
        // e.g., NSPanel behavior, click-through toggling
    }

    let _ = app_handle;
    let _ = window;
}

/// Toggle click-through behavior on macOS
#[cfg(target_os = "macos")]
pub fn set_ignore_cursor_events(window: &WebviewWindow, ignore: bool) {
    let _ = window.set_ignore_cursor_events(ignore);
}

/// Stub for non-macOS
#[cfg(not(target_os = "macos"))]
pub fn set_ignore_cursor_events(_window: &WebviewWindow, _ignore: bool) {}
