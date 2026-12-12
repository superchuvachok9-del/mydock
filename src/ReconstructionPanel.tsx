import { useRef, useState, type ChangeEvent } from 'react'
import { ArrowLeft, ArrowRight, Check, ImagePlus, LoaderCircle, Sparkles, Upload, X } from 'lucide-react'

export type ReconstructionPhoto = { id: string; name: string; dataUrl: string; addedAt: string }
export type ReconstructionMode = 'room' | 'complete' | 'editable'
export type ReconstructionRoom = { shape: 'rectangle'; width: number; depth: number; height: number }
export type ReconstructionPart = {
  id: number; name: string; type: 'box'; size: [number, number, number]
  position: [number, number, number]; rotation: [number, number, number]; color: string
}
type DetectedObject = {
  name: string; kind: string; width: number; height: number; depth: number
  x: number; y: number; z: number; rotationY: number; anchorWall?: 'front' | 'back' | 'left' | 'right' | 'none'; alongWall?: number; color: string; confidence: number
}
type DetectedOpening = { kind: 'door' | 'window'; wall: 'front' | 'back' | 'left' | 'right'; width: number; height: number; sillHeight: number; centerAlongWall: number; confidence: number }
type ReconstructionAnalysis = { summary: string; objects: DetectedObject[]; openings: DetectedOpening[]; notes: string[] }

type Props = {
  onClose: () => void
  onCreate: (result: { room: ReconstructionRoom; parts: ReconstructionPart[]; photos: ReconstructionPhoto[]; mode: ReconstructionMode }) => void
}

