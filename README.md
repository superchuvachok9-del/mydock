# NOVA Dock

A lightweight, native-feeling application dock for Windows 10 and 11, built with Rust.

NOVA Dock aims to provide a polished macOS-inspired dock without the overhead of a browser-based desktop shell.

## Current status

**Phase 0 — foundation and rendering prototype**

- [x] Repository and project direction established
- [x] Initial Rust + Slint application scaffold
- [ ] Verify Windows build in GitHub Actions
- [ ] Native Windows window integration
- [ ] Real application shortcuts and icon extraction
- [ ] Running-window indicators and taskbar integration

## Design goals

- Rust-first implementation
- No Electron or embedded Chromium runtime
- Event-driven behavior; no permanent polling loops
- Cached icons and metadata
- Idle CPU usage as close to zero as practical
- Measure memory and GPU usage instead of assuming Rust guarantees low overhead
- Never hide or modify the Windows taskbar until the replacement is reliable and recoverable

## Build

Install the stable Rust toolchain, then run:

```powershell
cargo run
```

The visual prototype uses Slint with its Winit backend and FemtoVG renderer. It currently includes sample SVG app icons, a translucent floating dock surface, and animated icon magnification on hover. Native backdrop blur and real Windows app-icon discovery remain future integration work.

## Documentation

- [Architecture](docs/architecture.md)
- [Performance budget](docs/performance-budget.md)
