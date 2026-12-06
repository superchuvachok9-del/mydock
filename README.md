# ROOMCRAFT

A simple, precise browser-based 3D editor for building furniture, objects, and rooms down to the millimeter.

## Product principles
- Friendly, minimal interface; no professional-CAD complexity.
- Real-world dimensions with millimeter precision.
- One reusable object model for primitives, furniture assemblies, and room structures.
- Local-first projects: no account or backend required for the first version.
- Build a reliable editor core before adding advanced catalogs and workflows.

## Planned technology
- React + TypeScript + Vite
- Three.js through React Three Fiber (stable v9 line, paired with React 19)
- Zustand for editor state
- IndexedDB for local project storage
- Vitest for unit tests

## First milestone
Create a usable 3D workspace with box, sphere, and cylinder primitives; select and transform objects; edit dimensions and positions numerically; switch between mm and cm; and save/reopen a project locally.

See the architecture document in docs/architecture.md.
