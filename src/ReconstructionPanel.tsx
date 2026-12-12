import { useRef, useState, type ChangeEvent } from 'react'
import { ArrowLeft, ArrowRight, Check, ImagePlus, LoaderCircle, Sparkles, Upload, X } from 'lucide-react'

export type ReconstructionPhoto = { id: string; name: string; dataUrl: string; addedAt: string }
export type ReconstructionMode = 'room' | 'complete' | 'editable'
export type ReconstructionRoom = { shape: 'rectangle'; width: number; depth: number; height: number }
export type ReconstructionPart = {
  id: number; name: string; type: 'box'; size: [number, number, number]
  position: [number, number, number]; rotation: [number, number, number]; color: string
}

type Props = {
  onClose: () => void
  onCreate: (result: { room: ReconstructionRoom; parts: ReconstructionPart[]; photos: ReconstructionPhoto[]; mode: ReconstructionMode }) => void
}

const makePart = (id: number, name: string, size: [number,number,number], position: [number,number,number], color: string): ReconstructionPart =>
  ({ id, name, type: 'box', size, position, rotation: [0,0,0], color })

function buildDraft(mode: ReconstructionMode, width: number, depth: number, height: number, startId: number) {
  const parts: ReconstructionPart[] = []
  let id = startId
  const w = width, d = depth
  const add = (name: string, size: [number,number,number], pos: [number,number,number], color: string) => parts.push(makePart(id++, name, size, pos, color))
  // The room shell is represented by separate editable panels; the front stays open for viewport access.
  add('Floor panel', [w,80,d], [0,-40,0], '#c9cfd4')
  add('Back wall', [w,height,70], [0,height/2,-d/2+35], '#e3e7eb')
  add('Left wall', [70,height,d], [-w/2+35,height/2,0], '#d9e0e7')
  add('Right wall', [70,height,d], [w/2-35,height/2,0], '#d9e0e7')
  add('Ceiling edge · left', [70,45,d], [-w/2+35,height+22,0], '#e9edf1')
  add('Ceiling edge · right', [70,45,d], [w/2-35,height+22,0], '#e9edf1')
  add('Ceiling edge · back', [w,45,70], [0,height+22,-d/2+35], '#e9edf1')
  add('Ceiling edge · front', [w,45,70], [0,height+22,d/2-35], '#e9edf1')
  add('Door panel', [45,2050,900], [-w/2+85,1025,d*0.2], '#9b8067')
  add('Window frame', [Math.min(1400,w*0.42),1100,45], [0,height*0.58,-d/2+95], '#9fb5c7')
  add('Window glass', [Math.min(1280,w*0.38),980,18], [0,height*0.58,-d/2+122], '#b8d2e3')
  if (mode !== 'room') {
  // Approximate editable placeholders, arranged with clearance from the walls.
  const bedW = Math.min(1600, w * 0.42), bedD = Math.min(2100, d * 0.48)
  add('Bed frame', [bedW,180,bedD], [-w*0.22,90,-d*0.12], '#9b8067')
  add('Mattress', [bedW-60,180,bedD-60], [-w*0.22,270,-d*0.12], '#e7e2d9')
  add('Headboard', [bedW,850,70], [-w*0.22,605,-d*0.12-bedD/2+35], '#806b5a')
  const deskW = Math.min(1400, w * 0.34)
  add('Desk top', [deskW,45,650], [w*0.24,740,-d*0.28], '#bd956d')
  add('Desk left leg', [55,740,55], [w*0.24-deskW/2+35,370,-d*0.28], '#66594e')
  add('Desk right leg', [55,740,55], [w*0.24+deskW/2-35,370,-d*0.28], '#66594e')
  add('Wardrobe body', [650,2100,600], [w*0.36,1050,d*0.25], '#b69b7d')
  add('Wardrobe door', [620,2050,25], [w*0.36,1050,d*0.25-312], '#c8b296')
  if (mode === 'editable') {
    add('Bed pillow', [650,130,360], [-w*0.22,425,-d*0.12-bedD*0.31], '#f4f1eb')
    add('Bedside table', [420,480,420], [-w*0.22+bedW/2+250,240,-d*0.12-bedD*0.32], '#a88768')
    add('Sofa base', [1500,380,750], [w*0.19,190,d*0.23], '#8e9da5')
    add('Sofa back', [1500,650,180], [w*0.19,700,d*0.23+285], '#a9b5bb')
    add('Coffee table', [900,45,520], [w*0.05,430,d*0.03], '#b98f68')
    add('Chair seat', [480,90,480], [w*0.24,470,-d*0.02], '#9c8066')
    add('Chair back', [480,650,70], [w*0.24,830,d*0.19], '#9c8066')
  }
  }
  return parts
}

