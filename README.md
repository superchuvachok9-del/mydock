# NOVA Dock

A lightweight, native-feeling application dock for Windows 10 and 11, built with Rust and Slint.

## Current status

**Phase 2 — native application identity and icon rendering**

- [x] Rust + Slint desktop shell
- [x] Read shortcuts from the legacy Windows taskbar pinned-items folder when present
- [x] Enumerate visible top-level application windows
- [x] Identify running apps from their executable path instead of their window title
- [x] Extract native Windows application icons through the Windows Shell
- [x] Use friendly application names for common apps
- [x] Merge a running app with its pinned shortcut when their app identity matches
- [x] Resize the Dock to its content and allow horizontal scrolling when it reaches the screen edge
- [ ] Read all modern Windows 11 taskbar pins
- [ ] Replace the temporary refresh timer with WinEvent hooks
- [ ] Robust app identity and multi-window grouping
- [ ] Context menus, pin/unpin and user-managed favorites
- [ ] Persisted appearance and icon customization

## Build

Install stable Rust and the Visual C++ build tools, then run:

```powershell
cargo run
```

The Windows integration currently reads legacy taskbar shortcut files when available and discovers visible application windows. Windows 11 may store taskbar pins outside that legacy folder, so this version cannot yet guarantee that every pinned taskbar item is discovered. Running applications are discovered independently and should still appear with their executable's native icon and a friendly name where a mapping is available.

The Dock refreshes its list periodically for now. Event-driven window tracking, grouping multiple windows of one app, and full taskbar integration are still planned. The Windows taskbar remains enabled; NOVA Dock does not change shell settings or hide Explorer.

## Documentation

- [Architecture](docs/architecture.md)
- [Performance budget](docs/performance-budget.md)
