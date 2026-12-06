# Architecture

## Product boundary

NOVA Dock is a Windows desktop dock, not a general-purpose desktop widget suite. The first release focuses on launching pinned applications and presenting a reliable dock surface.

Smart Hide is intentionally out of scope for the initial version. The dock remains visible. The Windows taskbar will not be hidden until the replacement has been tested and a reliable recovery path exists.

## Initial technology direction

- **Rust** for application logic and Windows integration.
- **Slint** for declarative UI and animation.
- **Winit** for the initial desktop window/event-loop backend.
- **FemtoVG with OpenGL** as the initial renderer.
- **Windows APIs** for window discovery and activation. Shell shortcut discovery currently reads the legacy taskbar pin folder when present.

## Current implementation

- Visible top-level windows are enumerated and shown as temporary letter tiles.
- Clicking a running-window tile restores and activates that window.
- Legacy taskbar shortcut files are listed and launched through Explorer when the folder exists.
- Modern Windows 11 taskbar pins are not yet read.
- Window discovery currently refreshes on a lightweight timer. The planned WinEvent-hook implementation will replace this polling before performance tuning.
- Native application icon extraction, grouping, and context menus are not yet implemented.

## Runtime principles

- Avoid repeated disk scans.
- Move to event-driven window updates with WinEvent hooks.
- Cache extracted icons rather than reloading them on every redraw.
- Stop animation work when no animation is active.
- Avoid unnecessary redraws when the dock is idle.

## Windows taskbar safety

Do not terminate Explorer, patch system files, or permanently alter shell settings. Any taskbar-hiding feature must use supported Windows mechanisms, preserve the user's original setting, and provide a recovery route if NOVA exits unexpectedly.
