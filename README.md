# ROOMCRAFT

A simple, precise web-based 3D builder for furniture, objects and spaces.

## Product direction

ROOMCRAFT is designed for everyday makers, not professional CAD users. It combines a calm, minimal interface with real-world dimensions and a flexible part-based workflow.

### Core principles

- Real-world dimensions with millimeter and centimeter display.
- Build any object from individual geometric parts.
- Keep the interface approachable and uncluttered.
- Make dimensions, placement and relationships between parts explicit.
- Grow from object modeling into furniture, rooms and apartment planning.

## Technology

- React + TypeScript + Vite
- Three.js via React Three Fiber
- Drei for viewport controls and helpers
- Zustand planned for shared editor state

## Run locally

```bash
npm install
npm run dev
```

## Current foundation

The first scaffold includes a 3D viewport, primitive creation (box, sphere, cylinder), object selection, a scene list, editable dimensions and positions, and mm/cm display switching.

This is an early foundation, not a finished modeling tool. Saving, undo/redo, snapping, measurement tools, materials library, furniture workflows and room planning are planned next.
