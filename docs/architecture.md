# Architecture

## Product boundary

NOVA Dock is a Windows desktop dock, not a general-purpose desktop widget suite. The first release focuses on launching pinned applications and presenting a reliable dock surface.

Smart Hide is intentionally out of scope for the initial version. The dock remains visible. The Windows taskbar will not be hidden until the replacement has been tested and a reliable recovery path exists.

## Initial technology direction

- **Rust** for application logic and Windows integration.
- **Slint** for declarative UI and animation.
- **Winit** for the initial desktop window/event-loop backend.
- **FemtoVG with OpenGL** as the initial renderer, because transparent WGPU windows on Windows require an explicitly selected Direct3D backend. The OpenGL path is the first transparency candidate and must still be validated on the user's GPU/driver.
- **Windows APIs** for shell integration, application launching, icon extraction, monitor/DPI information, and running-window tracking.

Slint is a starting point, not an irreversible commitment. Transparent-window behavior, animation quality, memory footprint, GPU activity, and compatibility on Windows 10/11 must be validated in a real build. The dock is initially positioned at the bottom-center of the primary display with a small bottom gap. Native Windows backdrop blur is not yet implemented; the current UI uses a translucent tint and subtle shadow. If the framework prevents reliable dock behavior, the windowing/rendering layer can be replaced while keeping the Rust application core.

## Planned modules

- `app`: application lifecycle and configuration.
- `dock`: dock layout, pinned items, hover state, and launch actions.
- `platform/windows`: HWND/window styles, shell integration, monitors, DPI, and taskbar coordination.
- `icons`: icon extraction, resizing, and disk/memory cache.
- `windows`: tracking visible application windows and active-window state.
- `settings`: versioned local configuration.

These modules will be introduced when their responsibilities are implemented; avoid speculative abstractions.

## Runtime principles

- Event-driven updates instead of tight polling loops.
- No repeated disk scans.
- Extract and cache icons rather than reloading them on every redraw.
- Stop animation work when no animation is active.
- Avoid unnecessary redraws when the dock is idle.
- Keep optional features out of the resident process until they are needed.

## Windows taskbar safety

Do not terminate Explorer, patch system files, or permanently alter shell settings. Any taskbar-hiding feature must use supported Windows mechanisms, preserve the user's original setting, and provide a recovery route if NOVA exits unexpectedly.
