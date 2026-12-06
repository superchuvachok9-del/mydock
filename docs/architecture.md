# ROOMCRAFT — Technical Architecture

## 1. Product scope
ROOMCRAFT is a browser application for creating accurate 3D models of furniture, everyday objects, and rooms. It should feel approachable and visually calm while preserving exact real-world dimensions.

The first release is an editor foundation, not a full furniture CAD/CAM suite.

## 2. Technology
- React + TypeScript + Vite — application shell, UI, and development/build tooling.
- Three.js + React Three Fiber — 3D viewport, geometry, camera, lighting, and materials. Use the stable React Three Fiber v9 line with React 19; do not adopt the v10 beta for the initial foundation.
- Zustand — editor state and commands.
- IndexedDB — local project persistence.
- Vitest — unit tests for units, geometry metadata, transforms, and project serialization.

Keep dependencies small. Add helper libraries only when a concrete editor feature needs them.

## 3. Units and coordinate conventions

### Canonical storage
- Store all user-facing linear dimensions as integer millimeters.
- Unit preference (mm or cm) affects formatting and input parsing only; it must never rewrite stored dimensions.
- Parse decimal centimeters into integer millimeters (for example, 12.5 cm = 125 mm). Reject or explicitly round values that cannot be represented as whole millimeters; never silently lose precision.
- Angles are stored in radians internally and displayed in degrees in the inspector.

### 3D conversion
- Define one world unit as one meter.
- Convert millimeters to Three.js world units only at the rendering boundary: worldUnits = millimeters / 1000.
- Convert back at the input boundary. Domain calculations should remain in millimeters.
- Use a documented axis convention: X = width, Y = height, Z = depth. Positive Y is up.

This separates real-world dimensions from rendering coordinates and avoids unit drift.

## 4. Domain model
Use a renderer-independent project model. Do not store Three.js objects, meshes, materials, or class instances in the saved document.

Initial concepts:
- Project: id, name, schemaVersion, createdAt, updatedAt, unitPreference, objects.
- SceneObject: id, name, kind, parentId, positionMm, rotationRad, dimensionsMm, materialId, visible, locked.
- Primitive kinds: box, sphere, cylinder, cone.
- Assembly: a parent object containing child objects, enabling furniture to be built from individual panels, rods, and primitives.
- MaterialDefinition: id, name, color, roughness, metalness, optional texture reference.

Dimensions should be typed by primitive kind. A box has width/height/depth; a sphere has diameter; a cylinder has diameter and height. Do not force irrelevant dimensions onto every primitive.

Use stable IDs and parent-child relationships. Grouping should not destroy the identity of component parts.

## 5. Editor modules
- app/ — app bootstrap, routes, global layout.
- features/viewport/ — 3D canvas, camera controls, selection and object picking.
- features/toolbar/ — add primitive, transform mode, undo/redo, view controls.
- features/object-tree/ — hierarchical object list and grouping.
- features/inspector/ — exact dimensions, position, rotation, visibility, material.
- features/measurements/ — measurement annotations and distance tools.
- features/projects/ — create, save, open, duplicate, import/export.
- core/units/ — parse, convert, format, validate mm/cm.
- core/geometry/ — primitive metadata and geometry factories.
- core/commands/ — editor commands and undo/redo history.
- core/snapping/ — future grid, vertex, edge, and face snapping.
- core/serialization/ — versioned project schema and migrations.
- store/ — Zustand slices or focused stores.

Keep domain logic independent from React components and Three.js wherever possible.

## 6. State and history
- Persist the serializable project document, not transient UI state.
- Keep selection, active tool, open panels, hover state, and camera state separate from core geometry where practical.
- Implement edits as explicit commands (create, delete, set dimensions, transform, group, ungroup).
- Undo/redo must reverse commands without mutating unrelated objects.
- Batch continuous drag interactions into one history entry when the user releases the pointer.

## 7. Persistence and exports

### First version
- IndexedDB for local autosave and named projects.
- A versioned JSON project format for portable backups.
- Validate loaded documents and migrate older schema versions.

### Later
- glTF/GLB for textured 3D scene export.
- OBJ as a simple geometry interchange option.
- STL only when mesh validation and manufacturing expectations are clearly defined.
- Furniture cut lists and dimensioned drawings as separate, explicit export features.

Do not promise manufacturing-ready output until panel joins, material thickness, edge treatment, clearances, and construction rules are represented correctly.

## 8. Precision and validation
- Domain values use integer millimeters for linear dimensions.
- Validate positive dimensions and safe numeric ranges.
- Define explicit rounding rules at unit-input boundaries.
- Add tests for mm/cm parsing and formatting, world-unit conversion, primitive dimensions, transform conversion, serialization, and undo/redo.
- Avoid relying on rendered pixel size as a source of measurement truth.

## 9. Milestones
1. Foundation — Vite/React/TypeScript app shell, responsive editor layout, lint/typecheck/test/build.
2. Viewport — Three.js scene, camera controls, grid, axes, primitive creation.
3. Precision editing — selection, numeric inspector, mm/cm toggle, position and rotation.
4. Editing workflow — object tree, grouping, snapping basics, undo/redo.
5. Projects — IndexedDB save/open, autosave, versioned JSON import/export.
6. Appearance — material presets, lighting and viewport polish.
7. Assemblies — furniture built from individual parts, measurements and cut-list foundations.
8. Spaces and exchange — room structures, doors/windows, GLB/OBJ export.

## 10. First milestone acceptance criteria
- User can create a box, sphere, and cylinder.
- User can select objects in the viewport and from the object tree.
- User can edit dimensions and position numerically.
- Switching mm/cm changes display and parsing, not stored geometry.
- Scene dimensions remain consistent after save and reload.
- Core unit and serialization behavior has automated tests.
- The application has a clean, minimal interface and no placeholder controls that pretend to work.