export default function ReconstructionPanel({ onClose, onCreate }: Props) {
  const [step, setStep] = useState(1)
  const [mode, setMode] = useState<ReconstructionMode>('editable')
  const [photos, setPhotos] = useState<ReconstructionPhoto[]>([])
  const [width, setWidth] = useState(4000)
  const [depth, setDepth] = useState(3500)
  const [height, setHeight] = useState(2700)
  const [busy, setBusy] = useState(false)
  const [analysis, setAnalysis] = useState<ReconstructionAnalysis | null>(null)
  const [error, setError] = useState('')
  const [modelName, setModelName] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  const addPhotos = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []).filter(file => file.type.startsWith('image/'))
    try {
      const additions: ReconstructionPhoto[] = []
      for (const file of files.slice(0, 10 - photos.length)) {
        const bitmap = await createImageBitmap(file)
        const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height))
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(bitmap.width * scale))
        canvas.height = Math.max(1, Math.round(bitmap.height * scale))
        const ctx = canvas.getContext('2d')
        if (!ctx) { bitmap.close(); throw new Error('Image processing is unavailable.') }
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close()
        const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Could not compress image.')), 'image/jpeg', 0.78))
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read image.'))
          reader.onerror = () => reject(new Error('Could not read image.'))
          reader.readAsDataURL(blob)
        })
        additions.push({ id: crypto.randomUUID(), name: file.name, dataUrl, addedAt: new Date().toISOString() })
      }
      const total = [...photos, ...additions].reduce((sum, photo) => sum + Math.ceil(photo.dataUrl.length * 0.75), 0)
      if (total > 3.5 * 1024 * 1024) throw new Error('Photos exceed the 3.5 MB project limit. Use fewer or smaller images.')
      setPhotos(current => [...current, ...additions])
      setAnalysis(null)
      setError('')
    } catch (uploadError) {
      window.alert(uploadError instanceof Error ? uploadError.message : 'Could not add photos.')
    } finally { event.target.value = '' }
  }

  const analyze = async () => {
    if (!photos.length) { setError('Add at least one room photo first.'); return }
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/reconstruct', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ photos: photos.map(({ name, dataUrl }) => ({ name, dataUrl })), dimensions: { width, depth, height }, mode }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || `AI request failed (HTTP ${response.status}).`)
      if (!payload.analysis || !Array.isArray(payload.analysis.objects)) throw new Error('The AI returned an unexpected analysis result.')
      setAnalysis(payload.analysis as ReconstructionAnalysis)
      setModelName(typeof payload.model === 'string' ? payload.model : 'OpenRouter')
      setStep(4)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not analyze the room.')
    } finally { setBusy(false) }
  }

  const createScene = () => {
    if (!analysis) return
    const parts: ReconstructionPart[] = analysis.objects.map((object, index) => {
      const objectWidth = Math.min(width, Math.max(80, object.width))
      const objectHeight = Math.min(height, Math.max(80, object.height))
      const objectDepth = Math.min(depth, Math.max(80, object.depth))
      const minX = -width / 2 + objectWidth / 2
      const maxX = width / 2 - objectWidth / 2
      const minZ = -depth / 2 + objectDepth / 2
      const maxZ = depth / 2 - objectDepth / 2
      const color = /^#[0-9a-f]{6}$/i.test(object.color) ? object.color : '#9aa9b5'
      return {
        id: index + 1,
        name: object.name || `Object ${index + 1}`,
        type: 'box' as const,
        size: [objectWidth, objectHeight, objectDepth] as [number, number, number],
        position: [
          Math.min(maxX, Math.max(minX, object.x)),
          objectHeight / 2,
          Math.min(maxZ, Math.max(minZ, object.z)),
        ] as [number, number, number],
        rotation: [0, (Number(object.rotationY) || 0) * Math.PI / 180, 0] as [number, number, number],
        color,
      }
    })
    analysis.openings.forEach((opening, index) => {
      const sideWall = opening.wall === 'left' || opening.wall === 'right'
      const thickness = 55
      const position: [number, number, number] = sideWall
        ? [opening.wall === 'left' ? -width / 2 + thickness / 2 : width / 2 - thickness / 2, opening.sillHeight + opening.height / 2, opening.centerAlongWall]
        : [opening.centerAlongWall, opening.sillHeight + opening.height / 2, opening.wall === 'back' ? -depth / 2 + thickness / 2 : depth / 2 - thickness / 2]
      parts.push({
        id: parts.length + 1,
        name: opening.kind === 'door' ? `Detected door ${index + 1}` : `Detected window ${index + 1}`,
        type: 'box',
        size: (sideWall ? [thickness, opening.height, opening.width] : [opening.width, opening.height, thickness]) as [number, number, number],
        position,
        rotation: [0, 0, 0] as [number, number, number],
        color: opening.kind === 'door' ? '#92765d' : '#9fc8df',
      })
    })
    onCreate({ room: { shape: 'rectangle', width, depth, height }, parts, photos, mode })
  }

  return <div className="reconstruct-overlay" role="dialog" aria-modal="true" aria-labelledby="reconstruct-title">
    <section className="reconstruct-modal">
      <header className="reconstruct-header">
        <div className="reconstruct-brand"><span><Sparkles size={17}/></span><div><b>ROOMCRAFT AI</b><small>PHOTO-BASED ROOM ANALYSIS</small></div></div>
        <button className="reconstruct-close" onClick={onClose} aria-label="Close"><X size={19}/></button>
      </header>
      <div className="reconstruct-progress"><i className={step >= 1 ? 'active' : ''}/><i className={step >= 2 ? 'active' : ''}/><i className={step >= 3 ? 'active' : ''}/><i className={step >= 4 ? 'active' : ''}/></div>

      {step === 1 && <div className="reconstruct-body">
        <div className="reconstruct-kicker">STEP 01 · PHOTO INPUT</div>
        <h2 id="reconstruct-title">Add photos of your room</h2>
        <p className="reconstruct-lead">Choose several views of the same room. The AI will inspect the photos and estimate the visible furniture layout.</p>
        <input ref={inputRef} type="file" accept="image/*" multiple hidden onChange={addPhotos}/>
        <button className="reconstruct-dropzone" onClick={() => inputRef.current?.click()}>
          <span className="reconstruct-upload-icon"><Upload size={22}/></span><b>Choose room photos</b><small>JPG, PNG or WEBP · up to 10 images</small>
          <span className="reconstruct-browse"><ImagePlus size={15}/> Browse files</span>
        </button>
        {photos.length > 0 && <div className="reconstruct-photo-grid">{photos.map(photo => <div className="reconstruct-photo" key={photo.id}><img src={photo.dataUrl} alt={photo.name}/><button onClick={() => { setPhotos(current => current.filter(item => item.id !== photo.id)); setAnalysis(null) }} aria-label={'Remove ' + photo.name}><X size={13}/></button></div>)}</div>}
        <div className="reconstruct-tip"><b>For better results:</b> take photos from different corners, keep the camera level and include the floor, walls, windows and furniture.</div>
        <div className="reconstruct-actions"><button className="reconstruct-secondary" onClick={onClose}>Cancel</button><button className="reconstruct-primary" disabled={!photos.length} onClick={() => setStep(2)}>Continue <ArrowRight size={16}/></button></div>
      </div>}

      {step === 2 && <div className="reconstruct-body">
        <div className="reconstruct-kicker">STEP 02 · OUTPUT DETAIL</div>
        <h2 id="reconstruct-title">What should be reconstructed?</h2>
        <p className="reconstruct-lead">Choose how detailed the editable 3D draft should be.</p>
        <div className="reconstruct-modes">
          <button className={mode === 'room' ? 'chosen' : ''} onClick={() => setMode('room')}><span className="reconstruct-mode-art room-art"><i/></span><b>Room only</b><small>Analyze the room and openings without adding furniture.</small></button>
          <button className={mode === 'complete' ? 'chosen' : ''} onClick={() => setMode('complete')}><span className="reconstruct-mode-art complete-art"><i/><i/><i/></span><b>Full room</b><small>Room plus main furniture and large objects.</small></button>
          <button className={mode === 'editable' ? 'chosen' : ''} onClick={() => setMode('editable')}><span className="reconstruct-mode-art editable-art"><i/><i/><i/><i/></span><b>Detailed & editable</b><small>Visible furniture as separate editable objects.</small><em>Recommended</em></button>
        </div>
        <div className="reconstruct-tip"><b>Editable output:</b> detected furniture becomes separate objects that you can move, rotate, resize, recolor or delete in the 3D editor.</div>
        <div className="reconstruct-actions"><button className="reconstruct-secondary" onClick={() => setStep(1)}><ArrowLeft size={16}/> Back</button><button className="reconstruct-primary" onClick={() => setStep(3)}>Room dimensions <ArrowRight size={16}/></button></div>
      </div>}

      {step === 3 && <div className="reconstruct-body">
        <div className="reconstruct-kicker">STEP 03 · SCALE REFERENCE</div>
        <h2 id="reconstruct-title">Set room dimensions</h2>
        <p className="reconstruct-lead">Enter measured dimensions if possible. They give the AI a scale reference; furniture positions and sizes are still visual estimates.</p>
        <div className="reconstruct-dimensions">
          <label>Width <div><input type="number" min="1000" max="30000" step="50" value={width} onChange={e => setWidth(Number(e.target.value))}/><span>mm</span></div></label>
          <label>Length <div><input type="number" min="1000" max="30000" step="50" value={depth} onChange={e => setDepth(Number(e.target.value))}/><span>mm</span></div></label>
          <label>Height <div><input type="number" min="1800" max="6000" step="50" value={height} onChange={e => setHeight(Number(e.target.value))}/><span>mm</span></div></label>
        </div>
        <div className="reconstruct-tip"><b>Accuracy note:</b> a normal photo does not reveal exact real-world depth. Multiple views and at least one measured wall improve the estimate, but the result must be checked and adjusted.</div>
        {error && <div className="reconstruct-error">{error}</div>}
        <div className="reconstruct-actions"><button className="reconstruct-secondary" onClick={() => setStep(2)}><ArrowLeft size={16}/> Back</button><button className="reconstruct-primary" disabled={busy || [width, depth, height].some(v => !Number.isFinite(v) || v < 500)} onClick={analyze}>{busy ? <><LoaderCircle size={16}/> Analyzing photos…</> : <>Analyze with AI <Sparkles size={16}/></>}</button></div>
      </div>}

      {step === 4 && analysis && <div className="reconstruct-body">
        <div className="reconstruct-kicker">STEP 04 · AI ANALYSIS</div>
        <h2 id="reconstruct-title">Review detected objects</h2>
        <p className="reconstruct-lead">{analysis.summary || 'The AI has analyzed your room photos.'}</p>
        <div className="reconstruct-analysis-meta"><span>{analysis.objects.length} objects · {analysis.openings.length} openings detected</span><span>{modelName}</span></div>
        {analysis.objects.length > 0 || analysis.openings.length > 0 ? <div className="reconstruct-detected-list">{analysis.objects.map((object, index) => <div className="reconstruct-detected-item" key={'object-' + index}><span className="reconstruct-detected-swatch" style={{ background: object.color }}/><div><b>{object.name}</b><small>{object.width} × {object.depth} × {object.height} mm · {Math.round(object.confidence * 100)}% confidence</small></div></div>)}{analysis.openings.map((opening, index) => <div className="reconstruct-detected-item" key={'opening-' + index}><span className="reconstruct-detected-swatch" style={{ background: opening.kind === 'door' ? '#92765d' : '#9fc8df' }}/><div><b>{opening.kind === 'door' ? 'Door' : 'Window'} · {opening.wall} wall</b><small>{opening.width} × {opening.height} mm · {Math.round(opening.confidence * 100)}% confidence</small></div></div>)}</div> : <div className="reconstruct-tip">No furniture or openings were confidently detected. The room shell will still be created.</div>}
        {analysis.notes?.length > 0 && <div className="reconstruct-notes"><b>AI notes</b>{analysis.notes.map((note, index) => <p key={index}>{note}</p>)}</div>}
        <div className="reconstruct-warning"><b>Estimated reconstruction</b><span>These are approximate box placeholders based on image analysis, not a precise 3D scan or photogrammetry model. Review dimensions and positions in the editor.</span></div>
        <div className="reconstruct-actions"><button className="reconstruct-secondary" onClick={() => setStep(3)}><ArrowLeft size={16}/> Adjust scale</button><button className="reconstruct-primary" onClick={createScene}>Create editable 3D scene <Check size={16}/></button></div>
      </div>}
    </section>
  </div>
}
