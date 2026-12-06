#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod windows;

use std::{cell::RefCell, rc::Rc, time::Duration};

use slint::{ComponentHandle, ModelRc, SharedString, Timer, TimerMode, VecModel};

slint::include_modules!();

#[cfg(target_os = "windows")]
fn position_dock(window: &MainWindow) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, SM_CXSCREEN, SM_CYSCREEN,
    };

    let screen_width = unsafe { GetSystemMetrics(SM_CXSCREEN) };
    let screen_height = unsafe { GetSystemMetrics(SM_CYSCREEN) };

    let dock_width = 470;
    let dock_height = 82;
    let x = (screen_width - dock_width) / 2;
    let y = screen_height - dock_height - 4;

    window
        .window()
        .set_position(slint::PhysicalPosition::new(x, y));
}

fn main() -> Result<(), slint::PlatformError> {
    let window = MainWindow::new()?;

    #[cfg(target_os = "windows")]
    position_dock(&window);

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
        timer.start(TimerMode::Repeated, Duration::from_millis(900), move || {
            let next_entries = windows::collect_dock_entries();
            let titles = next_entries
                .iter()
                .map(|entry| SharedString::from(entry.title.as_str()))
                .collect::<Vec<_>>();
            let symbols = next_entries
                .iter()
                .map(|entry| SharedString::from(entry.symbol.as_str()))
                .collect::<Vec<_>>();

            *refresh_entries.borrow_mut() = next_entries;
            if let Some(refresh_window) = refresh_window.upgrade() {
                refresh_window.set_app_titles(ModelRc::new(VecModel::from(titles)));
                refresh_window.set_app_symbols(ModelRc::new(VecModel::from(symbols)));
            }
        });

        // Keep the refresh timer alive for the lifetime of the UI event loop.
        std::mem::forget(timer);
    }

    window.run()
}
