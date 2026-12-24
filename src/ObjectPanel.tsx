import { useState, useRef, useEffect, type PointerEvent } from 'react'
import { Canvas } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { buildObject, normalize, type Spec } from './objectGenerator'
import './objectPanel.css'

type Props = {onClose:()=>void; onAdd:(spec:Spec)=>void}
const cache = new Map<string,Record<string,unknown>>()
async function readImage(file:File):Promise<string>{
  const bitmap=await createImageBitmap(file)
  const scale=Math.min(1,1024/Math.max(bitmap.width,bitmap.height))
  const canvas=document.createElement('canvas')
  canvas.width=Math.max(1,Math.round(bitmap.width*scale)); canvas.height=Math.max(1,Math.round(bitmap.height*scale))
  const ctx=canvas.getContext('2d')
  if(!ctx){bitmap.close();throw new Error('Image processing unavailable.')}
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close()
  return canvas.toDataURL('image/jpeg',0.82)
}
type Point = {x:number;y:number}
type OpenRouterModel = {id:string;name:string;contextLength:number|null;modalities:string[]}
function Crop({image,onCrop}:{image:string;onCrop:(value:string)=>void}){
  const [start,setStart]=useState<Point|null>(null)
  const [end,setEnd]=useState<Point|null>(null)
  const img=useRef<HTMLImageElement>(null)
  const point=(e:PointerEvent<HTMLDivElement>):Point=>{
    const rect=e.currentTarget.getBoundingClientRect()
    return {x:Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width)),y:Math.max(0,Math.min(1,(e.clientY-rect.top)/rect.height))}
  }
  const crop=()=>{
    if(!start||!end||!img.current)return
    const x=Math.min(start.x,end.x),y=Math.min(start.y,end.y),w=Math.abs(start.x-end.x),h=Math.abs(start.y-end.y)
    if(w<0.03||h<0.03)return
    const source=img.current, canvas=document.createElement('canvas')
    canvas.width=Math.max(1,Math.round(source.naturalWidth*w));canvas.height=Math.max(1,Math.round(source.naturalHeight*h))
    const ctx=canvas.getContext('2d');if(!ctx)return
    ctx.drawImage(source,source.naturalWidth*x,source.naturalHeight*y,source.naturalWidth*w,source.naturalHeight*h,0,0,canvas.width,canvas.height)
    onCrop(canvas.toDataURL('image/jpeg',0.85));setStart(null);setEnd(null)
  }
  return <div>
    <div style={{position:'relative',width:'fit-content',maxWidth:'100%',margin:'auto',touchAction:'none',cursor:'crosshair'}}
      onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);const p=point(e);setStart(p);setEnd(p)}}
      onPointerMove={e=>{if(e.buttons===1&&start)setEnd(point(e))}}
      onPointerUp={e=>{if(start)setEnd(point(e))}}>
      <img ref={img} className="op-photo" src={image} alt="Reference" draggable={false} style={{display:'block',pointerEvents:'none'}}/>
      {start&&end&&<div style={{position:'absolute',pointerEvents:'none',border:'2px solid #65aaff',background:'#65aaff22',left:Math.min(start.x,end.x)*100+'%',top:Math.min(start.y,end.y)*100+'%',width:Math.abs(start.x-end.x)*100+'%',height:Math.abs(start.y-end.y)*100+'%'}}/>}
    </div>
    <div className="op-row"><small>Drag to select an area</small><button disabled={!start||!end} onClick={crop}>Use selection</button></div>
  </div>
}
function Preview({spec}:{spec:Spec}){
  const parts=buildObject(spec,1,'preview')
  const distance=Math.max(spec.width,spec.depth,spec.height)/1000
  return <Canvas camera={{position:[distance*1.25,distance*0.95,distance*1.4],fov:42}} style={{height:260,background:'#eef1f5'}}>
    <ambientLight intensity={1.2}/><directionalLight position={[4,7,5]} intensity={2}/>
    {parts.map(p=><mesh key={p.id} position={p.position.map(v=>v/1000) as [number,number,number]} scale={p.size.map(v=>v/1000) as [number,number,number]}>
      <boxGeometry args={[1,1,1]}/><meshStandardMaterial color={p.color}/>
    </mesh>)}
    <OrbitControls target={[0,spec.height/2000,0]} makeDefault/>
  </Canvas>
}
export default function ObjectPanel({onClose,onAdd}:Props){
  const [prompt,setPrompt]=useState('')
  const [image,setImage]=useState('')
  const [dims,setDims]=useState({width:'',depth:'',height:''})
  const [spec,setSpec]=useState<Spec|null>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [usage,setUsage]=useState('')
  const [models,setModels]=useState<OpenRouterModel[]>([])
  const [model,setModel]=useState('auto')
  const [modelsLoading,setModelsLoading]=useState(false)
  const [modelsError,setModelsError]=useState('')
  const [activeTab,setActiveTab]=useState<'generate'|'api'>('generate')
  const [apiKey,setApiKey]=useState(()=>{try{return localStorage.getItem('roomcraft.openrouter.apiKey')||''}catch{return ''}})
  const [apiKeySaved,setApiKeySaved]=useState(false)
  const [apiCheck,setApiCheck]=useState('')
  const refreshModels=async(keyOverride?:string)=>{
    const activeKey=(keyOverride===undefined?apiKey:keyOverride).trim()
    setModelsError('');setModelsLoading(true)
    try{
      const response=await fetch('/api/models',{headers:activeKey?{'x-openrouter-key':activeKey}:undefined})
      const data=await response.json().catch(()=>({}))
      if(!response.ok)throw new Error(data.error||'Could not load models (HTTP '+response.status+').')
      if(!Array.isArray(data.models))throw new Error('OpenRouter returned an invalid model list.')
      setModels(data.models)
      if(data.models.length===0)setModelsError('The key works, but OpenRouter returned no free models for this account.')
    }catch(error){setModelsError(error instanceof Error?error.message:'Could not load models.')}
    finally{setModelsLoading(false)}
  }
  const checkApiKey=async(keyOverride?:string)=>{
    const activeKey=(keyOverride===undefined?apiKey:keyOverride).trim()
    setApiCheck('');setModelsError('');setModelsLoading(true)
    try{
      const response=await fetch('/api/key-check',{headers:activeKey?{'x-openrouter-key':activeKey}:undefined})
      const data=await response.json().catch(()=>({}))
      if(!response.ok||data.ok!==true)throw new Error(data.error||'API key check failed (HTTP '+response.status+').')
      setApiCheck('Connection successful'+(data.label?' · '+data.label:'')+'. Loading free models…')
      await refreshModels(keyOverride===undefined?activeKey:keyOverride)
    }catch(error){setModelsError(error instanceof Error?error.message:'API key check failed.')}
    finally{setModelsLoading(false)}
  }
  useEffect(()=>{void refreshModels()},[])
  useEffect(()=>{
    if(image&&model!=='auto'&&models.length&&!models.some(item=>item.id===model&&item.modalities.includes('image'))) setModel('auto')
  },[image,model,models])
  const fileRef=useRef<HTMLInputElement>(null)
  const abort=useRef<AbortController|null>(null)
  const close=()=>{abort.current?.abort();onClose()}
  const overrides=()=>{
    const result:Partial<Record<'width'|'depth'|'height',number>>={}
    for(const k of ['width','depth','height'] as const) if(dims[k].trim()){
      const n=Number(dims[k].replace(',','.'))*10
      if(!Number.isFinite(n)||n<50||n>10000) throw new Error('Enter dimensions between 5 and 1000 cm.')
      result[k]=n
    }
    return result
  }
  const generate=async(force=false)=>{
    if(!prompt.trim()||busy)return
    setError('');setBusy(true)
    try{
      const manual=overrides()
      const key=JSON.stringify([prompt.trim(),image,model,apiKey.trim()])
      let raw=force||model!=='auto'?undefined:cache.get(key)
      if(!raw){
        const controller=new AbortController();abort.current=controller
        const response=await fetch('/api/object',{method:'POST',headers:{'Content-Type':'application/json',...(apiKey.trim()?{'x-openrouter-key':apiKey.trim()}:{})},body:JSON.stringify({prompt:prompt.trim(),image:image||undefined,model:model==='auto'?undefined:model}),signal:controller.signal})
        const data=await response.json().catch(()=>({}))
        if(!response.ok)throw new Error(data.error||'Generation failed (HTTP '+response.status+').')
        raw=data.spec
        if(!raw||typeof raw!=='object')throw new Error('Invalid response.')
        const next=normalize(raw,manual)
        cache.set(key,raw);setSpec(next)
        setUsage('Model: '+(data.model||model)+' · '+(data.usage?.total_tokens ? 'Tokens: '+data.usage.total_tokens : 'AI request'))
      } else {setSpec(normalize(raw,manual));setUsage('Cached result · no AI request')}
    }catch(e){if(!(e instanceof DOMException && e.name==='AbortError'))setError(e instanceof Error?e.message:'Generation failed.')}
    finally{setBusy(false)}
  }
  const local=(patch:Partial<Spec>)=>{if(spec)setSpec({...spec,...patch})}
  return <div className="op-overlay" onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)close()}}>
    <div className="op-panel" role="dialog" aria-modal="true" aria-label="Generate object">
      <header><strong>Generate object</strong><button onClick={close}>×</button></header>
      <div className="op-tabs">
        <button type="button" className={activeTab==='generate'?'active':''} onClick={()=>setActiveTab('generate')}>Generate</button>
        <button type="button" className={activeTab==='api'?'active':''} onClick={()=>setActiveTab('api')}>API settings</button>
      </div>
      {activeTab==='api'?<section className="op-api-settings">
        <strong>OpenRouter API key</strong>
        <p>Paste your own OpenRouter key. It will be used to load the model list and generate objects instead of the server key.</p>
        <label>API key
          <input type="password" autoComplete="off" spellCheck={false} value={apiKey} placeholder="sk-or-v1-…" onChange={e=>{setApiKey(e.target.value);setApiKeySaved(false);setApiCheck('');setSpec(null);setUsage('')}}/>
        </label>
        <div className="op-row">
          <button type="button" disabled={!apiKey.trim()||modelsLoading} onClick={()=>{try{localStorage.setItem('roomcraft.openrouter.apiKey',apiKey.trim());setApiKeySaved(true);void checkApiKey(apiKey.trim())}catch{setModelsError('Could not save key in this browser.')}}}>Save key and check</button>
          <button type="button" disabled={modelsLoading} onClick={()=>{setApiKey('');try{localStorage.removeItem('roomcraft.openrouter.apiKey')}catch{}setApiKeySaved(false);void checkApiKey('')}}>Use server key</button>
        </div>
        {apiKeySaved&&<small className="op-success">Key saved in this browser.</small>}{apiCheck&&<small className="op-success">{apiCheck}</small>}
        {modelsError&&<p role="alert" className="op-error">{modelsError}</p>}
        <small>The key is saved only in this browser's local storage and sent to your ROOMCRAFT server when you request models or generation. Do not use a shared/public computer.</small>
      </section>:<>
      <p>Describe one object. Optional: attach a photo and enter dimensions.</p>
      <label className="op-model-label">AI model
        <select value={model} disabled={busy||modelsLoading} onChange={e=>{setModel(e.target.value);setSpec(null);setUsage('')}}>
          <option value="auto">Automatic (configured model + free fallback)</option>
          {models.filter(item=>!image||item.modalities.includes('image')).map(item=><option key={item.id} value={item.id}>{item.name} · {item.id}</option>)}
        </select>
      </label>
      <small>{modelsLoading?'Checking OpenRouter and loading free models…':modelsError?'Could not load model list: '+modelsError:models.length+' free models available from your API key. '+(image?'Only models supporting images are shown.':'')}</small>
      <div className="op-row"><button type="button" disabled={modelsLoading||busy} onClick={()=>void refreshModels()}>Refresh model list</button></div>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={async e=>{
        const file=e.target.files?.[0];if(!file)return
        try{setImage(await readImage(file));setSpec(null);setError('')}catch{setError('Could not read image.')}
        e.target.value=''
      }}/>
      <div className="op-row"><button disabled={busy} onClick={()=>fileRef.current?.click()}>{image?'Change photo':'Attach photo'}</button>{image&&<button disabled={busy} onClick={()=>{setImage('');setSpec(null)}}>Remove</button>}</div>
      {image&&<Crop key={image} image={image} onCrop={value=>{setImage(value);setSpec(null)}}/>}
      <textarea disabled={busy} value={prompt} maxLength={1500} placeholder="Only the wooden chair to the right of the table..." onChange={e=>{setPrompt(e.target.value);setSpec(null)}}/>
      <small>Optional dimensions · cm (empty = auto)</small>
      <div className="op-row">{(['width','depth','height'] as const).map(k=><label key={k}>{k}<input type="number" min="5" max="1000" step="any" disabled={busy} value={dims[k]} placeholder="Auto" onChange={e=>{setDims({...dims,[k]:e.target.value});setSpec(null)}}/></label>)}</div>
      <button disabled={busy||!prompt.trim()} onClick={()=>void generate(false)}>{busy?'Generating…':'Generate / use cache'}</button>
      {error&&<p role="alert" style={{color:'#e77'}}>{error}</p>}
      {spec&&<>
        <small>{usage} · Preview (drag to rotate)</small>
        <Preview key={spec.category+spec.width+spec.depth+spec.height} spec={spec}/>
        <div className="op-row">
          {(['width','depth','height'] as const).map(k=><label key={k}>{k} (cm)<input type="number" min="5" max="1000" step="any" value={spec[k]/10} onChange={e=>{const v=Number(e.target.value)*10;if(v>=50&&v<=10000)local({[k]:v})}}/></label>)}
        </div>
        <div className="op-row"><label>Color<input type="color" value={spec.color} onChange={e=>local({color:e.target.value})}/></label>
          {(spec.category==='wardrobe'||spec.category==='bookcase'||spec.category==='nightstand')&&<label>Shelves<input type="number" min="1" max="10" value={spec.shelves} onChange={e=>local({shelves:Math.max(1,Math.min(10,Number(e.target.value)||1))})}/></label>}
          {spec.category==='wardrobe'&&<label>Doors<input type="number" min="1" max="6" value={spec.doors} onChange={e=>local({doors:Math.max(1,Math.min(6,Number(e.target.value)||1))})}/></label>}
        </div>
        <div className="op-row"><button onClick={()=>void generate(true)} disabled={busy}>Regenerate (AI)</button><button onClick={()=>onAdd(spec)}>Add to scene</button></div>
      </>}
      </>}
    </div>
  </div>
}
