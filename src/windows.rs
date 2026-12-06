use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

use slint::{Image, Rgba8Pixel, SharedPixelBuffer};

#[derive(Clone, Debug)]
pub struct DockEntry {
    pub title: String,
    pub app_key: String,
    pub icon: Image,
    pub hwnd: isize,
    pub shortcut: Option<PathBuf>,
    pub running: bool,
    pub active: bool,
}

impl DockEntry {
    fn new(
        title: String,
        app_key: String,
        icon: Image,
        hwnd: isize,
        shortcut: Option<PathBuf>,
        running: bool,
        active: bool,
    ) -> Self {
        Self {
            title,
            app_key,
            icon,
            hwnd,
            shortcut,
            running,
            active,
        }
    }
}

pub fn collect_dock_entries() -> Vec<DockEntry> {
    let mut entries = pinned_shortcuts();

    #[cfg(target_os = "windows")]
    {
        for window in visible_windows() {
            if let Some(pinned) = entries
                .iter_mut()
                .find(|entry| entry.app_key == window.app_key)
            {
                pinned.running = true;
                if window.active || pinned.hwnd == 0 {
                    pinned.hwnd = window.hwnd;
                    pinned.active = window.active;
                }
            } else {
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
            let stem = path.file_stem()?.to_string_lossy().trim().to_string();
            if stem.is_empty() {
                return None;
            }

            let app_key = canonical_app_key(&stem);
            let title = friendly_app_name(&stem);
            let icon = icon_for_path(&path);

            Some(DockEntry::new(
                title,
                app_key,
                icon,
                0,
                Some(path),
                false,
                false,
            ))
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

fn canonical_app_key(value: &str) -> String {
    let normalized = normalize(value);
    let compact = normalized.trim_end_matches("exe");

    match compact {
        "chrome" | "googlechrome" => "chrome".to_string(),
        "brave" | "bravebrowser" => "brave".to_string(),
        "msedge" | "microsoftedge" => "msedge".to_string(),
        "firefox" | "mozilla firefox" => "firefox".to_string(),
        "telegram" | "telegramdesktop" => "telegram".to_string(),
        "explorer" | "fileexplorer" => "explorer".to_string(),
        "code" | "visualstudiocode" => "code".to_string(),
        "spotify" => "spotify".to_string(),
        "discord" => "discord".to_string(),
        "steam" => "steam".to_string(),
        "yandexmusic" | "music" => "yandexmusic".to_string(),
        other => other.to_string(),
    }
}

fn friendly_app_name(value: &str) -> String {
    let key = canonical_app_key(value);
    match key.as_str() {
        "chrome" => "Google Chrome".to_string(),
        "brave" => "Brave".to_string(),
        "msedge" => "Microsoft Edge".to_string(),
        "firefox" => "Firefox".to_string(),
        "telegram" => "Telegram".to_string(),
        "explorer" => "File Explorer".to_string(),
        "code" => "Visual Studio Code".to_string(),
        "spotify" => "Spotify".to_string(),
        "discord" => "Discord".to_string(),
        "steam" => "Steam".to_string(),
        "yandexmusic" => "Яндекс Музыка".to_string(),
        "settings" | "systemsettings" => "Settings".to_string(),
        _ => {
            let without_extension = value.strip_suffix(".exe").unwrap_or(value);
            let mut chars = without_extension.chars();
            match chars.next() {
                Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
                None => "Application".to_string(),
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn process_executable(process_id: u32) -> Option<PathBuf> {
    use windows_sys::Win32::{
        Foundation::CloseHandle,
        System::Threading::{
            OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
        },
    };

    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, process_id) };
    if process.is_null() {
        return None;
    }

    let mut buffer = vec![0u16; 32_768];
    let mut length = buffer.len() as u32;
    let succeeded =
        unsafe { QueryFullProcessImageNameW(process, 0, buffer.as_mut_ptr(), &mut length) != 0 };
    unsafe { CloseHandle(process) };

    if !succeeded || length == 0 {
        return None;
    }

    Some(PathBuf::from(String::from_utf16_lossy(
        &buffer[..length as usize],
    )))
}

#[cfg(target_os = "windows")]
fn icon_for_path(path: &Path) -> Image {
    use std::{
        ffi::c_void,
        mem::{size_of, zeroed},
        ptr::null_mut,
        slice,
    };

    use windows_sys::Win32::{
        Graphics::Gdi::{
            BI_RGB, BITMAPINFO, BITMAPINFOHEADER, CreateCompatibleDC, CreateDIBSection,
            DIB_RGB_COLORS, DeleteDC, DeleteObject, GetDC, ReleaseDC, SelectObject,
        },
        UI::{
            Shell::{SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON, SHGetFileInfoW},
            WindowsAndMessaging::{DI_NORMAL, DestroyIcon, DrawIconEx},
        },
    };

    const ICON_SIZE: i32 = 32;
    let mut wide_path = path
        .as_os_str()
        .to_string_lossy()
        .encode_utf16()
        .collect::<Vec<_>>();
    wide_path.push(0);

    let mut file_info: SHFILEINFOW = unsafe { zeroed() };
    let result = unsafe {
        SHGetFileInfoW(
            wide_path.as_ptr(),
            0,
            &mut file_info,
            size_of::<SHFILEINFOW>() as u32,
            SHGFI_ICON | SHGFI_LARGEICON,
        )
    };
    if result == 0 || file_info.hIcon.is_null() {
        return Image::default();
    }

    let screen_dc = unsafe { GetDC(null_mut()) };
    if screen_dc.is_null() {
        unsafe { DestroyIcon(file_info.hIcon) };
        return Image::default();
    }

    let memory_dc = unsafe { CreateCompatibleDC(screen_dc) };
    if memory_dc.is_null() {
        unsafe {
            ReleaseDC(null_mut(), screen_dc);
            DestroyIcon(file_info.hIcon);
        }
        return Image::default();
    }

    let mut bitmap_info: BITMAPINFO = unsafe { zeroed() };
    bitmap_info.bmiHeader = BITMAPINFOHEADER {
        biSize: size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: ICON_SIZE,
        biHeight: -ICON_SIZE,
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB,
        ..unsafe { zeroed() }
    };

    let mut pixels: *mut c_void = null_mut();
    let bitmap = unsafe {
        CreateDIBSection(
            screen_dc,
            &bitmap_info,
            DIB_RGB_COLORS,
            &mut pixels,
            null_mut(),
            0,
        )
    };

    if bitmap.is_null() || pixels.is_null() {
        unsafe {
            DeleteDC(memory_dc);
            ReleaseDC(null_mut(), screen_dc);
            DestroyIcon(file_info.hIcon);
            if !bitmap.is_null() {
                DeleteObject(bitmap);
            }
        }
        return Image::default();
    }

    let previous = unsafe { SelectObject(memory_dc, bitmap) };
    unsafe {
        DrawIconEx(
            memory_dc,
            0,
            0,
            file_info.hIcon,
            ICON_SIZE,
            ICON_SIZE,
            0,
            null_mut(),
            DI_NORMAL,
        );
    }

    let source =
        unsafe { slice::from_raw_parts(pixels.cast::<u8>(), (ICON_SIZE * ICON_SIZE * 4) as usize) };
    let mut buffer = SharedPixelBuffer::<Rgba8Pixel>::new(ICON_SIZE as u32, ICON_SIZE as u32);
    let destination = buffer.make_mut_bytes();
    for (src, dst) in source.chunks_exact(4).zip(destination.chunks_exact_mut(4)) {
        dst[0] = src[2];
        dst[1] = src[1];
        dst[2] = src[0];
        dst[3] = if src[3] == 0 && (src[0] | src[1] | src[2]) != 0 {
            255
        } else {
            src[3]
        };
    }

    unsafe {
        SelectObject(memory_dc, previous);
        DeleteObject(bitmap);
        DeleteDC(memory_dc);
        ReleaseDC(null_mut(), screen_dc);
        DestroyIcon(file_info.hIcon);
    }

    Image::from_rgba8(buffer)
}

#[cfg(not(target_os = "windows"))]
fn icon_for_path(_path: &Path) -> Image {
    Image::default()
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

        let mut title_buffer = vec![0u16; (length + 1) as usize];
        let copied =
            unsafe { GetWindowTextW(hwnd, title_buffer.as_mut_ptr(), title_buffer.len() as i32) };
        if copied <= 0 {
            return 1;
        }

        let window_title = String::from_utf16_lossy(&title_buffer[..copied as usize])
            .trim()
            .to_string();
        if window_title.is_empty() {
            return 1;
        }

        let normalized_title = normalize(&window_title);
        if normalized_title == "novadock" || normalized_title == "programmanager" {
            return 1;
        }

        let mut process_id = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, &mut process_id) };
        if process_id == std::process::id() {
            return 1;
        }

        let Some(executable) = process_executable(process_id) else {
            return 1;
        };
        let Some(stem) = executable.file_stem().and_then(|value| value.to_str()) else {
            return 1;
        };

        let app_key = canonical_app_key(stem);
        let title = friendly_app_name(stem);
        let icon = icon_for_path(&executable);

        let active = hwnd as isize == context.foreground;
        context.windows.push(DockEntry::new(
            title,
            app_key,
            icon,
            hwnd as isize,
            None,
            true,
            active,
        ));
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
        return;
    }

    if let Some(shortcut) = &entry.shortcut {
        let _ = Command::new("explorer.exe").arg(shortcut).spawn();
    }
}
