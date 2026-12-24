import express from 'express'
const router = express.Router()
let lastRequest = 0
router.post('/object', async (req,res) => {
  const { prompt, image } = req.body || {}
  if(typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1500) return res.status(400).json({error:'Enter a short object description.'})
  if(image && (typeof image !== 'string' || image.length > 3000000 || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image))) return res.status(400).json({error:'Invalid image.'})
  const key = process.env.OPENROUTER_API_KEY
  if(!key) return res.status(503).json({error:'OpenRouter is not configured.'})
  if(Date.now()-lastRequest < 3000) return res.status(429).json({error:'Please wait before retrying.'})
  lastRequest = Date.now()
  const model = (image ? process.env.OPENROUTER_VISION_MODEL : process.env.OPENROUTER_TEXT_MODEL) || process.env.OPENROUTER_MODEL || 'google/gemma-4-26b-a4b-it:free'
  const system = 'Describe ONE furniture object for a parametric 3D editor. Ignore other objects. Follow user description and photo. Return ONLY compact JSON: {"category":"chair|table|wardrobe|bookcase|nightstand","name":"short name","width":480,"depth":520,"height":880,"color":"#a77b51","style":"standard|child|slatted|solid","shelves":3,"doors":2}. Choose ONE category and ONE style. Dimensions in millimeters, realistic real-world furniture dimensions. If unsupported return {"category":"unsupported"}. No explanation.'
  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions',{
      method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify({models:[model,'openrouter/free'],temperature:0.1,max_tokens:600,reasoning:{max_tokens:128,exclude:true},response_format:{type:'json_object'},messages:[
        {role:'system',content:system},
        {role:'user',content:image ? [{type:'text',text:prompt},{type:'image_url',image_url:{url:image}}] : prompt}
      ]}),signal:AbortSignal.timeout(90000)
    })
    const payload = await response.json().catch(()=>({}))
    if(!response.ok || payload.error) return res.status(response.status===429?429:502).json({error:String(payload.error?.message || 'OpenRouter error '+response.status).slice(0,250)})
    const raw = payload.choices?.[0]?.message?.content
    if(typeof raw !== 'string') throw new Error('Empty AI response.')
    const start=raw.indexOf('{'), end=raw.lastIndexOf('}')
    if(start<0 || end<=start) throw new Error('Invalid AI response. Try again manually.')
    const spec=JSON.parse(raw.slice(start,end+1))
    if(!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new Error('Invalid object description.')
    res.json({spec,model:payload.model || model,usage:payload.usage || null})
  } catch(e) {res.status(502).json({error:String(e.message || 'Generation failed.').slice(0,250)})}
})
export default router
