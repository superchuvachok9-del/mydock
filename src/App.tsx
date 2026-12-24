import { Suspense, useEffect, useMemo, useRef, useState, type RefObject, type ChangeEvent, type MouseEvent } from 'react'
import { Canvas, useLoader } from '@react-three/fiber'
import { Grid, OrbitControls, TransformControls } from '@react-three/drei'
import { Box, CircleHelp, Cylinder, Copy, DoorOpen, BedDouble, Table2, Eye, FolderOpen, Layers3, Maximize2, MousePointer2, Plus, Redo2, Rotate3D, Ruler, Save, Settings2, Shapes, Trash2, Undo2, Upload, X, Images, ImagePlus, Send, Sparkles } from 'lucide-react'
import * as THREE from 'three'
import { deleteLibraryProject, listLibraryProjects, loadLibraryProject, saveLibraryProject, type LibraryProject } from './projectLibrary'
import { createProjectFile, parseProjectFile } from './projectFormat'
import ReconstructionPanel, { type ReconstructionMode } from './ReconstructionPanel'
import ObjectPanel from './ObjectPanel'
import { buildObject, type Spec } from './objectGenerator'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'

type ShapeType = 'box' | 'sphere' | 'cylinder' | 'model'
type Unit = 'mm' | 'cm'
type ToolMode = 'select' | 'translate' | 'rotate' | 'scale'
type RoomShape = 'rectangle' | 'square' | 'narrow' | 'l-shape'
type Part = { id: number; name: string; type: ShapeType; size: [number, number, number]; position: [number, number, number]; rotation: [number, number, number]; color: string; folder?: string; modelUrl?: string; fileName?: string }
type Room = { shape: RoomShape; width: number; depth: number; height: number }
type ReferencePhoto = { id: string; name: string; dataUrl: string; addedAt: string }
type ProjectSnapshot = { parts: Part[]; room: Room; projectName: string; photos: ReferencePhoto[]; selectedId: number | null }
const mm = (v: number) => v / 1000
const initialParts: Part[] = [
  { id: 1, name: 'Left side', type: 'box', size: [18,720,560], position: [-291,360,0], rotation: [0,0,0], color: '#bd9568' },
  { id: 2, name: 'Right side', type: 'box', size: [18,720,560], position: [291,360,0], rotation: [0,0,0], color: '#bd9568' },
  { id: 3, name: 'Top panel', type: 'box', size: [600,18,560], position: [0,711,0], rotation: [0,0,0], color: '#d2b184' },
  { id: 4, name: 'Bottom panel', type: 'box', size: [600,18,560], position: [0,9,0], rotation: [0,0,0], color: '#d2b184' },
  { id: 5, name: 'Shelf', type: 'box', size: [564,18,540], position: [0,360,0], rotation: [0,0,0], color: '#d2b184' },
]
const AUTOSAVE_KEY = 'roomcraft.autosave.v1'
function readAutosave(): { parts: Part[]; room: Room; projectName: string; selectedId: number | null; photos: ReferencePhoto[] } | null {
  try {
    const raw = window.localStorage.getItem(AUTOSAVE_KEY)
    if (!raw) return null
    const data = JSON.parse(raw)
    if (!Array.isArray(data.parts) || !data.room || typeof data.room.width !== 'number') return null
    return {
      parts: data.parts,
      room: data.room,
      projectName: typeof data.projectName === 'string' ? data.projectName : 'Untitled project',
      selectedId: typeof data.selectedId === 'number' ? data.selectedId : data.parts[0]?.id ?? null,
      photos: Array.isArray(data.photos) ? data.photos.filter((photo: any) => photo && typeof photo.id === 'string' && typeof photo.name === 'string' && typeof photo.dataUrl === 'string' && photo.dataUrl.startsWith('data:image/')) : [],
    }
  } catch {
    return null
  }
}
const roomPresets = [
  { id: 'rectangle' as RoomShape, title: 'Rectangle', subtitle: 'Standard room', width: 4000, depth: 3500 },
  { id: 'square' as RoomShape, title: 'Square', subtitle: 'Balanced layout', width: 4000, depth: 4000 },
  { id: 'narrow' as RoomShape, title: 'Narrow', subtitle: 'Long room', width: 2800, depth: 5200 },
  { id: 'l-shape' as RoomShape, title: 'L-shaped', subtitle: 'Corner layout', width: 5000, depth: 4500 },
]
function fitObject(source: THREE.Object3D) {
  const clone = source.clone(true)
  const bounds = new THREE.Box3().setFromObject(clone)
  const size = bounds.getSize(new THREE.Vector3())
  clone.position.sub(bounds.getCenter(new THREE.Vector3()))
  const largest = Math.max(size.x, size.y, size.z) || 1
  clone.scale.multiplyScalar(1 / largest)
  return clone
}
function GltfAsset({ url }: { url: string }) {
  const data = useLoader(GLTFLoader, url)
  const object = useMemo(() => fitObject(data.scene), [data.scene])
  return <primitive object={object} />
}
function ObjAsset({ url }: { url: string }) {
  const data = useLoader(OBJLoader, url)
  const object = useMemo(() => fitObject(data), [data])
  return <primitive object={object} />
}
function StlAsset({ url, color }: { url: string; color: string }) {
  const source = useLoader(STLLoader, url)
  const geometry = useMemo(() => {
    const clone = source.clone()
    clone.computeBoundingBox()
    const bounds = clone.boundingBox
    if (bounds) {
      const size = bounds.getSize(new THREE.Vector3())
      const center = bounds.getCenter(new THREE.Vector3())
      clone.translate(-center.x, -center.y, -center.z)
      const scale = 1 / (Math.max(size.x, size.y, size.z) || 1)
      clone.scale(scale, scale, scale)
    }
    return clone
  }, [source])
  return <mesh geometry={geometry}><meshStandardMaterial color={color} roughness={0.65} metalness={0.08} /></mesh>
}
function ImportedAsset({ part }: { part: Part }) {
  const ext = part.fileName?.split('.').pop()?.toLowerCase()
  if (ext === 'obj') return <ObjAsset url={part.modelUrl!} />
  if (ext === 'stl') return <StlAsset url={part.modelUrl!} color={part.color} />
  return <GltfAsset url={part.modelUrl!} />
}
function PartMesh({ part, selected, showControls = true, mode, snap, transformSpace, onSelect, onTransform, onStart, onEnd }: {
  part: Part; selected: boolean; showControls?: boolean; mode: ToolMode; snap: number; transformSpace: 'world'|'local'; onSelect: (event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => void
  onTransform: (p: [number,number,number], r: [number,number,number], s: [number,number,number]) => void
  onStart: () => void; onEnd: () => void
}) {
  const objectRef = useRef<THREE.Group>(null!)
  const geometry = useMemo(() => part.type === 'sphere' ? new THREE.SphereGeometry(0.5,32,24) : part.type === 'cylinder' ? new THREE.CylinderGeometry(0.5,0.5,1,32) : new THREE.BoxGeometry(1,1,1), [part.type])
  const content = part.type === 'model'
    ? <Suspense fallback={<mesh><boxGeometry args={[0.7,0.7,0.7]} /><meshStandardMaterial color="#aab4c2" wireframe /></mesh>}><ImportedAsset part={part} /></Suspense>
    : <mesh geometry={geometry} castShadow receiveShadow><meshStandardMaterial color={selected ? '#8bb8ff' : part.color} roughness={0.68} metalness={0.02} /></mesh>
  const object = <group ref={objectRef} position={part.position.map(mm) as [number,number,number]} rotation={part.rotation} scale={part.size.map(mm) as [number,number,number]} onClick={e => { e.stopPropagation(); onSelect(e) }}>
    {content}
    {selected && part.type !== 'model' && <lineSegments geometry={new THREE.EdgesGeometry(geometry)}><lineBasicMaterial color="#2868cf" /></lineSegments>}
  </group>
  if (!selected || mode === 'select' || !showControls) return object

  // Keep the live Three.js transform out of React state while dragging.
  // Re-rendering on every pointer movement reapplies stale position/scale props
  // and makes the gizmo appear to move while the object snaps back.
  const finishTransform = () => {
    const o = objectRef.current
    if (o) {
      onTransform(
        [o.position.x * 1000, o.position.y * 1000, o.position.z * 1000],
        [o.rotation.x, o.rotation.y, o.rotation.z],
        [o.scale.x * 1000, o.scale.y * 1000, o.scale.z * 1000]
      )
    }
    onEnd()
  }

  return <>
    {object}
    <TransformControls
      object={objectRef}
      mode={mode === 'translate' ? 'translate' : mode === 'rotate' ? 'rotate' : 'scale'}
      translationSnap={snap ? mm(snap) : undefined}
      rotationSnap={Math.PI / 36}
      scaleSnap={0.01}
      space={transformSpace}
      size={1.15}
      onMouseDown={onStart}
      onMouseUp={finishTransform}
    />
  </>
}
function RoomShell({ room }: { room: Room }) {
  const w = mm(room.width), d = mm(room.depth), h = mm(room.height)
  const mat = <meshStandardMaterial color="#dce4ec" transparent opacity={0.2} depthWrite={false} />
  return <group>
    {room.shape === 'l-shape' ? <>
      <mesh rotation={[-Math.PI/2,0,0]} position={[0,-0.012,-d*0.29]} receiveShadow><planeGeometry args={[w,d*0.42]} /><meshStandardMaterial color="#e8edf1" roughness={0.9} /></mesh>
      <mesh rotation={[-Math.PI/2,0,0]} position={[-w*0.275,-0.012,d*0.21]} receiveShadow><planeGeometry args={[w*0.45,d*0.58]} /><meshStandardMaterial color="#e8edf1" roughness={0.9} /></mesh>
    </> : <mesh rotation={[-Math.PI/2,0,0]} position={[0,-0.012,0]} receiveShadow><planeGeometry args={[w,d]} /><meshStandardMaterial color="#e8edf1" roughness={0.9} /></mesh>}
    <mesh position={[0,h/2,-d/2]}><boxGeometry args={[w,h,0.035]} />{mat}</mesh>
    <mesh position={[-w/2,h/2,0]}><boxGeometry args={[0.035,h,d]} /><meshStandardMaterial color="#dce4ec" transparent opacity={0.16} depthWrite={false} /></mesh>
    <mesh position={[w/2,h/2,0]}><boxGeometry args={[0.035,h,d]} /><meshStandardMaterial color="#dce4ec" transparent opacity={0.1} depthWrite={false} /></mesh>
    {room.shape === 'l-shape' && <mesh position={[w*0.19,h/2,d*0.12]}><boxGeometry args={[0.07,h,d*0.7]} /><meshStandardMaterial color="#dce4ec" transparent opacity={0.24} depthWrite={false} /></mesh>}
    <lineSegments position={[0,0.001,0]}><edgesGeometry args={[new THREE.BoxGeometry(w,0.002,d)]} /><lineBasicMaterial color="#b9c5d0" /></lineSegments>
  </group>
}
function MultiTransformControls({ parts, selectedIds, mode, snap, transformSpace, onTransform, onStart, onEnd }: {
  parts: Part[]; selectedIds: number[]; mode: ToolMode; snap: number; transformSpace: 'world'|'local'
  onTransform: (updates: { id: number; position: [number,number,number]; rotation: [number,number,number]; size: [number,number,number] }[]) => void
  onStart: () => void; onEnd: () => void
}) {
  const groupRef = useRef<THREE.Group>(null!)
  const startGroupMatrix = useRef(new THREE.Matrix4())
  const startObjects = useRef<{ id: number; matrix: THREE.Matrix4 }[]>([])
  const selectedParts = parts.filter(part => selectedIds.includes(part.id))
  useEffect(() => {
    const group = groupRef.current
    if (!group || !selectedParts.length) return
    group.position.set(
      selectedParts.reduce((sum, part) => sum + mm(part.position[0]), 0) / selectedParts.length,
      selectedParts.reduce((sum, part) => sum + mm(part.position[1]), 0) / selectedParts.length,
      selectedParts.reduce((sum, part) => sum + mm(part.position[2]), 0) / selectedParts.length
    )
    group.rotation.set(0, 0, 0)
    group.scale.set(1, 1, 1)
    group.updateMatrixWorld(true)
  }, [selectedIds.join(',')])
  if (selectedParts.length < 2 || mode === 'select') return null
  const begin = () => {
    const group = groupRef.current
    if (!group) return
    group.updateMatrixWorld(true)
    startGroupMatrix.current.copy(group.matrixWorld)
    startObjects.current = selectedParts.map(part => {
      const position = new THREE.Vector3(...part.position.map(mm) as [number,number,number])
      const rotation = new THREE.Euler(...part.rotation)
      const quaternion = new THREE.Quaternion().setFromEuler(rotation)
      const scale = new THREE.Vector3(...part.size.map(mm) as [number,number,number])
      return { id: part.id, matrix: new THREE.Matrix4().compose(position, quaternion, scale) }
    })
    onStart()
  }
  const applyTransform = () => {
    const group = groupRef.current
    if (!group || !startObjects.current.length) return
    group.updateMatrixWorld(true)
    const delta = group.matrixWorld.clone().multiply(startGroupMatrix.current.clone().invert())
    const updates = startObjects.current.map(item => {
      const transformed = delta.clone().multiply(item.matrix)
      const position = new THREE.Vector3(), quaternion = new THREE.Quaternion(), scale = new THREE.Vector3()
      transformed.decompose(position, quaternion, scale)
      const euler = new THREE.Euler().setFromQuaternion(quaternion)
      return {
        id: item.id,
        position: [position.x * 1000, position.y * 1000, position.z * 1000] as [number,number,number],
        rotation: [euler.x, euler.y, euler.z] as [number,number,number],
        size: [Math.abs(scale.x) * 1000, Math.abs(scale.y) * 1000, Math.abs(scale.z) * 1000] as [number,number,number]
      }
    })
    onTransform(updates)
  }
  const finish = () => {
    applyTransform()
    startObjects.current = []
    onEnd()
  }
  return <><group ref={groupRef} /><TransformControls
    object={groupRef}
    mode={mode === 'translate' ? 'translate' : mode === 'rotate' ? 'rotate' : 'scale'}
    translationSnap={snap ? mm(snap) : undefined}
    rotationSnap={Math.PI / 36}
    scaleSnap={0.01}
    space={transformSpace}
    size={1.15}
    onMouseDown={begin}
    onObjectChange={applyTransform}
    onMouseUp={finish}
  /></>
}
function Scene({ parts, selectedId, selectedIds, mode, snap, transformSpace, room, onSelect, onTransform, onTransformMany, onStart, onEnd, controlsRef }: {
  parts: Part[]; selectedId: number | null; selectedIds: number[]; mode: ToolMode; snap: number; transformSpace: 'world'|'local'; room: Room
  onSelect: (id: number|null, modifiers?: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => void
  onTransform: (id: number,p: [number,number,number],r: [number,number,number],s: [number,number,number]) => void
  onTransformMany: (updates: { id: number; position: [number,number,number]; rotation: [number,number,number]; size: [number,number,number] }[]) => void
  onStart: () => void; onEnd: () => void; controlsRef: RefObject<any>
}) {
  return <Canvas shadows camera={{ position: [3.3,2.5,4.1], fov: 42 }} onPointerMissed={() => onSelect(null)}>
    <color attach="background" args={['#f3f5f7']} /><ambientLight intensity={0.78} />
    <directionalLight position={[4,7,5]} intensity={2.1} castShadow shadow-mapSize={[1024,1024]} />
    <RoomShell room={room} />
    {parts.map(p => <PartMesh key={p.id} part={p} selected={selectedIds.includes(p.id)} showControls={selectedIds.length === 1 && p.id === selectedId} mode={mode} snap={snap} transformSpace={transformSpace} onSelect={modifiers => onSelect(p.id, modifiers)} onTransform={(pos,rot,size) => onTransform(p.id,pos,rot,size)} onStart={onStart} onEnd={onEnd} />)}
    <MultiTransformControls parts={parts} selectedIds={selectedIds} mode={mode} snap={snap} transformSpace={transformSpace} onTransform={onTransformMany} onStart={onStart} onEnd={onEnd} />
    <Grid position={[0,-0.006,0]} args={[20,20]} cellSize={0.1} cellThickness={0.45} cellColor="#d7dfe6" sectionSize={1} sectionThickness={0.8} sectionColor="#bdc9d5" fadeDistance={14} infiniteGrid />
    <OrbitControls ref={controlsRef} makeDefault enabled target={[0,0.65,0]} minDistance={0.08} maxDistance={80} enableDamping dampingFactor={0.08} rotateSpeed={0.8} panSpeed={0.9} zoomSpeed={0.9} mouseButtons={{ LEFT: -1 as THREE.MOUSE, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.PAN }} />
  </Canvas>
}
function DraftNumberInput({ value, min, step = 1, suffix, onCommit, className = '' }: {
  value: number; min?: number; step?: number; suffix?: string; onCommit: (value: number) => void; className?: string
}) {
  const [draft, setDraft] = useState(String(value))
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (document.activeElement !== inputRef.current) setDraft(String(value))
  }, [value])
  const commit = () => {
    const parsed = Number(draft.trim().replace(',', '.'))
    if (draft.trim() === '' || !Number.isFinite(parsed)) { setDraft(String(value)); return }
    const next = min === undefined ? parsed : Math.max(min, parsed)
    setDraft(String(next))
    if (next !== value) onCommit(next)
  }
  return <div className={className}>
    <input
      ref={inputRef}
      type="text"
      inputMode="decimal"
      value={draft}
      onFocus={e => e.currentTarget.select()}
      onChange={e => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() }
        if (e.key === 'Escape') { e.preventDefault(); setDraft(String(value)); e.currentTarget.blur() }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault()
          const current = Number(draft.replace(',', '.'))
          const base = Number.isFinite(current) ? current : value
          const next = base + (e.key === 'ArrowUp' ? step : -step)
          const bounded = min === undefined ? next : Math.max(min, next)
          setDraft(String(bounded))
          onCommit(bounded)
        }
      }}
      aria-label={suffix ? 'Numeric value ' + suffix : 'Numeric value'}
    />
    {suffix && <small>{suffix}</small>}
  </div>
}

