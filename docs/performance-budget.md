# Performance budget

These are engineering targets, not measured claims. They will be revised only after profiling representative Windows 10 and Windows 11 systems.

## Initial targets

| Metric | Target |
| --- | ---: |
| Idle CPU | As close to 0% as practical; no recurring polling loop |
| Resident memory | Aim for 20–40 MiB for the basic dock |
| Memory with settings open | Aim to stay below 60 MiB |
| Animation | Smooth 60 FPS when the display and hardware permit |
| Idle redraws | No continuous animation/redraw when the pointer is still |

## Measurement rules

- Record process working set and private bytes separately.
- Record GPU engine activity separately from CPU usage.
- Measure cold start, steady-state idle, pointer hover, and settings-open scenarios.
- Test with a small and a larger pinned-app collection.
- Record Windows version, display scale, resolution, renderer, and hardware for every benchmark.
- Compare release builds, not debug builds.

## Important caveats

Rust does not guarantee a fixed memory footprint or a universal speed multiplier. Renderer choice, graphics resources, window composition, icon caches, and the number of tracked windows all affect resource use.

The WGPU renderer may use GPU resources even while the dock is idle. We will profile this and consider alternative rendering/window strategies if the measured cost is not acceptable.