export default function ReconstructionPanel({ onClose, onCreate }: Props) {
  const [step, setStep] = useState(1)
  const [mode, setMode] = useState<ReconstructionMode>('editable')
  const [photos, setPhotos] = useState<ReconstructionPhoto[]>([])
  const [width, setWidth] = useState(4000)
  const [depth, setDepth] = useState(3500)
  const [height, setHeight] = useState(2700)
  const [busy, setBusy] = useState(false)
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
        ctx.fillStyle = '#fff'; ctx.fillRect(0,0,canvas.width,canvas.height)
        ctx.drawImage(bitmap,0,0,canvas.width,canvas.height); bitmap.close()
        const blob = await new Promise<Blob>((resolve,reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Could not compress image.')),'image/jpeg',0.78))
        const dataUrl = await new Promise<string>((resolve,reject) => {
          const reader = new FileReader()
          reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read image.'))
          reader.onerror = () => reject(new Error('Could not read image.'))
          reader.readAsDataURL(blob)
        })
        additions.push({ id: crypto.randomUUID(), name: file.name, dataUrl, addedAt: new Date().toISOString() })
      }
      const total = [...photos,...additions].reduce((sum, photo) => sum + Math.ceil(photo.dataUrl.length * 0.75),0)
      if (total > 3.5 * 1024 * 1024) throw new Error('Photos exceed the 3.5 MB project limit. Use fewer or smaller images.')
      setPhotos(current => [...current,...additions])
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Could not add photos.')
    } finally { event.target.value = '' }
  }

  const create = () => {
    setBusy(true)
    const parts = buildDraft(mode,width,depth,height,1)
    onCreate({ room: { shape: 'rectangle', width, depth, height }, parts, photos, mode })
  }

  return <div className="reconstruct-overlay" role="dialog" aria-modal="true" aria-labelledby="reconstruct-title">
    <section className="reconstruct-modal">
      <header className="reconstruct-header">
        <div className="reconstruct-brand"><span><Sparkles size={17}/></span><div><b>ROOMCRAFT AI</b><small>ROOM RECONSTRUCTION</small></div></div>
        <button className="reconstruct-close" onClick={onClose} aria-label="Close"><X size={19}/></button>
      </header>
      <div className="reconstruct-progress"><i className={step >= 1 ? 'active' : ''}/><i className={step >= 2 ? 'active' : ''}/><i className={step >= 3 ? 'active' : ''}/></div>
      {step === 1 && <div className="reconstruct-body">
        <div className="reconstruct-kicker">STEP 01 · PHOTO REFERENCES</div>
        <h2 id="reconstruct-title">Add photos of your room</h2>
        <p className="reconstruct-lead">Choose several views of the same room. Photos will be attached to the project as reconstruction references.</p>
        <input ref={inputRef} type="file" accept="image/*" multiple hidden onChange={addPhotos}/>
        <button className="reconstruct-dropzone" onClick={() => inputRef.current?.click()}>
          <span className="reconstruct-upload-icon"><Upload size={22}/></span><b>Choose room photos</b><small>JPG, PNG or WEBP · up to 10 images</small>
          <span className="reconstruct-browse"><ImagePlus size={15}/> Browse files</span>
        </button>
        {photos.length > 0 && <div className="reconstruct-photo-grid">{photos.map(photo=><div className="reconstruct-photo" key={photo.id}><img src={photo.dataUrl} alt={photo.name}/><button onClick={()=>setPhotos(current=>current.filter(item=>item.id!==photo.id))} aria-label={'Remove '+photo.name}><X size={13}/></button></div>)}</div>}
        <div className="reconstruct-tip"><b>Better results:</b> photograph each corner, keep the camera level and include windows, doors and furniture in the frame.</div>
        <div className="reconstruct-actions"><button className="reconstruct-secondary" onClick={onClose}>Cancel</button><button className="reconstruct-primary" onClick={()=>setStep(2)}>Continue <ArrowRight size={16}/></button></div>
      </div>}
      {step === 2 && <div className="reconstruct-body">
        <div className="reconstruct-kicker">STEP 02 · OUTPUT</div>
        <h2 id="reconstruct-title">What should be reconstructed?</h2>
        <p className="reconstruct-lead">Choose how detailed the editable 3D draft should be.</p>
        <div className="reconstruct-modes">
          <button className={mode==='room'?'chosen':''} onClick={()=>setMode('room')}><span className="reconstruct-mode-art room-art"><i/></span><b>Room only</b><small>Walls, floor, ceiling, openings as a room layout.</small></button>
          <button className={mode==='complete'?'chosen':''} onClick={()=>setMode('complete')}><span className="reconstruct-mode-art complete-art"><i/><i/><i/></span><b>Full room</b><small>Room plus main furniture and large objects.</small></button>
          <button className={mode==='editable'?'chosen':''} onClick={()=>setMode('editable')}><span className="reconstruct-mode-art editable-art"><i/><i/><i/><i/></span><b>Detailed & editable</b><small>More object parts, each as a separate editable item.</small><em>Recommended</em></button>
        </div>
        <div className="reconstruct-tip"><b>Independent objects:</b> furniture parts in the generated draft remain separate scene objects and can be moved, rotated, resized, recolored or deleted.</div>
        <div className="reconstruct-actions"><button className="reconstruct-secondary" onClick={()=>setStep(1)}><ArrowLeft size={16}/> Back</button><button className="reconstruct-primary" onClick={()=>setStep(3)}>Room dimensions <ArrowRight size={16}/></button></div>
      </div>}
      {step === 3 && <div className="reconstruct-body">
        <div className="reconstruct-kicker">STEP 03 · SCALE</div>
        <h2 id="reconstruct-title">Set approximate room dimensions</h2>
        <p className="reconstruct-lead">Enter at least one measured wall if possible. These values set the scale of the 3D draft.</p>
        <div className="reconstruct-dimensions">
          <label>Width <div><input type="number" min="1000" max="30000" step="50" value={width} onChange={e=>setWidth(Number(e.target.value))}/><span>mm</span></div></label>
          <label>Length <div><input type="number" min="1000" max="30000" step="50" value={depth} onChange={e=>setDepth(Number(e.target.value))}/><span>mm</span></div></label>
          <label>Height <div><input type="number" min="1800" max="6000" step="50" value={height} onChange={e=>setHeight(Number(e.target.value))}/><span>mm</span></div></label>
        </div>
        <div className="reconstruct-warning"><b>Current prototype limitation</b><span>Photo-based AI measurement and object recognition are not connected yet. This step creates a dimensioned editable draft; the uploaded photos stay attached as references. It does not claim to detect the actual room from the photos.</span></div>
        <div className="reconstruct-actions"><button className="reconstruct-secondary" onClick={()=>setStep(2)}><ArrowLeft size={16}/> Back</button><button className="reconstruct-primary" disabled={busy || [width,depth,height].some(v=>!Number.isFinite(v)||v<500)} onClick={create}>{busy?<><LoaderCircle size={16}/> Creating…</>:<>Create 3D draft <Check size={16}/></>}</button></div>
      </div>}
    </section>
  </div>
}
