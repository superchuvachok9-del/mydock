import { useMemo, useState } from 'react'
import { Canvas } from '@react-three/fiber'
import { Grid, OrbitControls } from '@react-three/drei'
import {
  Box, CircleHelp, Cylinder, Eye, FolderOpen, Grid3X3, Layers3,
  Maximize2, Minus, MousePointer2, Plus, Redo2, Rotate3D, Save,
  Settings2, Shapes, Undo2, X,
} from 'lucide-react'
import * as THREE from 'three'

type ShapeType = 'box' | 'sphere' | 'cylinder'
type Unit = 'mm' | 'cm'
type Part = {
  id: number
  name: string
  type: ShapeType
  size: [number, number, number]
  position: [number, number, number]
  color: string
}

const initialParts: Part[] = [
  { id: 1, name: 'Side panel', type: 'box', size: [18, 720, 560], position: [-291, 360, 0], color: '#c69a68' },
  { id: 2, name: 'Side panel', type: 'box', size: [18, 720, 560], position: [291, 360, 0], color: '#c69a68' },
  { id: 3, name: 'Top panel', type: 'box', size: [600, 18, 560], position: [0, 711, 0], color: '#d3ad7d' },
  { id: 4, name: 'Bottom panel', type: 'box', size: [600, 18, 560], position: [0, 9, 0], color: '#d3ad7d' },
  { id: 5, name: 'Shelf', type: 'box', size: [564, 18, 540], position: [0, 360, 0], color: '#d3ad7d' },
]

function PartMesh({ part, selected, onSelect }: { part: Part; selected: boolean; onSelect: () => void }) {
  const geometry = useMemo(() => {
    if (part.type === 'sphere') return new THREE.SphereGeometry(0.5, 32, 24)
    if (part.type === 'cylinder') return new THREE.CylinderGeometry(0.5, 0.5, 1, 32)
    return new THREE.BoxGeometry(1, 1, 1)
  }, [part.type])

  return (
    <mesh
      geometry={geometry}
      position={part.position.map(v => v / 1000) as [number, number, number]}
      scale={part.size.map(v => v / 1000) as [number, number, number]}
      onClick={event => { event.stopPropagation(); onSelect() }}
      castShadow
      receiveShadow
    >
      <meshStandardMaterial color={selected ? '#8bb8ff' : part.color} roughness={0.68} metalness={0.02} />
      {selected && <lineSegments>
        <edgesGeometry args={[geometry]} />
        <lineBasicMaterial color="#2868cf" />
      </lineSegments>}
    </mesh>
  )
}

function Scene({ parts, selectedId, onSelect }: { parts: Part[]; selectedId: number | null; onSelect: (id: number | null) => void }) {
  return (
    <Canvas shadows camera={{ position: [2.4, 1.8, 2.8], fov: 42 }} onPointerMissed={() => onSelect(null)}>
      <color attach="background" args={['#f5f6f7']} />
      <ambientLight intensity={0.75} />
      <directionalLight position={[4, 7, 5]} intensity={2.1} castShadow shadow-mapSize={[1024, 1024]} />
      <group>
        {parts.map(part => <PartMesh key={part.id} part={part} selected={part.id === selectedId} onSelect={() => onSelect(part.id)} />)}
      </group>
      <Grid
        position={[0, -0.008, 0]}
        args={[10, 10]}
        cellSize={0.1}
        cellThickness={0.5}
        cellColor="#d7dce2"
        sectionSize={1}
        sectionThickness={0.8}
        sectionColor="#c1c9d2"
        fadeDistance={8}
        infiniteGrid
      />
      <OrbitControls makeDefault target={[0, 0.36, 0]} minDistance={0.8} maxDistance={8} />
    </Canvas>
  )
}

