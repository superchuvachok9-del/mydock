export type Category = 'chair' | 'table' | 'wardrobe' | 'bookcase' | 'nightstand'
export type Spec = {
  category: Category; name: string; width: number; depth: number; height: number;
  color: string; style: string; shelves: number; doors: number
}
export type Part = {
  id: number; name: string; type: 'box' | 'sphere' | 'cylinder';
  size: [number,number,number]; position: [number,number,number];
  rotation: [number,number,number]; color: string; groupId: string; groupName: string
}
export const defaults: Record<Category, {width:number; depth:number; height:number}> = {
  chair:{width:480,depth:520,height:880}, table:{width:1400,depth:650,height:750},
  wardrobe:{width:1200,depth:600,height:2200}, bookcase:{width:800,depth:320,height:1800},
  nightstand:{width:450,depth:400,height:500}
}
const clamp = (v:number,lo:number,hi:number) => Math.min(hi,Math.max(lo,v))
export function normalize(raw: Record<string,unknown>, overrides: {width?:number;depth?:number;height?:number} = {}): Spec {
  const cat = String(raw.category) as Category
  if (!Object.prototype.hasOwnProperty.call(defaults,cat)) throw new Error('Unsupported furniture category.')
  const base = defaults[cat]
  const child = raw.style === 'child' ? 0.65 : 1
  const dim = (key:'width'|'depth'|'height') => {
    const manual = overrides[key]
    if (manual !== undefined) {
      if (!Number.isFinite(manual) || manual < 50 || manual > 10000) throw new Error('Dimensions must be between 5 and 1000 cm.')
      return manual
    }
    const value = Number(raw[key]), standard = base[key] * child
    return Math.round(Number.isFinite(value) && value > 0 ? clamp(value,standard*0.65,standard*1.6) : standard)
  }
  return {category:cat,name:typeof raw.name==='string'?raw.name.slice(0,70):cat,
    width:dim('width'),depth:dim('depth'),height:dim('height'),
    color:typeof raw.color==='string' && /^#[0-9a-f]{6}$/i.test(raw.color)?raw.color:'#a77b51',
    style: ['child','standard','slatted','solid'].includes(String(raw.style))?String(raw.style):'standard',
    shelves:clamp(Math.round(Number(raw.shelves)||3),1,10), doors:clamp(Math.round(Number(raw.doors)||2),1,6)}
}
export function buildObject(spec: Spec, firstId:number, groupId:string, originX=0, originZ=0): Part[] {
  const parts:Part[] = [], {width:w,depth:d,height:h,color,category} = spec
  const add=(name:string,size:Part['size'],position:Part['position'],type:Part['type']='box',shade=color) => {
    parts.push({id:firstId+parts.length,name,type,size,position:[position[0]+originX,position[1],position[2]+originZ],rotation:[0,0,0],color:shade,groupId,groupName:spec.name})
  }
  if(category==='chair'){
    const seat=h*0.51, thick=Math.max(15,h*0.035), leg=Math.max(20,Math.min(w,d)*0.075)
    add('Seat',[w,thick,d],[0,seat-thick/2,0])
    for(const x of [-1,1]) for(const z of [-1,1])
      add('Leg',[leg,seat-thick,leg],[x*(w/2-leg),(seat-thick)/2,z*(d/2-leg)])
    const back=h-seat
    for(const x of [-1,1]) add('Back post',[leg,back,leg],[x*(w/2-leg/2),seat+back/2,-d/2+leg/2])
    if(spec.style==='slatted') {
      for(let i=1;i<=3;i++) add('Back slat',[w-leg*2,back*0.13,leg*0.65],[0,seat+back*i/4,-d/2+leg/2])
    } else add('Backrest',[w-leg*2,back*0.55,leg*0.7],[0,h-back*0.275,-d/2+leg/2])
  } else if(category==='table'){
    const t=Math.max(15,Math.min(50,h*0.045)), leg=Math.max(20,Math.min(w,d)*0.065)
    add('Tabletop',[w,t,d],[0,h-t/2,0])
    for(const x of [-1,1]) for(const z of [-1,1])
      add('Leg',[leg,h-t,leg],[x*(w/2-leg),(h-t)/2,z*(d/2-leg)])
  } else {
    const t=Math.max(10,Math.min(22,w*0.025,d*0.12,h*0.06))
    add('Left side',[t,h,d],[-w/2+t/2,h/2,0])
    add('Right side',[t,h,d],[w/2-t/2,h/2,0])
    add('Top',[w-2*t,t,d],[0,h-t/2,0])
    add('Bottom',[w-2*t,t,d],[0,t/2,0])
    if(category!=='nightstand') add('Back',[w-2*t,h-2*t,t/2],[0,h/2,-d/2+t/4])
    for(let i=1;i<=spec.shelves;i++) add('Shelf '+i,[w-2*t,t,d-t],[0,t+(h-2*t)*i/(spec.shelves+1),t/2])
    if(category==='wardrobe'||category==='nightstand'){
      const count=category==='nightstand'?1:spec.doors, dw=(w-2*t)/count
      for(let i=0;i<count;i++){
        const x=-w/2+t+dw*(i+0.5)
        add('Door '+(i+1),[dw-3,h-2*t,t],[x,h/2,d/2-t/2])
        add('Handle '+(i+1),[Math.min(18,dw*0.12),Math.min(130,h*0.22),22],[x+dw*0.3,h*0.55,d/2+8],'box','#777777')
      }
    }
  }
  return parts
}
