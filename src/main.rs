#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

slint::include_modules!();

#[cfg(target_os = "windows")]
fn position_dock(window: &MainWindow) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, SM_CXSCREEN, SM_CYSCREEN,
    };

    let screen_width = unsafe { GetSystemMetrics(SM_CXSCREEN) };
    let screen_height = unsafe { GetSystemMetrics(SM_CYSCREEN) };

    let dock_width = 610;
    let dock_height = 108;
    let x = (screen_width - dock_width) / 2;
    // Keep only a small breathing gap below the dock.
    let y = screen_height - dock_height - 12;

    window
        .window()
        .set_position(slint::PhysicalPosition::new(x, y));
}

fn main() -> Result<(), slint::PlatformError> {
    let window = MainWindow::new()?;

    #[cfg(target_os = "windows")]
    position_dock(&window);

    window.run()
}
