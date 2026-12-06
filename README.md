# NOVA Dock

A lightweight, native-feeling application dock for Windows 10 and 11, built with Rust.

## Current status

**Phase 1 — first Windows application discovery**

- [x] Rust + Slint desktop shell
- [x] Read shortcuts from the legacy Windows taskbar pinned-items folder when present
- [x] Enumerate visible top-level application windows
- [x] Activate a running window by clicking its Dock item
- [x] Launch a discovered pinned shortcut
- [ ] Resolve real application icons and modern Windows 11 pin sources
- [ ] Replace the temporary refresh timer with WinEvent hooks
- [ ] Robust app identity and multi-window grouping
- [ ] Full taskbar integration and context menus

## Build

Install stable Rust, then run:

```powershell
cargo run
```

The current Windows integration is an early functional prototype. It reads legacy taskbar shortcut files when available and refreshes the visible-window list periodically. Windows 11 may store taskbar pins outside that legacy folder, so an empty pinned list does not mean Windows has no pinned applications. The dock uses letter tiles until native icon extraction is implemented.

The Windows taskbar remains enabled. NOVA Dock does not change shell settings or hide Explorer.

## Documentation

- [Architecture](docs/architecture.md)
- [Performance budget](docs/performance-budget.md)