export default function App() {
  const [screen,setScreen] = useState<'home'|'editor'>('home')
  const [reconstructionOpen,setReconstructionOpen] = useState(false)
  const [objectPanelOpen,setObjectPanelOpen] = useState(false)
  const [aiOpen,setAiOpen] = useState(false)
  const [aiDraft,setAiDraft] = useState('')
  const [aiLoading,setAiLoading] = useState(false)
  const [aiMessages,setAiMessages] = useState<{role:'user'|'assistant';content:string}[]>([{role:'assistant',content:'Hi! I can create shapes and editable furniture, place objects by coordinates or relative to other items, and modify the current scene. What should we build?'}])
  const aiScrollRef = useRef<HTMLDivElement>(null)
  const [activeProjectId,setActiveProjectId] = useState<string|null>(() => readAutosave() ? 'legacy' : null)
  const [recentProjects,setRecentProjects] = useState<LibraryProject<ProjectSnapshot>[]>([])
  const [projectSearch,setProjectSearch] = useState('')
  const [sortOrder,setSortOrder] = useState<'recent'|'oldest'>('recent')
  const [parts,setParts] = useState<Part[]>(() => readAutosave()?.parts ?? initialParts)
  const [selectedId,setSelectedId] = useState<number|null>(() => readAutosave()?.selectedId ?? 5)
  const [selectedIds,setSelectedIds] = useState<number[]>(() => { const id = readAutosave()?.selectedId ?? 5; return id === null ? [] : [id] })
  const selectionAnchor = useRef<number | null>(null)
  const [unit,setUnit] = useState<Unit>('mm')
  const [mode,setMode] = useState<ToolMode>('select')
  const [transformSpace,setTransformSpace] = useState<'world'|'local'>('world')
  const [room,setRoom] = useState<Room>(() => readAutosave()?.room ?? {shape:'rectangle',width:4000,depth:3500,height:2700})
  const [snap,setSnap] = useState(10)
  const [nextId,setNextId] = useState(() => Math.max(6, ...((readAutosave()?.parts ?? initialParts).map(p => p.id + 1))))
  const [history,setHistory] = useState<{past:Part[][];future:Part[][]}>({past:[],future:[]})
  const clipboardRef = useRef<Part[]|null>(null)
  const [collapsedFolders,setCollapsedFolders] = useState<string[]>([])
  const draggedPartIds = useRef<number[]>([])
  const [leftTab,setLeftTab] = useState<'objects'|'room'|'photos'>('objects')
  const [projectName,setProjectName] = useState(() => readAutosave()?.projectName ?? 'Untitled project')
  const [photos,setPhotos] = useState<ReferencePhoto[]>(() => readAutosave()?.photos ?? [])
  const [message,setMessage] = useState(() => readAutosave() ? 'Restored autosave' : 'Ready')
  const fileInput = useRef<HTMLInputElement>(null)
  const projectInput = useRef<HTMLInputElement>(null)
  const dragStart = useRef<Part[]|null>(null)
  const controlsRef = useRef<any>(null)
  const autosaveTimer = useRef<number | null>(null)
  useEffect(() => {
    let cancelled = false
    const hydrateLibrary = async () => {
      try {
        let records = await listLibraryProjects<ProjectSnapshot>()
        if (!records.length) {
          const legacy = readAutosave()
          if (legacy) {
            const migrated: LibraryProject<ProjectSnapshot> = { id: 'legacy', name: legacy.projectName || 'Recovered project', updatedAt: new Date().toISOString(), data: { parts: legacy.parts, room: legacy.room, projectName: legacy.projectName, photos: legacy.photos, selectedId: legacy.selectedId } }
            await saveLibraryProject(migrated)
            records = [migrated]
          }
        }
        if (!cancelled) setRecentProjects(records)
      } catch (error) { console.warn('ROOMCRAFT project library is unavailable.', error) }
    }
    void hydrateLibrary()
    return () => { cancelled = true }
  }, [])
  useEffect(() => {
    if (screen !== 'editor') return
    const persist = () => {
      const payload = JSON.stringify({ version: 3, projectName, parts, room, photos, selectedId, savedAt: new Date().toISOString() })
        try { window.localStorage.setItem(AUTOSAVE_KEY, payload) }
        catch { setMessage('Recovery copy unavailable — saving to project library') }
        const id = activeProjectId ?? 'project-' + Date.now().toString(36)
        const record: LibraryProject<ProjectSnapshot> = { id, name: projectName.trim() || 'Untitled project', updatedAt: new Date().toISOString(), data: { parts, room, projectName, photos, selectedId } }
        void saveLibraryProject(record).then(() => {
          setActiveProjectId(id)
          setRecentProjects(current => [record, ...current.filter(item => item.id !== id)].sort((x,y) => y.updatedAt.localeCompare(x.updatedAt)))
          setMessage('Saved locally')
        }).catch(() => setMessage('Local project save failed'))
    }
    setMessage('Saving…')
    if (autosaveTimer.current !== null) window.clearTimeout(autosaveTimer.current)
    autosaveTimer.current = window.setTimeout(persist, 450)
    window.addEventListener('pagehide', persist)
    return () => {
      if (autosaveTimer.current !== null) window.clearTimeout(autosaveTimer.current)
      window.removeEventListener('pagehide', persist)
    }
  }, [parts, room, projectName, selectedId, photos, screen, activeProjectId])
  const createNewProject = () => {
    const id = 'project-' + (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Date.now().toString(36))
    setActiveProjectId(id)
    setProjectName('Untitled project')
    setParts([])
    setRoom({ shape: 'rectangle', width: 4000, depth: 3500, height: 2700 })
    setPhotos([])
    setSelectedId(null)
    setSelectedIds([])
    selectionAnchor.current = null
    setNextId(1)
    setHistory({ past: [], future: [] })
    setLeftTab('objects')
    setMessage('New project')
    setScreen('editor')
  }
  const openRecentProject = async (id: string) => {
    try {
      const record = await loadLibraryProject<ProjectSnapshot>(id)
      if (!record) { window.alert('This project is no longer available in this browser.'); return }
      const data = record.data
      setActiveProjectId(record.id)
      setProjectName(data.projectName || record.name)
      setParts(data.parts ?? [])
      setRoom(data.room)
      setPhotos(data.photos ?? [])
      setSelectedId(data.selectedId ?? data.parts[0]?.id ?? null)
      setSelectedIds(data.selectedId == null && !data.parts[0] ? [] : [data.selectedId ?? data.parts[0].id])
      selectionAnchor.current = data.selectedId ?? data.parts[0]?.id ?? null
      setNextId(Math.max(1, ...((data.parts ?? []).map(part => part.id + 1))))
      setHistory({ past: [], future: [] })
      setLeftTab('objects')
      setMessage('Project opened')
      setScreen('editor')
    } catch { window.alert('Could not open this project from the local library.') }
  }
  const removeRecentProject = async (id: string) => {
    if (!window.confirm('Delete this project from the recent projects list?')) return
    try {
      await deleteLibraryProject(id)
      setRecentProjects(current => current.filter(project => project.id !== id))
      if (activeProjectId === id) setActiveProjectId(null)
    } catch { window.alert('Could not delete this project.') }
  }
  const returnHome = () => {
    if (screen === 'editor') {
      const id = activeProjectId ?? 'project-' + Date.now().toString(36)
      const record: LibraryProject<ProjectSnapshot> = { id, name: projectName.trim() || 'Untitled project', updatedAt: new Date().toISOString(), data: { parts, room, projectName, photos, selectedId } }
      void saveLibraryProject(record).then(() => setRecentProjects(current => [record, ...current.filter(item => item.id !== id)].sort((x,y) => y.updatedAt.localeCompare(x.updatedAt))))
      setActiveProjectId(id)
    }
    setScreen('home')
  }
  const selected = parts.find(p => p.id===selectedId) ?? null
  const selectFromScene = (id: number | null, modifiers?: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    if (id === null) { setSelectedId(null); setSelectedIds([]); selectionAnchor.current = null; return }
    selectFromList(id, modifiers ?? { shiftKey: false, ctrlKey: false, metaKey: false })
  }
  const selectFromList = (id: number, event: Pick<MouseEvent, 'shiftKey' | 'ctrlKey' | 'metaKey'>) => {
    const folders = [...new Set(parts.map(part => part.folder).filter((folder): folder is string => Boolean(folder)))]
    const visibleParts = folders.flatMap(folder => collapsedFolders.includes(folder) ? [] : parts.filter(part => part.folder === folder)).concat(parts.filter(part => !part.folder))
    const currentIndex = visibleParts.findIndex(part => part.id === id)
    if (event.shiftKey && selectionAnchor.current !== null) {
      const anchorIndex = visibleParts.findIndex(part => part.id === selectionAnchor.current)
      if (anchorIndex >= 0 && currentIndex >= 0) {
        const low = Math.min(anchorIndex, currentIndex), high = Math.max(anchorIndex, currentIndex)
        const range = visibleParts.slice(low, high + 1).map(part => part.id)
        setSelectedIds(range)
        setSelectedId(id)
        return
      }
    }
    if (event.ctrlKey || event.metaKey) {
      const next = selectedIds.includes(id) ? selectedIds.filter(value => value !== id) : [...selectedIds, id]
      setSelectedIds(next)
      setSelectedId(next.includes(id) ? id : (next[next.length - 1] ?? null))
      selectionAnchor.current = id
      return
    }
    setSelectedIds([id])
    setSelectedId(id)
    selectionAnchor.current = id
  }
  const factor = unit==='mm' ? 1 : 10
  const display = (v:number) => Number((v/factor).toFixed(1))
  const toMM = (v:number) => v*factor
  const commit = (next:Part[]) => { setHistory(h => ({past:[...h.past.slice(-60),parts],future:[]})); setParts(next); setMessage('Unsaved changes') }
  const undo = () => { if (!history.past.length) return; setParts(history.past[history.past.length-1]); setHistory({past:history.past.slice(0,-1),future:[...history.future,parts]}); setMessage('Unsaved changes') }
  const sendAiMessage = async () => {
    const prompt = aiDraft.trim()
    if (!prompt || aiLoading) return
    const historyForRequest = aiMessages.slice(-8).map(item => ({ role:item.role, content:item.content }))
    setAiMessages(current => [...current, { role:'user', content:prompt }])
    setAiDraft('')
    setAiLoading(true)
    try {
      const apiKey = (() => { try { return localStorage.getItem('roomcraft.openrouter.apiKey')?.trim() || '' } catch { return '' } })()
      const response = await fetch('/api/assistant/command', {
        method:'POST', headers:{'Content-Type':'application/json',...(apiKey?{'x-openrouter-key':apiKey}:{})},
        body:JSON.stringify({ message:prompt, history:historyForRequest, selectedId, room, objects:parts.map(({id,name,type,size,position,rotation,color})=>({id,name,type,size,position,rotation,color})) })
      })
      const payload = await response.json().catch(()=>({}))
      if (!response.ok) throw new Error(payload.error || 'AI assistant request failed.')
      const operations = Array.isArray(payload.operations) ? payload.operations : []
      let next = [...parts]
      let nextIdValue = nextId
      let createdFirst:number|null = null
      for (const operation of operations) {
        if (operation.action === 'create' && operation.object) {
          const object = operation.object
          const part:Part = { id:nextIdValue++, name:String(object.name||'AI object'), type:object.type, size:object.size as [number,number,number], position:object.position as [number,number,number], rotation:object.rotation as [number,number,number], color:String(object.color||'#b99a78') }
          if (createdFirst===null) createdFirst=part.id
          next.push(part)
        } else if (operation.action === 'update') {
          next = next.map(part => part.id===operation.id ? {...part, ...(operation.position?{position:operation.position}:{}), ...(operation.rotation?{rotation:operation.rotation}:{}), ...(operation.size?{size:operation.size}:{}), ...(operation.color?{color:operation.color}:{})} : part)
        } else if (operation.action === 'delete') {
          next = next.filter(part => part.id!==operation.id)
        }
      }
      if (operations.length) {
        commit(next)
        setNextId(nextIdValue)
        if (createdFirst!==null) { setSelectedId(createdFirst); setSelectedIds([createdFirst]) }
        else if (selectedId!==null && !next.some(part=>part.id===selectedId)) { setSelectedId(null); setSelectedIds([]) }
        else setSelectedIds(current=>current.filter(id=>next.some(part=>part.id===id)))
        setMessage('AI changes applied')
      }
      setAiMessages(current=>[...current,{role:'assistant',content:String(payload.reply|| (operations.length?'Done. Changes applied to the scene.':'I could not make that change.'))}])
    } catch (error) {
      setAiMessages(current=>[...current,{role:'assistant',content:error instanceof Error?error.message:'Something went wrong. Please try again.'}])
    } finally { setAiLoading(false) }
  }
  const redo = () => { if (!history.future.length) return; setParts(history.future[history.future.length-1]); setHistory({past:[...history.past,parts],future:history.future.slice(0,-1)}); setMessage('Unsaved changes') }
  const addGenerated = (spec: Spec) => {
    const groupId = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Date.now().toString(36)
    const x = parts.length ? Math.max(...parts.map(p => p.position[0] + p.size[0]/2)) + spec.width/2 + 150 : 0
    const generated: Part[] = buildObject(spec, nextId, groupId, x, 0).map(p => ({ ...p, folder: spec.name + ' ' + groupId.slice(0, 6) }))
    if (!generated.length) return
    commit([...parts, ...generated])
    setNextId(nextId + generated.length)
    setSelectedId(generated[0].id); setSelectedIds(generated.map(p => p.id)); selectionAnchor.current = generated[0].id
    setCollapsedFolders(current => current.filter(f => f !== generated[0].folder))
    setMode('translate'); setObjectPanelOpen(false); setLeftTab('objects')
  }
  const addPart = (type: Exclude<ShapeType,'model'>) => {
    const names = {box:'Block',sphere:'Sphere',cylinder:'Cylinder'}
    const size: [number,number,number] = type==='cylinder' ? [120,300,120] : [300,300,300]
    const part:Part = {id:nextId,name:names[type],type,size,position:[0,size[1]/2,0],rotation:[0,0,0],color:'#bd9568'}
    commit([...parts,part]); setSelectedId(nextId); setSelectedIds([nextId]); selectionAnchor.current=nextId; setNextId(v=>v+1)
  }
  const addFurniturePreset = (kind: 'table'|'desk'|'bed') => {
    const base = nextId
    const make = (offset:number,name:string,size:[number,number,number],position:[number,number,number],color:string):Part => ({
      id:base+offset,name,type:'box',size,position,rotation:[0,0,0],color
    })
    let preset:Part[]
    if (kind === 'table') preset = [
      make(0,'Table top',[1200,35,700],[0,740,0],'#c69a70'),
      make(1,'Table leg',[50,740,50],[-550,370,-300],'#98704e'),
      make(2,'Table leg',[50,740,50],[550,370,-300],'#98704e'),
      make(3,'Table leg',[50,740,50],[-550,370,300],'#98704e'),
      make(4,'Table leg',[50,740,50],[550,370,300],'#98704e'),
    ]
    else if (kind === 'desk') preset = [
      make(0,'Desk top',[1400,35,650],[0,735,0],'#c69a70'),
      make(1,'Desk leg',[55,735,55],[-650,367,280],'#98704e'),
      make(2,'Desk leg',[55,735,55],[650,367,280],'#98704e'),
      make(3,'Desk side',[55,735,55],[-650,367,-280],'#98704e'),
      make(4,'Desk side',[55,735,55],[650,367,-280],'#98704e'),
    ]
    else preset = [
      make(0,'Bed base',[1500,180,2100],[0,110,0],'#a98c70'),
      make(1,'Mattress',[1400,180,2000],[0,290,0],'#e1ded7'),
      make(2,'Headboard',[1500,900,60],[0,540,-1020],'#a98c70'),
    ]
    commit([...parts,...preset]); setSelectedId(base); setSelectedIds(preset.map(part=>part.id)); selectionAnchor.current=base; setNextId(base+preset.length)
  }
  const updateDimension = (axis:number,value:number) => { if (!selected || !Number.isFinite(value) || value<=0) return; commit(parts.map(p=>p.id===selected.id?{...p,size:p.size.map((v,i)=>i===axis?toMM(value):v) as Part['size']}:p)) }
  const updatePosition = (axis:number,value:number) => { if (!selected || !Number.isFinite(value)) return; commit(parts.map(p=>p.id===selected.id?{...p,position:p.position.map((v,i)=>i===axis?toMM(value):v) as Part['position']}:p)) }
  const updateRotation = (axis:number,value:number) => { if (!selected || !Number.isFinite(value)) return; commit(parts.map(p=>p.id===selected.id?{...p,rotation:p.rotation.map((v,i)=>i===axis?value*Math.PI/180:v) as Part['rotation']}:p)) }
  const removeSelected = () => { const ids = selectedIds.length ? selectedIds : selected ? [selected.id] : []; if (!ids.length) return; commit(parts.filter(p=>!ids.includes(p.id))); setSelectedId(null); setSelectedIds([]); selectionAnchor.current = null }
  const duplicateSelected = () => { const source = parts.filter(part => selectedIds.includes(part.id)); if (!source.length && selected) source.push(selected); if (!source.length) return; const copies = source.map((part,index): Part => ({ ...part, id: nextId + index, name: part.name + ' copy', position: [part.position[0] + 100, part.position[1], part.position[2] + 100], rotation: [...part.rotation], size: [...part.size] })); commit([...parts,...copies]); setSelectedId(copies[0].id); setSelectedIds(copies.map(part=>part.id)); setNextId(value=>value+copies.length) }
  const createFolder = () => {
    const ids = selectedIds.length ? selectedIds : selected ? [selected.id] : []
    if (!ids.length) { window.alert('Select one or more objects first.'); return }
    const name = window.prompt('Folder name', selected?.folder || 'New folder')?.trim()
    if (!name) return
    commit(parts.map(part => ids.includes(part.id) ? { ...part, folder: name } : part))
    setCollapsedFolders(current => current.filter(folder => folder !== name))
  }
  const reorderPart = (targetId: number, targetFolder?: string, insertAfter = false) => {
    const sourceIds = draggedPartIds.current
    draggedPartIds.current = []
    if (!sourceIds.length || sourceIds.includes(targetId)) return
    const sources = parts.filter(part => sourceIds.includes(part.id))
    const target = parts.find(part => part.id === targetId)
    if (!sources.length || !target) return
    const next = parts.filter(part => !sourceIds.includes(part.id))
    const index = next.findIndex(part => part.id === targetId)
    const folder = targetFolder === undefined ? target.folder : (targetFolder || undefined)
    next.splice(index < 0 ? next.length : index + (insertAfter ? 1 : 0), 0, ...sources.map(part => ({ ...part, folder })))
    commit(next)
    setSelectedId(sources[0].id)
    setSelectedIds(sources.map(part=>part.id))
  }
  const dropIntoFolder = (folder: string) => {
    const ids = draggedPartIds.current
    draggedPartIds.current = []
    if (!ids.length) return
    commit(parts.map(part => ids.includes(part.id) ? { ...part, folder } : part))
    setSelectedId(ids[0])
    setSelectedIds(ids)
  }
  const dropToRoot = () => {
    const ids = draggedPartIds.current
    draggedPartIds.current = []
    if (!ids.length) return
    commit(parts.map(part => ids.includes(part.id) ? { ...part, folder: undefined } : part))
    setSelectedId(ids[0])
    setSelectedIds(ids)
  }
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT','TEXTAREA','SELECT'].includes(target.tagName))) return
      if ((event.key === 'Delete' || event.key === 'Backspace') && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const ids = selectedIds.length ? selectedIds : selected ? [selected.id] : []
        if (ids.length) { commit(parts.filter(part=>!ids.includes(part.id))); setSelectedId(null); setSelectedIds([]); selectionAnchor.current=null; event.preventDefault() }
        return
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return
      if (event.key.toLowerCase() === 'c' && (selectedIds.length || selected)) {
        const sources = parts.filter(part => selectedIds.includes(part.id))
        const copySources = sources.length ? sources : selected ? [selected] : []
        clipboardRef.current = copySources.map(part => ({ ...part, position: [...part.position], rotation: [...part.rotation], size: [...part.size] }))
        event.preventDefault()
      } else if (event.key.toLowerCase() === 'v' && clipboardRef.current?.length) {
        const sources = clipboardRef.current
        const copies = sources.map((source,index): Part => ({ ...source, id: nextId + index, name: source.name + ' copy', position: [source.position[0] + 150, source.position[1], source.position[2] + 150], rotation: [...source.rotation], size: [...source.size] }))
        commit([...parts, ...copies]); setSelectedId(copies[0].id); setSelectedIds(copies.map(part=>part.id)); setNextId(value => value + copies.length)
        event.preventDefault()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selected, selectedIds, parts, nextId])
  const transformPart = (id:number,p:[number,number,number],r:[number,number,number],s:[number,number,number]) => { setParts(current=>current.map(v=>v.id===id?{...v,position:p,rotation:r,size:s}:v)); setMessage('Unsaved changes') }
  const transformMany = (updates: { id: number; position: [number,number,number]; rotation: [number,number,number]; size: [number,number,number] }[]) => { const byId = new Map(updates.map(update=>[update.id,update])); setParts(current=>current.map(part=>{const update=byId.get(part.id);return update?{...part,position:update.position,rotation:update.rotation,size:update.size}:part})); setMessage('Unsaved changes') }
  const startTransform = () => { dragStart.current=parts }
  const endTransform = () => { if (dragStart.current) setHistory(h=>({past:[...h.past.slice(-60),dragStart.current!],future:[]})); dragStart.current=null }
  const focusSelected = () => {
    if (!selected || !controlsRef.current) return
    const target = controlsRef.current.target
    target.set(mm(selected.position[0]),mm(selected.position[1]),mm(selected.position[2]))
    const camera = controlsRef.current.object as THREE.PerspectiveCamera
    const direction = camera.position.clone().sub(target).normalize()
    camera.position.copy(target.clone().add(direction.multiplyScalar(2.4)))
    controlsRef.current.update()
  }
  const setCameraView = (view:'perspective'|'top'|'front'|'side') => {
    if (!controlsRef.current) return
    const controls = controlsRef.current
    const target = new THREE.Vector3(0,mm(room.height)/2,0)
    const distance = Math.max(mm(room.width),mm(room.depth),mm(room.height))*1.65
    const camera = controls.object as THREE.PerspectiveCamera
    const offsets = { perspective:new THREE.Vector3(1.25,0.9,1.45), top:new THREE.Vector3(0,1,0.001), front:new THREE.Vector3(0,0.15,1), side:new THREE.Vector3(1,0.15,0) }
    camera.position.copy(target.clone().add(offsets[view].normalize().multiplyScalar(distance)))
    camera.up.set(0, view === 'top' ? 0 : 1, view === 'top' ? -1 : 0)
    controls.target.copy(target)
    controls.update()
  }
  const importModel = async (e:ChangeEvent<HTMLInputElement>) => {
    const file=e.target.files?.[0]; if (!file) return
    const ext=file.name.split('.').pop()?.toLowerCase()
    if (!['glb','gltf','obj','stl'].includes(ext||'')) { window.alert('Supported formats: GLB, GLTF, OBJ and STL.'); e.target.value=''; return }
    try {
      const dataUrl=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>typeof reader.result==='string'?resolve(reader.result):reject(new Error('Read failed'));reader.onerror=()=>reject(new Error('Read failed'));reader.readAsDataURL(file)})
      const part:Part={id:nextId,name:file.name.replace(/\.[^.]+$/,''),type:'model',size:[1000,1000,1000],position:[0,500,0],rotation:[0,0,0],color:'#b8a184',modelUrl:dataUrl,fileName:file.name}
      commit([...parts,part]);setSelectedId(nextId);setSelectedIds([nextId]);selectionAnchor.current=nextId;setNextId(v=>v+1)
    } catch { window.alert('The selected model could not be read.') }
    e.target.value=''
  }
  const importReferencePhotos = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    if (!files.length) return
    const remaining = Math.max(0, 10 - photos.length)
    if (remaining === 0) {
      window.alert('You can add up to 10 reference photos to one project.')
      e.target.value = ''
      return
    }
    const selectedFiles = files.slice(0, remaining)
    if (files.length > remaining) window.alert(`Only the first ${remaining} photos will be added (10 photos maximum).`)
    try {
      const additions: ReferencePhoto[] = []
      let totalBytes = photos.reduce((sum, photo) => sum + Math.ceil(photo.dataUrl.length * 0.75), 0)
      for (const file of selectedFiles) {
        if (!file.type.startsWith('image/')) continue
        const bitmap = await createImageBitmap(file)
        const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height))
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(bitmap.width * scale))
        canvas.height = Math.max(1, Math.round(bitmap.height * scale))
        const context = canvas.getContext('2d')
        if (!context) { bitmap.close(); throw new Error('Image processing is unavailable in this browser.') }
        context.fillStyle = '#ffffff'
        context.fillRect(0, 0, canvas.width, canvas.height)
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        bitmap.close()
        const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(result => result ? resolve(result) : reject(new Error('Could not compress image.')), 'image/jpeg', 0.78))
        totalBytes += blob.size
        if (totalBytes > 3.5 * 1024 * 1024) throw new Error('Reference photos exceed the 3.5 MB project limit. Remove a photo or choose smaller images.')
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read compressed image.'))
          reader.onerror = () => reject(new Error('Could not read compressed image.'))
          reader.readAsDataURL(blob)
        })
        additions.push({ id: `photo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name: file.name, dataUrl, addedAt: new Date().toISOString() })
      }
      if (!additions.length) throw new Error('No supported image files were selected.')
      setPhotos(current => [...current, ...additions])
      setMessage('Reference photos added')
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Could not add reference photos.')
    } finally {
      e.target.value = ''
    }
  }
  const applyReconstructionDraft = (result: { room: { shape: 'rectangle'; width: number; depth: number; height: number }; parts: Part[]; photos: ReferencePhoto[]; mode: ReconstructionMode }) => {
    const nextParts = result.parts as Part[]
    setHistory(h => ({ past: [...h.past.slice(-60), parts], future: [] }))
    setParts(nextParts)
    setRoom(result.room)
    setPhotos(current => [...current, ...result.photos].slice(0, 10))
    setSelectedId(nextParts[0]?.id ?? null)
    setSelectedIds(nextParts[0] ? [nextParts[0].id] : [])
    selectionAnchor.current = nextParts[0]?.id ?? null
    setNextId(Math.max(1, ...nextParts.map(part => part.id + 1)))
    setLeftTab('objects')
    setMode('select')
    setReconstructionOpen(false)
    setMessage(result.mode === 'room' ? 'Editable room draft created' : 'Editable room and furniture draft created')
  }

  const removeReferencePhoto = (id: string) => {
    setPhotos(current => current.filter(photo => photo.id !== id))
    setMessage('Unsaved changes')
  }

  const saveProject = () => {
    const payload = JSON.stringify(createProjectFile({ projectName, parts, room, photos }), null, 2)
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = (projectName || 'roomcraft-project').replace(/[^\w-]+/g, '-') + '.roomcraft'
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setMessage('Saved to file')
  }
  const openProject = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const imported = parseProjectFile(await file.text())
      // Apply the fully validated and migrated project only after parsing succeeds.
      setParts(imported.parts)
      setRoom(imported.room)
      setPhotos(imported.photos ?? [])
      setProjectName(imported.projectName)
      setSelectedId(imported.parts[0]?.id ?? null)
    setSelectedIds(imported.parts[0] ? [imported.parts[0].id] : [])
    selectionAnchor.current = imported.parts[0]?.id ?? null
      setNextId(Math.max(0, ...imported.parts.map(p => p.id)) + 1)
      setHistory({ past: [], future: [] })
      setActiveProjectId('project-' + (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Date.now().toString(36)))
      setMessage(imported.migrated ? 'Older project upgraded — save a new copy' : 'Project opened')
      setScreen('editor')
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Unknown file format'
      window.alert('Could not open this ROOMCRAFT project.\n\n' + reason + '\n\nYour current scene has not been changed.')
    } finally {
      e.target.value = ''
    }
  }

  useEffect(() => {
    const handleKeys = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const isEditable = !!target && (
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
        target.isContentEditable ||
        !!target.closest('[contenteditable="true"]')
      )
      if (screen !== 'editor' || isEditable) return

      const modifier = event.ctrlKey || event.metaKey
      const key = event.key.toLowerCase()
      if (modifier && (key === 'z' || key === 'y')) {
        // Capture the editor shortcut before the browser or another widget can handle it.
        event.preventDefault()
        event.stopPropagation()
        if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
        if (event.repeat) return
        if (key === 'y' || event.shiftKey) redo()
        else undo()
        return
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && selected) {
        event.preventDefault()
        removeSelected()
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd' && selected) {
        event.preventDefault()
        duplicateSelected()
      } else if (!event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'g') {
        event.preventDefault(); setMode('translate')
      } else if (!event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'r') {
        event.preventDefault(); setMode('rotate')
      } else if (!event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 's') {
        event.preventDefault(); setMode('scale')
      } else if (event.key === 'Escape') {
        setMode('select')
      } else if (event.key.toLowerCase() === 'f' && selected) {
        event.preventDefault(); focusSelected()
      } else if (event.code === 'Numpad1') {
        event.preventDefault(); setCameraView('front')
      } else if (event.code === 'Numpad3') {
        event.preventDefault(); setCameraView('side')
      } else if (event.code === 'Numpad7') {
        event.preventDefault(); setCameraView('top')
      }
    }
    const handleShift = (event: KeyboardEvent) => {
      const current = controlsRef.current
      if (!current) return
      current.mouseButtons.MIDDLE = event.type === 'keydown' && event.shiftKey ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE
    }
    window.addEventListener('keydown', handleKeys, true)
    window.addEventListener('keydown', handleShift)
    window.addEventListener('keyup', handleShift)
    return () => {
      window.removeEventListener('keydown', handleKeys, true)
      window.removeEventListener('keydown', handleShift)
      window.removeEventListener('keyup', handleShift)
    }
  }, [history, parts, selectedId, unit, mode, transformSpace, screen])


  if (screen === 'home') {
    const filteredProjects = recentProjects.filter(project => project.name.toLowerCase().includes(projectSearch.toLowerCase())).sort((a,b) => sortOrder === 'recent' ? b.updatedAt.localeCompare(a.updatedAt) : a.updatedAt.localeCompare(b.updatedAt))
    return <main className="home-shell">
      <aside className="home-sidebar">
        <a className="home-brand" href="#" onClick={event => event.preventDefault()}><span className="home-brand-mark"><Shapes size={17}/></span><span>ROOMCRAFT</span></a>
        <div className="home-nav-label">WORKSPACE</div>
        <button className="home-nav-item active"><FolderOpen size={16}/><span>Projects</span><small>{recentProjects.length}</small></button>
        <div className="home-sidebar-bottom">
          <div className="home-device-mark"><i/>Local workspace</div>
          <span>Your projects are saved on this device.</span>
          <small>ROOMCRAFT · 0.4.0</small>
        </div>
      </aside>
      <section className="home-main">
        <header className="home-header"><div className="home-breadcrumb">WORKSPACE <span>/</span> PROJECTS</div><div className="home-header-note"><span className="home-status-dot"/> Saved locally</div></header>
        <div className="home-content">
          <div className="home-page-heading">
            <div><span className="home-kicker">YOUR WORKSPACE</span><h1>Projects</h1><p>Pick up where you left off or start with an empty room.</p></div>
            <button className="home-new-button" onClick={createNewProject}><Plus size={16}/> New project</button>
          </div>
          <div className="home-start-grid">
            <button className="home-start-card" onClick={createNewProject}>
              <span className="home-start-visual"><span className="start-room-outline"><i/><b/></span><span className="start-plus"><Plus size={17}/></span></span>
              <span className="home-start-copy"><b>Start a new room</b><small>Create a blank project and set your dimensions.</small></span><span className="home-start-arrow"><ArrowGlyph/></span>
            </button>
            <button className="home-import-card" onClick={()=>projectInput.current?.click()}><span className="home-import-icon"><FolderOpen size={18}/></span><span><b>Open existing project</b><small>Import a .roomcraft file from your computer.</small></span><ArrowGlyph/></button>
          </div>
          <div className="home-project-heading">
            <div><h2>Recent projects <span>{recentProjects.length}</span></h2><p>Your locally saved designs</p></div>
            <div className="home-project-tools"><label className="home-search"><SearchGlyph/><input value={projectSearch} onChange={event=>setProjectSearch(event.target.value)} placeholder="Find a project"/></label><button className="home-sort-button" onClick={()=>setSortOrder(current => current === 'recent' ? 'oldest' : 'recent')}><SortGlyph/> {sortOrder === 'recent' ? 'Newest first' : 'Oldest first'}</button></div>
          </div>
          {filteredProjects.length ? <div className="home-project-grid">{filteredProjects.map(project=><article className="home-project-card" key={project.id}>
            <button className="home-project-open" onClick={()=>void openRecentProject(project.id)}>
              <div className="home-project-preview">{project.data.photos?.[0]?.dataUrl ? <img className="home-project-photo" src={project.data.photos[0].dataUrl} alt="Project reference"/> : <div className="project-plan"><span/><i/><b/></div>}</div>
              <div className="home-project-info"><div><h3>{project.name || 'Untitled project'}</h3><p>Edited {new Date(project.updatedAt).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})}</p></div><div className="home-project-details"><span>{project.data.room?.width ?? 0} × {project.data.room?.depth ?? 0} mm</span><span>{project.data.parts?.length ?? 0} objects</span></div><span className="project-card-arrow"><ArrowGlyph/></span></div>
            </button><button className="home-project-menu" title="Delete project" onClick={()=>void removeRecentProject(project.id)}><Trash2 size={14}/></button>
          </article>)}</div> : <div className="home-empty"><div className="home-empty-icon"><FolderOpen size={21}/></div><b>{projectSearch ? 'No projects found' : 'No projects yet'}</b><p>{projectSearch ? 'Try a different project name.' : 'Your designs will appear here after you create and save your first room.'}</p>{!projectSearch&&<button onClick={createNewProject}><Plus size={15}/> Create a project</button>}</div>}
          <footer className="home-footer"><span>ROOMCRAFT</span><span>LOCAL PROJECT LIBRARY</span></footer>
        </div>
      </section>
      <input ref={projectInput} type="file" accept=".roomcraft,.json,application/json" hidden onChange={openProject}/>
    </main>
  }
  return <main className="app-shell studio-shell">
    <header className="topbar">
      <a className="brand" href="#" onClick={event=>{event.preventDefault();returnHome()}} title="Back to Home"><span className="brand-mark"><Shapes size={18}/></span><span>ROOMCRAFT</span></a>
      <div className="project-name"><span className="status-dot"/><input className="project-title-input" value={projectName} onChange={e=>{setProjectName(e.target.value);setMessage('Unsaved changes')}} aria-label="Project name"/><span className="saved-label">{message}</span></div>
      <div className="top-actions">
        <button className="icon-button" title="Undo" onClick={undo} disabled={!history.past.length}><Undo2 size={17}/></button>
        <button className="icon-button" title="Redo" onClick={redo} disabled={!history.future.length}><Redo2 size={17}/></button><span className="top-divider"/>
        <button className="subtle-button" onClick={()=>setObjectPanelOpen(true)}><Plus size={15}/> Generate object</button>
        <button className="subtle-button ai-open-button" onClick={()=>setAiOpen(v=>!v)}><Sparkles size={15}/> AI Assistant</button>
        <button className="subtle-button" onClick={()=>setReconstructionOpen(true)}><Images size={15}/> Reconstruct</button>
        <button className="subtle-button" onClick={returnHome}><HouseGlyph/> Home</button>
        <input ref={projectInput} type="file" accept=".roomcraft,.json,application/json" hidden onChange={openProject}/>
        <button className="subtle-button" onClick={()=>projectInput.current?.click()}><FolderOpen size={16}/> Open</button>
        <button className="primary-button" onClick={saveProject}><Save size={16}/> Save project</button>
      </div>
    </header>
    <div className="workspace">
      <aside className="left-panel studio-left">
        <div className="sidebar-tabs"><button className={leftTab==='objects'?'selected':''} onClick={()=>setLeftTab('objects')}><Layers3 size={14}/> Build</button><button className={leftTab==='room'?'selected':''} onClick={()=>setLeftTab('room')}><DoorOpen size={14}/> Room</button><button className={leftTab==='photos'?'selected':''} onClick={()=>setLeftTab('photos')}><Images size={14}/> Photos</button></div>
        {leftTab==='objects' ? <>
          <div className="studio-section"><div className="section-heading"><span>ADD OBJECT</span><span className="section-hint">Primitives</span></div>
            <div className="primitive-grid">
              <button className="primitive-button" onClick={()=>addPart('box')}><Box size={19}/><span>Block</span></button>
              <button className="primitive-button" onClick={()=>addPart('sphere')}><CircleHelp size={19}/><span>Sphere</span></button>
              <button className="primitive-button" onClick={()=>addPart('cylinder')}><Cylinder size={19}/><span>Cylinder</span></button>
            </div>
            <input ref={fileInput} type="file" accept=".glb,.gltf,.obj,.stl" hidden onChange={importModel}/>
            <button className="import-model-button" onClick={()=>fileInput.current?.click()}><Upload size={16}/><span><b>Import 3D model</b><small>GLB · GLTF · OBJ · STL</small></span><Plus size={16}/></button>
            <div className="section-heading preset-heading"><span>FURNITURE STARTERS</span><span className="section-hint">Editable parts</span></div>
            <div className="furniture-presets">
              <button onClick={()=>addFurniturePreset('table')}><Table2 size={16}/><span>Table</span></button>
              <button onClick={()=>addFurniturePreset('desk')}><Layers3 size={16}/><span>Desk</span></button>
              <button onClick={()=>addFurniturePreset('bed')}><BedDouble size={16}/><span>Bed</span></button>
            </div>
          </div>
          <div className="panel-separator"/>
          <div className="panel-heading layer-heading"><span>SCENE OBJECTS</span><span className="count-pill">{parts.length}</span></div>
          <div className="folder-actions"><button className="folder-create-button" onClick={createFolder} disabled={!selected}><FolderOpen size={14}/> Group selected</button></div>
          <div className="object-list" onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); dropToRoot() }}>
            {[...new Set(parts.map(part => part.folder).filter((folder): folder is string => Boolean(folder)))].map(folder => {
              const members = parts.filter(part => part.folder === folder)
              const collapsed = collapsedFolders.includes(folder)
              return <div className="object-folder" key={folder}>
                <button className="object-folder-heading" onClick={() => setCollapsedFolders(current => collapsed ? current.filter(value => value !== folder) : [...current, folder])} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); event.stopPropagation(); dropIntoFolder(folder) }}><FolderOpen size={14}/><b>{folder}</b><span>{members.length}</span><span>{collapsed ? '▸' : '▾'}</span></button>
                {!collapsed && members.map(p => <div key={p.id} draggable onDragStart={event => { draggedPartIds.current = selectedIds.includes(p.id) ? [...selectedIds] : [p.id]; event.dataTransfer.effectAllowed = 'move' }} onDragEnd={() => { draggedPartIds.current = [] }} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); event.stopPropagation(); const bounds = event.currentTarget.getBoundingClientRect(); reorderPart(p.id, folder, event.clientY > bounds.top + bounds.height / 2) }} className={'object-row-wrap '+(selectedIds.includes(p.id)?'active':'')}><button className="object-row" onClick={event=>{selectFromList(p.id,event);setMode('select')}}><span className="object-drag-grip">⠿</span><span className="object-icon">{p.type==='box'?<Box size={15}/>:p.type==='sphere'?<CircleHelp size={15}/>:p.type==='cylinder'?<Cylinder size={15}/>:<Shapes size={15}/>}</span><span className="object-name">{p.name}</span><span className="object-type">{p.type==='model'?'3D':p.type}</span></button></div>)}
              </div>
            })}
            {parts.filter(part => !part.folder).map(p => <div key={p.id} draggable onDragStart={event => { draggedPartIds.current = selectedIds.includes(p.id) ? [...selectedIds] : [p.id]; event.dataTransfer.effectAllowed = 'move' }} onDragEnd={() => { draggedPartIds.current = [] }} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); event.stopPropagation(); const bounds = event.currentTarget.getBoundingClientRect(); reorderPart(p.id, '', event.clientY > bounds.top + bounds.height / 2) }} className={'object-row-wrap '+(selectedIds.includes(p.id)?'active':'')}><button className="object-row" onClick={event=>{selectFromList(p.id,event);setMode('select')}}><span className="object-drag-grip">⠿</span><span className="object-icon">{p.type==='box'?<Box size={15}/>:p.type==='sphere'?<CircleHelp size={15}/>:p.type==='cylinder'?<Cylinder size={15}/>:<Shapes size={15}/>}</span><span className="object-name">{p.name}</span><span className="object-type">{p.type==='model'?'3D':p.type}</span></button></div>)}
            {!parts.length&&<p className="empty-note">Your scene is empty. Add an object to begin.</p>}
            {parts.length>0&&<div className="object-drop-root" onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); event.stopPropagation(); dropToRoot() }}>Drop here to move out of a folder</div>}
          </div>
          <div className="left-footer"><Layers3 size={15}/> Scene hierarchy <span className="footer-spacer"/><span>{parts.length} items</span></div>
        </> : leftTab==='photos' ? <>
          <div className="studio-section photos-section">
            <div className="section-heading"><span>ROOM REFERENCES</span><span className="section-hint">{photos.length}/10 photos</span></div>
            <p className="photos-intro">Keep inspiration and real-room photos beside your 3D workspace. Photos are saved inside the .roomcraft project.</p>
            <input type="file" accept="image/*" multiple hidden id="reference-photo-input" onChange={importReferencePhotos}/>
            <label className="photo-upload-button" htmlFor="reference-photo-input"><ImagePlus size={17}/><span><b>Add photos</b><small>JPG · PNG · WEBP · up to 10</small></span></label>
            <div className="photo-gallery">
              {photos.map(photo=><article className="reference-photo" key={photo.id}>
                <img src={photo.dataUrl} alt={photo.name}/>
                <div className="reference-photo-caption"><span title={photo.name}>{photo.name}</span><button className="tiny-icon danger" title="Remove photo" onClick={()=>removeReferencePhoto(photo.id)}><X size={14}/></button></div>
              </article>)}
              {!photos.length && <div className="photos-empty"><Images size={25}/><b>No reference photos yet</b><span>Add pictures of your room, furniture or interior ideas.</span></div>}
            </div>
            <p className="photos-footnote">Images are compressed to save space. They do not change the 3D scene.</p>
          </div>
          <div className="left-footer"><Images size={15}/> Reference gallery <span className="footer-spacer"/><span>{photos.length} photos</span></div>
        </> : <>
          <div className="studio-section room-section">
            <div className="section-heading"><span>ROOM PRESETS</span><span className="section-hint">Start with a layout</span></div>
            <div className="room-preset-grid">{roomPresets.map(p=><button key={p.id} className={'room-preset '+(room.shape===p.id?'active':'')} onClick={()=>{setRoom(v=>({...v,shape:p.id,width:p.width,depth:p.depth}));setMessage('Room layout changed')}}><span className={'room-thumb '+p.id}><i/></span><b>{p.title}</b><small>{p.subtitle}</small></button>)}</div>
            <div className="section-heading room-dim-heading"><span>ROOM DIMENSIONS</span><span className="section-hint">mm</span></div>
            {(['width','depth','height'] as const).map(key=><label className="room-field" key={key}><span>{key==='width'?'Width':key==='depth'?'Length':'Height'}</span><DraftNumberInput className="room-number" min={500} step={50} value={room[key]} onCommit={value=>setRoom(v=>({...v,[key]:value}))}/></label>)}
            <p className="room-tip">The room is your working envelope. Orbit around it and place furniture and objects inside.</p>
          </div>
          <div className="left-footer"><DoorOpen size={15}/> Room setup</div>
        </>}
      </aside>
      <section className="viewport studio-viewport">
        <div className="viewport-toolbar">
          <div className="mode-switch">
            <button className={mode==='select'?'mode-active':''} onClick={()=>setMode('select')}><MousePointer2 size={15}/> Select</button>
            <button className={mode==='translate'?'mode-active':''} onClick={()=>setMode('translate')}><MoveGlyph/> Move</button>
            <button className={mode==='rotate'?'mode-active':''} onClick={()=>setMode('rotate')}><Rotate3D size={15}/> Rotate</button>
            <button className={mode==='scale'?'mode-active':''} onClick={()=>setMode('scale')}><Maximize2 size={14}/> Scale</button>
            <span className="tool-divider"/><button className="space-toggle" onClick={()=>setTransformSpace(v=>v==='world'?'local':'world')} title="Toggle transform coordinate space">{transformSpace==='world'?'World':'Local'}</button>
          </div>
          <div className="viewport-tools"><div className="camera-presets"><button title="Perspective view" onClick={()=>setCameraView('perspective')}>3D</button><button title="Top view" onClick={()=>setCameraView('top')}>Top</button><button title="Front view" onClick={()=>setCameraView('front')}>Front</button><button title="Side view" onClick={()=>setCameraView('side')}>Side</button></div><label className="snap-control"><Ruler size={13}/><span>Snap</span><select value={snap} onChange={e=>setSnap(Number(e.target.value))}><option value={0}>Off</option><option value={1}>1 mm</option><option value={5}>5 mm</option><option value={10}>10 mm</option><option value={50}>50 mm</option></select></label>
            <button className="icon-button" title="Focus selected" onClick={focusSelected}><Eye size={16}/></button><button className="icon-button" title="Delete selected" onClick={removeSelected} disabled={!selected}><Trash2 size={15}/></button>
          </div>
        </div>
        <div className="canvas-wrap"><Scene parts={parts} selectedId={selectedId} mode={mode} snap={snap} transformSpace={transformSpace} room={room} selectedIds={selectedIds} onSelect={selectFromScene} onTransform={transformPart} onTransformMany={transformMany} onStart={startTransform} onEnd={endTransform} controlsRef={controlsRef}/></div>
        <div className="view-cube"><span>ROOM</span><span className="cube-center">3D</span><span>{room.width} × {room.depth}</span></div>
        <div className="viewport-hint"><MousePointer2 size={13}/> {mode==='select'?'LMB: select · MMB: orbit · Shift+MMB: pan':mode==='translate'?'G: move · drag gizmo · MMB: orbit':mode==='rotate'?'R: rotate · 5° snap · MMB: orbit':'S: scale · 1% snap · MMB: orbit'} <span>·</span> Ctrl/Shift+click: multi-select <span>·</span> Ctrl+C/V: copy/paste <span>·</span> Delete: remove</div>
        <div className="coordinate-readout">WORLD <b>X 0</b><b>Y 0</b><b>Z 0</b></div>
      </section>
      <aside className="right-panel studio-right">
        <div className="inspector-header"><div><span className="eyebrow">PROPERTIES</span><h2>{selected?selected.name:'Scene settings'}</h2></div>{selected&&<div className="inspector-actions"><button className="tiny-icon" onClick={duplicateSelected} title="Duplicate"><Copy size={15}/></button><button className="tiny-icon danger" onClick={removeSelected} title="Delete"><X size={16}/></button></div>}</div>
        {selected ? <div className="inspector-content">
          <div className="property-section"><div className="property-title"><span>IDENTITY</span></div><label className="name-field"><span>Name</span><input value={selected.name} onChange={e=>commit(parts.map(p=>p.id===selected.id?{...p,name:e.target.value}:p))}/></label><div className="meta-row"><span>Type</span><b>{selected.type==='model'?selected.fileName:selected.type}</b></div></div>
          <div className="property-section"><div className="property-title"><span>DIMENSIONS</span><span className="unit-toggle"><button className={unit==='mm'?'chosen':''} onClick={()=>setUnit('mm')}>mm</button><button className={unit==='cm'?'chosen':''} onClick={()=>setUnit('cm')}>cm</button></span></div>
            {(['Width','Height','Depth'] as const).map((label,axis)=><label className="field-row" key={label}><span>{label}</span><DraftNumberInput className="number-field" min={0.1} step={unit==='mm'?1:0.1} value={display(selected.size[axis])} suffix={unit} onCommit={value=>updateDimension(axis,value)}/></label>)}
          </div>
          <div className="property-section"><div className="property-title"><span>POSITION</span><span className="muted-unit">{unit}</span></div>
            {(['X','Y','Z'] as const).map((label,axis)=><label className="field-row" key={label}><span className="axis-label">{label}</span><DraftNumberInput className="number-field" step={snap||1} value={display(selected.position[axis])} suffix={unit} onCommit={value=>updatePosition(axis,value)}/></label>)}
          </div>
          <div className="property-section"><div className="property-title"><span>ROTATION</span><span className="muted-unit">degrees</span></div>
            {(['X','Y','Z'] as const).map((label,axis)=><label className="field-row" key={label}><span className="axis-label">{label}</span><DraftNumberInput className="number-field" step={1} value={Number((selected.rotation[axis]*180/Math.PI).toFixed(1))} suffix="°" onCommit={value=>updateRotation(axis,value)}/></label>)}
          </div>
          <div className="property-section"><div className="property-title"><span>APPEARANCE</span></div><div className="color-row"><span>Material color</span><input aria-label="Material color" type="color" value={selected.color} onChange={e=>commit(parts.map(p=>p.id===selected.id?{...p,color:e.target.value}:p))}/></div></div>
          <div className="property-section"><button className="wide-action" onClick={duplicateSelected}><Copy size={14}/> Duplicate object</button></div>
        </div> : <div className="inspector-empty"><MousePointer2 size={22}/><p>Select an object to edit its dimensions, position, rotation and appearance.</p></div>}
        <div className="inspector-bottom"><Settings2 size={15}/> Object properties</div>
      </aside>
    </div>
    {aiOpen && <aside className="ai-chat-panel">
      <header className="ai-chat-header"><div className="ai-chat-title-icon"><Sparkles size={16}/></div><div><b>ROOMCRAFT AI</b><small>Scene assistant</small></div><button className="ai-chat-close" onClick={()=>setAiOpen(false)} title="Close assistant"><X size={17}/></button></header>
      <div className="ai-chat-context"><span className="ai-context-dot"/>{parts.length} scene objects <span>·</span> {room.width} × {room.depth} mm room</div>
      <div className="ai-chat-messages" ref={aiScrollRef}>
        {aiMessages.map((item,index)=><div className={'ai-message '+item.role} key={index}><div className="ai-message-avatar">{item.role==='assistant'?<Sparkles size={13}/>:<span>Y</span>}</div><div className="ai-message-bubble">{item.content}</div></div>)}
        {aiLoading&&<div className="ai-message assistant"><div className="ai-message-avatar"><Sparkles size={13}/></div><div className="ai-message-bubble ai-typing">Working with the scene…</div></div>}
      </div>
      <div className="ai-chat-suggestions"><button onClick={()=>setAiDraft('Create a wooden chair near the center of the room')}>Create a chair</button><button onClick={()=>setAiDraft('Create a sphere with 300 mm diameter')}>Add a sphere</button></div>
      <form className="ai-chat-compose" onSubmit={event=>{event.preventDefault();void sendAiMessage()}}>
        <textarea value={aiDraft} onChange={event=>setAiDraft(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();void sendAiMessage()}}} placeholder="Describe what to create or change…" rows={2} disabled={aiLoading}/>
        <button type="submit" disabled={!aiDraft.trim()||aiLoading} title="Send message"><Send size={16}/></button>
      </form>
      <div className="ai-chat-footnote">AI-generated changes are editable and can be undone with Ctrl+Z.</div>
    </aside>}
    <footer className="statusbar"><span><span className="status-dot"/> Ready</span><span>Units: {unit==='mm'?'Millimeters':'Centimeters'}</span><span>Objects: {parts.length}</span><span className="status-spacer"/><span>ROOMCRAFT Studio 0.4.0</span></footer>
    {objectPanelOpen && <ObjectPanel onClose={()=>setObjectPanelOpen(false)} onAdd={addGenerated}/>}
    {reconstructionOpen && <ReconstructionPanel onClose={()=>setReconstructionOpen(false)} onCreate={applyReconstructionDraft}/>}
  </main>
}
function MoveGlyph(){return <Plus size={15}/>}
function ArrowGlyph(){return <span className="arrow-glyph">↗</span>}
function SearchGlyph(){return <span className="search-glyph">⌕</span>}
function SortGlyph(){return <span className="sort-glyph">☷</span>}
function HouseGlyph(){return <span className="house-glyph">⌂</span>}
