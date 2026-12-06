use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

#[derive(Clone, Debug)]
pub struct DockEntry {
    pub title: String,
    pub symbol: String,
    pub hwnd: isize,
    pub shortcut: Option<PathBuf>,
}

impl DockEntry {
    fn from_title(title: String, hwnd: isize, shortcut: Option<PathBuf>) -> Self {
        let symbol = title
            .chars()
            .find(|character| character.is_alphanumeric())
            .map(|character| character.to_uppercase().to_string())
            .unwrap_or_else(|| "•".to_string());

        Self {
            title,
            symbol,
            hwnd,
            shortcut,
        }
    }
}

pub fn collect_dock_entries() -> Vec<DockEntry> {
    let mut entries = pinned_shortcuts();

    #[cfg(target_os = "windows")]
    {
        for window in visible_windows() {
            let duplicate = entries.iter().any(|entry| {
                let pinned = normalize(&entry.title);
                let running = normalize(&window.title);
                pinned == running || pinned.contains(&running) || running.contains(&pinned)
            });

            if !duplicate {
                entries.push(window);
            }
        }
    }

    entries
}

fn pinned_shortcuts() -> Vec<DockEntry> {
    let Some(app_data) = env::var_os("APPDATA") else {
        return Vec::new();
    };

    let folder = Path::new(&app_data)
        .join("Microsoft")
        .join("Internet Explorer")
        .join("Quick Launch")
        .join("User Pinned")
        .join("TaskBar");

    let Ok(items) = fs::read_dir(folder) else {
        return Vec::new();
    };

    let mut shortcuts = items
        .filter_map(Result::ok)
        .map(|item| item.path())
        .filter(|path| {
            path.extension()
                .and_then(|extension| extension.to_str())
                .is_some_and(|extension| extension.eq_ignore_ascii_case("lnk"))
        })
        .collect::<Vec<_>>();

    shortcuts.sort_by_key(|path| {
        path.file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .to_lowercase()
    });

    shortcuts
        .into_iter()
        .filter_map(|path| {
            let title = path.file_stem()?.to_string_lossy().trim().to_string();
            if title.is_empty() {
                return None;
            }
            Some(DockEntry::from_title(title, 0, Some(path)))
        })
        .collect()
}

fn normalize(value: &str) -> String {
    value
        .chars()
        .filter(|character| character.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

#[cfg(target_os = "windows")]
fn visible_windows() -> Vec<DockEntry> {
    use windows_sys::{
        Win32::{
            Foundation::{HWND, LPARAM},
            UI::WindowsAndMessaging::{
                EnumWindows, GW_OWNER, GetForegroundWindow, GetWindow, GetWindowTextLengthW,
                GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible,
            },
        },
        core::BOOL,
    };

    struct EnumContext {
        windows: Vec<DockEntry>,
        foreground: isize,
    }

    unsafe extern "system" fn collect(hwnd: HWND, parameter: LPARAM) -> BOOL {
        let context = unsafe { &mut *(parameter as *mut EnumContext) };

        if unsafe { IsWindowVisible(hwnd) } == 0 || !unsafe { GetWindow(hwnd, GW_OWNER) }.is_null()
        {
            return 1;
        }

        let length = unsafe { GetWindowTextLengthW(hwnd) };
        if length <= 0 {
            return 1;
        }

        let mut buffer = vec![0u16; (length + 1) as usize];
        let copied = unsafe { GetWindowTextW(hwnd, buffer.as_mut_ptr(), buffer.len() as i32) };
        if copied <= 0 {
            return 1;
        }

        let title = String::from_utf16_lossy(&buffer[..copied as usize])
            .trim()
            .to_string();
        if title.is_empty() {
            return 1;
        }

        let lower = title.to_lowercase();
        if lower == "nova dock" || lower == "program manager" {
            return 1;
        }

        let mut process_id = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, &mut process_id) };
        if process_id == std::process::id() {
            return 1;
        }

        context
            .windows
            .push(DockEntry::from_title(title, hwnd as isize, None));
        1
    }

    let mut context = EnumContext {
        windows: Vec::new(),
        foreground: unsafe { GetForegroundWindow() } as isize,
    };

    unsafe {
        EnumWindows(Some(collect), &mut context as *mut EnumContext as LPARAM);
    }

    context.windows.sort_by_key(|entry| {
        if entry.hwnd == context.foreground {
            0
        } else {
            1
        }
    });

    context.windows
}

pub fn activate_entry(entry: &DockEntry) {
    if let Some(shortcut) = &entry.shortcut {
        let _ = Command::new("explorer.exe").arg(shortcut).spawn();
        return;
    }

    #[cfg(target_os = "windows")]
    if entry.hwnd != 0 {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            SW_RESTORE, SetForegroundWindow, ShowWindow,
        };

        let hwnd = entry.hwnd as windows_sys::Win32::Foundation::HWND;
        unsafe {
            ShowWindow(hwnd, SW_RESTORE);
            SetForegroundWindow(hwnd);
        }
    }
}