export default function App() {
  const [parts, setParts] = useState<Part[]>(initialParts)
  const [selectedId, setSelectedId] = useState<number | null>(5)
  const [unit, setUnit] = useState<Unit>('mm')
  const [nextId, setNextId] = useState(6)
  const selected = parts.find(part => part.id === selectedId) ?? null
  const factor = unit === 'mm' ? 1 : 10
  const display = (value: number) => Number((value / factor).toFixed(1))
  const toMillimeters = (value: number) => value * factor

  const addPart = (type: ShapeType) => {
    const labels = { box: 'Box', sphere: 'Sphere', cylinder: 'Cylinder' }
    const size: [number, number, number] = type === 'sphere' ? [300, 300, 300] : type === 'cylinder' ? [120, 300, 120] : [300, 300, 300]
    const part: Part = { id: nextId, name: labels[type], type, size, position: [0, size[1] / 2, 0], color: '#c69a68' }
    setParts(current => [...current, part])
    setSelectedId(nextId)
    setNextId(id => id + 1)
  }

  const updateDimension = (axis: number, value: number) => {
    if (!selected || !Number.isFinite(value) || value <= 0) return
    setParts(current => current.map(part => part.id === selected.id
      ? { ...part, size: part.size.map((v, i) => i === axis ? toMillimeters(value) : v) as Part['size'] }
      : part))
  }

  const updatePosition = (axis: number, value: number) => {
    if (!selected || !Number.isFinite(value)) return
    setParts(current => current.map(part => part.id === selected.id
      ? { ...part, position: part.position.map((v, i) => i === axis ? toMillimeters(value) : v) as Part['position'] }
      : part))
  }

  const removeSelected = () => {
    if (!selected) return
    setParts(current => current.filter(part => part.id !== selected.id))
    setSelectedId(null)
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="#"><span className="brand-mark"><Shapes size={18} /></span><span>ROOMCRAFT</span></a>
        <div className="project-name"><span className="status-dot" /> Untitled project <span className="saved-label">All changes saved</span></div>
        <div className="top-actions">
          <button className="icon-button" title="Undo"><Undo2 size={17} /></button>
          <button className="icon-button" title="Redo"><Redo2 size={17} /></button>
          <span className="top-divider" />
          <button className="subtle-button"><FolderOpen size={16} /> Open</button>
          <button className="primary-button"><Save size={16} /> Save project</button>
        </div>
      </header>

      <div className="workspace">
        <aside className="left-panel">
          <div className="panel-heading"><span>CREATE</span><button className="tiny-icon" title="Help"><CircleHelp size={15} /></button></div>
          <div className="tool-section">
            <div className="section-label">PRIMITIVES</div>
            <div className="primitive-grid">
              <button className="primitive-button" onClick={() => addPart('box')}><Box size={20} /><span>Box</span></button>
              <button className="primitive-button" onClick={() => addPart('sphere')}><CircleHelp size={20} /><span>Sphere</span></button>
              <button className="primitive-button" onClick={() => addPart('cylinder')}><Cylinder size={20} /><span>Cylinder</span></button>
            </div>
          </div>
          <div className="panel-separator" />
          <div className="panel-heading layer-heading"><span>OBJECTS</span><span className="count-pill">{parts.length}</span></div>
          <div className="object-list">
            {parts.map(part => (
              <button key={part.id} className={`object-row ${selectedId === part.id ? 'active' : ''}`} onClick={() => setSelectedId(part.id)}>
                <span className={`object-icon ${part.type}`}>{part.type === 'box' ? <Box size={15} /> : part.type === 'sphere' ? <CircleHelp size={15} /> : <Cylinder size={15} />}</span>
                <span className="object-name">{part.name}</span><span className="object-type">{part.type}</span>
              </button>
            ))}
            {parts.length === 0 && <p className="empty-note">Your scene is empty. Add a primitive to begin.</p>}
          </div>
          <div className="left-footer"><Layers3 size={15} /> Scene hierarchy</div>
        </aside>

        <section className="viewport">
          <div className="viewport-toolbar">
            <div className="mode-switch"><button className="mode-active"><MousePointer2 size={15} /> Select</button><button><MoveIcon /> Move</button><button><Rotate3D size={15} /> Rotate</button></div>
            <div className="viewport-tools"><button className="icon-button" title="Grid"><Grid3X3 size={16} /></button><button className="icon-button" title="View"><Eye size={16} /></button><button className="icon-button" title="Focus"><Maximize2 size={16} /></button></div>
          </div>
          <div className="canvas-wrap"><Scene parts={parts} selectedId={selectedId} onSelect={setSelectedId} /></div>
          <div className="view-cube"><span>TOP</span><span className="cube-center">3D</span><span>FRONT</span></div>
          <div className="viewport-hint"><MousePointer2 size={13} /> Drag to orbit <span>·</span> Scroll to zoom <span>·</span> Click an object to select</div>
          <div className="coordinate-readout">WORLD <b>X 0</b><b>Y 0</b><b>Z 0</b></div>
        </section>

        <aside className="right-panel">
          <div className="inspector-header"><div><span className="eyebrow">INSPECTOR</span><h2>{selected ? selected.name : 'Nothing selected'}</h2></div>{selected && <button className="tiny-icon danger" onClick={removeSelected} title="Delete object"><X size={16} /></button>}</div>
          {selected ? (
            <div className="inspector-content">
              <div className="property-section">
                <div className="property-title"><span>DIMENSIONS</span><span className="unit-toggle"><button className={unit === 'mm' ? 'chosen' : ''} onClick={() => setUnit('mm')}>mm</button><button className={unit === 'cm' ? 'chosen' : ''} onClick={() => setUnit('cm')}>cm</button></span></div>
                {(['Width', 'Height', 'Depth'] as const).map((label, axis) => (
                  <label className="field-row" key={label}><span>{label}</span><div className="number-field"><input type="number" min="0.1" step="0.1" value={display(selected.size[axis])} onChange={event => updateDimension(axis, Number(event.target.value))} /><small>{unit}</small></div></label>
                ))}
              </div>
              <div className="property-section">
                <div className="property-title"><span>POSITION</span><span className="muted-unit">{unit}</span></div>
                {(['X', 'Y', 'Z'] as const).map((label, axis) => (
                  <label className="field-row" key={label}><span className="axis-label">{label}</span><div className="number-field"><input type="number" step="1" value={display(selected.position[axis])} onChange={event => updatePosition(axis, Number(event.target.value))} /><small>{unit}</small></div></label>
                ))}
              </div>
              <div className="property-section">
                <div className="property-title"><span>APPEARANCE</span></div>
                <div className="color-row"><span>Material color</span><input aria-label="Material color" type="color" value={selected.color} onChange={event => setParts(current => current.map(part => part.id === selected.id ? { ...part, color: event.target.value } : part))} /></div>
              </div>
              <div className="property-section"><div className="property-title"><span>OBJECT</span></div><div className="meta-row"><span>Type</span><b>{selected.type}</b></div><div className="meta-row"><span>ID</span><b>#{selected.id}</b></div></div>
            </div>
          ) : <div className="inspector-empty"><MousePointer2 size={22} /><p>Select an object in the scene or object list to edit its properties.</p></div>}
          <div className="inspector-bottom"><Settings2 size={15} /> Object properties</div>
        </aside>
      </div>
      <footer className="statusbar"><span><span className="status-dot" /> Ready</span><span>Units: {unit === 'mm' ? 'Millimeters' : 'Centimeters'}</span><span>Objects: {parts.length}</span><span className="status-spacer" /><span>ROOMCRAFT Preview 0.1</span></footer>
    </main>
  )
}

function MoveIcon() {
  return <Plus size={15} />
}
