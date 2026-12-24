import { useRef, useState, type ChangeEvent } from 'react'
import { ArrowLeft, ArrowRight, Check, ImagePlus, LoaderCircle, Sparkles, Upload, X } from 'lucide-react'

export type ReconstructionPhoto = { id: string; name: string; dataUrl: string; addedAt: string }
export type ReconstructionMode = 'room' | 'complete' | 'editable'
export type ReconstructionRoom = { shape: 'rectangle'; width: number; depth: number; height: number }
export type ReconstructionPart = {
  id: number; name: string; type: 'box' | 'sphere' | 'cylinder'; size: [number, number, number]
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
      const apiKey = (() => { try { return localStorage.getItem('roomcraft.openrouter.apiKey')?.trim() || '' } catch { return '' } })()
      const response = await fetch('/api/reconstruct', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(apiKey ? { 'x-openrouter-key': apiKey } : {}) },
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
    const parts: ReconstructionPart[] = []
    const add = (name: string, type: ReconstructionPart['type'], size: [number, number, number], offset: [number, number, number], color: string, rotation: [number, number, number] = [0, 0, 0]) => {
      parts.push({
        id: parts.length + 1, name, type, size,
        position: [offset[0], offset[1], offset[2]],
        rotation, color,
      })
    }
    const safeColor = (value: string) => /^#[0-9a-f]{6}$/i.test(value) ? value : '#9aa9b5'
    for (const object of analysis.objects) {
      const w = Math.min(width, Math.max(100, object.width))
      const h = Math.min(height, Math.max(100, object.height))
      const d = Math.min(depth, Math.max(100, object.depth))
      const angle = object.rotationY * Math.PI / 180
      const rotatedFootprint = Math.abs(Math.sin(angle)) > 0.5
      const footprintX = rotatedFootprint ? d : w
      const footprintZ = rotatedFootprint ? w : d
      const x = Math.max(-width / 2 + footprintX / 2, Math.min(width / 2 - footprintX / 2, object.x))
      const z = Math.max(-depth / 2 + footprintZ / 2, Math.min(depth / 2 - footprintZ / 2, object.z))
      const y = h / 2
      const color = safeColor(object.color)
      const kind = object.kind.toLowerCase().replace(/[- ]/g, '_')
      const base = parts.length + 1
      const cos = Math.cos(angle), sin = Math.sin(angle)
      const part = (name: string, type: ReconstructionPart['type'], size: [number,number,number], ox: number, oy: number, oz: number, shade = color) => {
        // Rotate each component's local offset around the furniture center as well
        // as rotating the component itself, so multi-part furniture stays assembled.
        const worldX = ox * cos + oz * sin
        const worldZ = -ox * sin + oz * cos
        add(name, type, size, [x + worldX, oy, z + worldZ], shade, [0, angle, 0])
      }
      // Semantic furniture assemblies: recognizable silhouettes made from editable components.
      if (['desk','table','work_desk','dining_table'].includes(kind)) {
        const top = Math.max(35, h * 0.07), leg = Math.max(35, Math.min(75, w * 0.055))
        part(object.name + ' · tabletop', 'box', [w,h > 900 ? 55 : top,d], 0, h - top/2, 0)
        for (const sx of [-1,1]) for (const sz of [-1,1]) part(object.name + ' · leg', 'box', [leg,h-top,leg], sx*(w/2-leg/2), (h-top)/2, sz*(d/2-leg/2), '#55545a')
      } else if (['chair','office_chair','gaming_chair','armchair'].includes(kind)) {
        const seatH = h*0.43, seatD=d*0.72, seatW=w*0.86
        part(object.name + ' · seat','box',[seatW,Math.max(65,h*0.09),seatD],0,seatH,0)
        part(object.name + ' · back','box',[seatW, h-seatH, Math.max(75,d*0.16)],0,seatH+(h-seatH)/2,-d*0.34)
        part(object.name + ' · pedestal','cylinder',[Math.max(45,w*0.09),seatH,Math.max(45,w*0.09)],0,seatH/2,0,'#44464b')
        part(object.name + ' · base','box',[w*0.72,45,d*0.72],0,25,0,'#44464b')
        for (const sx of [-1,1]) part(object.name + ' · armrest','box',[w*0.12,45,d*0.55],sx*w*0.43,seatH+80,0,'#34363b')
      } else if (['wardrobe','closet','cabinet','dresser','cupboard'].includes(kind)) {
        part(object.name + ' · body','box',[w,h,d],0,y,0)
        part(object.name + ' · front doors','box',[w*0.96,h*0.96,Math.max(18,d*0.025)],0,y,d/2+8,'#b68b63')
        part(object.name + ' · left handle','cylinder',[18,h*0.12,18],-w*0.08,y, d/2+25,'#4d4b48')
        part(object.name + ' · right handle','cylinder',[18,h*0.12,18],w*0.08,y,d/2+25,'#4d4b48')
      } else if (['monitor','screen','computer_monitor','tv','television'].includes(kind)) {
        part(object.name + ' · display','box',[w,h*0.82,Math.max(25,d*0.08)],0,y+h*0.08,0,'#242a32')
        part(object.name + ' · stand','box',[w*0.12,h*0.14,Math.max(35,d*0.16)],0,h*0.07,0,'#555b62')
        part(object.name + ' · base','box',[w*0.48,20,d*0.42],0,10,0,'#555b62')
      } else if (['bed','sofa','couch','mattress'].includes(kind)) {
        const seatH = h*0.72
        part(object.name + ' · frame','box',[w,seatH,d],0,seatH/2,0,'#6e594b')
        part(object.name + ' · cushion','box',[w*0.96,h*0.22,d*0.94],0,seatH+h*0.11,0,'#c7c1b7')
        if (kind !== 'bed' && kind !== 'mattress') part(object.name + ' · backrest','box',[w,h*0.55,d*0.14],0,seatH+h*0.275,-d*0.43,'#8b8178')
      } else if (['shelf','bookcase','bookshelf'].includes(kind)) {
        part(object.name + ' · back','box',[w,h,d*0.08],0,y,-d*0.46)
        for (const sy of [-0.32,0,0.32]) part(object.name + ' · shelf','box',[w,h*0.045,d],0,y+sy*h,0,'#b58c62')
        for (const sx of [-0.48,0.48]) part(object.name + ' · side','box',[w*0.05,h,d],sx*w, y,0,'#9b7653')
      } else {
        // Unknown/low-detail objects remain a single neutral volume rather than invented furniture.
        part(object.name,'box',[w,h,d],0,y,0,color)
      }
      if (parts.length === base) part(object.name,'box',[w,h,d],0,y,0,color)
    }
    // Openings are intentionally not emitted as solid blocks. Wall cut-outs are a separate
    // architectural geometry task; showing a fake box in the opening is misleading.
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
