#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod windows;

use std::{cell::RefCell, rc::Rc, time::Duration};

use slint::{
    ComponentHandle, Image, ModelRc, PhysicalSize, SharedString, Timer, TimerMode, VecModel,
};

slint::include_modules!();

#[cfg(target_os = "windows")]
fn position_dock(window: &MainWindow, item_count: usize) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CXSCREEN, SM_CYSCREEN};

    let screen_width = unsafe { GetSystemMetrics(SM_CXSCREEN) }.max(320);
    let screen_height = unsafe { GetSystemMetrics(SM_CYSCREEN) }.max(240);
    let dock_height = 104;
    let desired_width = (item_count as i32 * 68 + 40).max(280);
    let dock_width = desired_width.min(screen_width - 24);

    window
        .window()
        .set_size(PhysicalSize::new(dock_width as u32, dock_height as u32));

    let x = (screen_width - dock_width) / 2;
    let y = screen_height - dock_height - 8;
    window
        .window()
        .set_position(slint::PhysicalPosition::new(x, y));
}

fn main() -> Result<(), slint::PlatformError> {
    #[cfg(target_os = "windows")]
    unsafe {
        use windows_sys::Win32::UI::HiDpi::{
            DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext,
        };
        // Keep monitor metrics and window coordinates in the same physical-pixel space.
        SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }

    let window = MainWindow::new()?;

    #[cfg(target_os = "windows")]
    {
        let entries = Rc::new(RefCell::new(Vec::<windows::DockEntry>::new()));
        let click_entries = entries.clone();

        window.on_activate_app(move |index| {
            let entries = click_entries.borrow();
            if let Some(entry) = entries.get(index as usize) {
                windows::activate_entry(entry);
            }
        });

        let refresh_window = window.as_weak();
        let refresh_entries = entries.clone();
        let timer = Timer::default();
        timer.start(
            TimerMode::Repeated,
            Duration::from_millis(1200),
            move || {
                let next_entries = windows::collect_dock_entries();
                let titles = next_entries
                    .iter()
                    .map(|entry| SharedString::from(entry.title.as_str()))
                    .collect::<Vec<_>>();
                let icons = next_entries
                    .iter()
                    .map(|entry| entry.icon.clone())
                    .collect::<Vec<Image>>();
                let running = next_entries
                    .iter()
                    .map(|entry| entry.running)
                    .collect::<Vec<_>>();
                let active = next_entries
                    .iter()
                    .map(|entry| entry.active)
                    .collect::<Vec<_>>();

                *refresh_entries.borrow_mut() = next_entries;
                if let Some(refresh_window) = refresh_window.upgrade() {
                    let item_count = titles.len();
                    refresh_window.set_app_titles(ModelRc::new(VecModel::from(titles)));
                    refresh_window.set_app_icons(ModelRc::new(VecModel::from(icons)));
                    refresh_window.set_app_running(ModelRc::new(VecModel::from(running)));
                    refresh_window.set_app_active(ModelRc::new(VecModel::from(active)));
                    position_dock(&refresh_window, item_count);
                }
            },
        );

        // Keep the refresh timer alive for the lifetime of the UI event loop.
        std::mem::forget(timer);
    }

    window.run()
}
