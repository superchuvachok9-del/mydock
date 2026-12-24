import objectRoute from './objectRoute.mjs'
import 'dotenv/config'
import express from 'express'

const app = express()
const port = Number(process.env.PORT || 3001)
const apiKey = process.env.OPENROUTER_API_KEY
const model = process.env.OPENROUTER_MODEL || 'google/gemma-4-26b-a4b-it:free'

app.disable('x-powered-by')
app.use(express.json({ limit: '8mb' }))
app.use('/api', objectRoute)

const recentRequests = new Map()
app.use('/api/reconstruct', (req, res, next) => {
  const now = Date.now()
  const key = req.ip || 'local'
  const previous = (recentRequests.get(key) || []).filter(time => now - time < 60_000)
  if (previous.length >= 6) return res.status(429).json({ error: 'Too many reconstruction requests. Please wait a minute and try again.' })
  previous.push(now)
  recentRequests.set(key, previous)
  next()
})

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, configured: Boolean(apiKey), model })
})

function extractJson(content) {
  const textContent = Array.isArray(content)
    ? content.filter(part => part?.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n')
    : content
  if (typeof textContent !== 'string' || !textContent.trim()) throw new Error('The AI provider returned no text. This can happen during model warm-up or when its reasoning uses the entire output-token limit. Try once more in 30–60 seconds.')
  const cleaned = textContent.trim().replace(/^\`\`\`(?:json)?\s*/i, '').replace(/\s*\`\`\`$/, '')
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('The AI response did not contain valid JSON.')
  return JSON.parse(cleaned.slice(start, end + 1))
}

function validateAnalysis(value, dimensions, outputMode) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.objects)) {
    throw new Error('The AI response has an unexpected structure.')
  }
  const clamp = (number, min, max, fallback) => Number.isFinite(Number(number))
    ? Math.min(max, Math.max(min, Number(number)))
    : fallback
  const seenObjects = new Set()
  const supportedKinds = new Set([
    'bed','sofa','couch','mattress','desk','work_desk','table','dining_table',
    'chair','office_chair','gaming_chair','armchair','wardrobe','closet','cabinet',
    'dresser','cupboard','shelf','bookcase','bookshelf','monitor','screen',
    'computer_monitor','tv','television','nightstand','coffee_table','rug',
    'piano','keyboard','guitar','floor_lamp','lamp','plant','refrigerator',
    'washing_machine','bathtub','toilet','sink'
  ])
  const objects = (outputMode === 'room' ? [] : value.objects.slice(0, 24)).flatMap((item, index) => {
    const name = typeof item?.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 80) : `Object ${index + 1}`
    const kind = typeof item?.kind === 'string' ? item.kind.slice(0, 40).toLowerCase().replace(/[- ]/g, '_') : ''
    const confidence = clamp(item?.confidence, 0, 1, 0)
    // Reject generic labels and weak guesses: a wrong object is worse than an omitted one.
    if (!supportedKinds.has(kind) || confidence < 0.48) return []
    const fingerprint = `${kind}:${name.toLowerCase().replace(/[^a-z0-9а-я]/gi, '')}`
    if (seenObjects.has(fingerprint)) return []
    seenObjects.add(fingerprint)
    const width = clamp(item?.width, 80, dimensions.width, 600)
    const height = clamp(item?.height, 80, dimensions.height, 700)
    const depth = clamp(item?.depth, 80, dimensions.depth, 500)
    const color = typeof item?.color === 'string' && /^#[0-9a-f]{6}$/i.test(item.color) ? item.color : '#9aa9b5'
    const anchorWall = ['front', 'back', 'left', 'right'].includes(item?.anchorWall) ? item.anchorWall : 'none'
    const alongWall = clamp(item?.alongWall, -1, 1, 0)
    // The local furniture width runs along a front/back wall. For a side wall,
    // rotate the object 90 degrees: its local depth then runs along the wall.
    const wallRotation = anchorWall === 'left' || anchorWall === 'right' ? 90 : 0
    const rotationY = clamp(item?.rotationY, -360, 360, 0) + wallRotation
    const rotated = Math.abs(Math.sin(rotationY * Math.PI / 180)) > 0.5
    const footprintX = rotated ? depth : width
    const footprintZ = rotated ? width : depth
    let x = clamp(item?.x, -dimensions.width / 2 + footprintX / 2, dimensions.width / 2 - footprintX / 2, 0)
    let z = clamp(item?.z, -dimensions.depth / 2 + footprintZ / 2, dimensions.depth / 2 - footprintZ / 2, 0)
    if (anchorWall === 'back' || anchorWall === 'front') {
      x = alongWall * Math.max(0, dimensions.width / 2 - footprintX / 2 - 60)
      z = anchorWall === 'back' ? -dimensions.depth / 2 + footprintZ / 2 + 60 : dimensions.depth / 2 - footprintZ / 2 - 60
    } else if (anchorWall === 'left' || anchorWall === 'right') {
      z = alongWall * Math.max(0, dimensions.depth / 2 - footprintZ / 2 - 60)
      x = anchorWall === 'left' ? -dimensions.width / 2 + footprintX / 2 + 60 : dimensions.width / 2 - footprintX / 2 - 60
    }
    return [{
      name, kind, width, height, depth, x,
      y: height / 2,
      z,
      rotationY,
      anchorWall, alongWall, color,
      confidence,
    }]
  })
  const openings = Array.isArray(value.openings) ? value.openings.slice(0, 20).map(item => {
    const kind = item?.kind === 'door' ? 'door' : 'window'
    const wall = ['front', 'back', 'left', 'right'].includes(item?.wall) ? item.wall : 'back'
    const axisLength = wall === 'left' || wall === 'right' ? dimensions.depth : dimensions.width
    const openingHeight = clamp(item?.height, 400, dimensions.height, kind === 'door' ? 2050 : 1100)
    return {
      kind, wall,
      width: clamp(item?.width, 400, axisLength, kind === 'door' ? 900 : 1200),
      height: openingHeight,
      sillHeight: clamp(item?.sillHeight, 0, dimensions.height - openingHeight, kind === 'door' ? 0 : 900),
      centerAlongWall: clamp(item?.centerAlongWall, -axisLength / 2, axisLength / 2, 0),
      confidence: clamp(item?.confidence, 0, 1, 0.35),
    }
  }) : []
  return {
    summary: typeof value.summary === 'string' ? value.summary.slice(0, 700) : 'Room photo analysis completed.',
    objects,
    openings,
    notes: Array.isArray(value.notes) ? value.notes.filter(note => typeof note === 'string').slice(0, 8).map(note => note.slice(0, 240)) : [],
  }
}

app.post('/api/reconstruct', async (req, res) => {
  const suppliedKey = req.get('x-openrouter-key')
  if (suppliedKey && suppliedKey.trim().length > 500) return res.status(400).json({ error: 'API key is too long.' })
  const requestApiKey = suppliedKey?.trim() || apiKey
  if (!requestApiKey) return res.status(503).json({ error: 'OpenRouter API key is missing. Add it in ROOMCRAFT API settings or configure OPENROUTER_API_KEY in .env.' })

  const { photos, dimensions, mode } = req.body || {}
  if (!Array.isArray(photos) || photos.length < 1 || photos.length > 10) {
    return res.status(400).json({ error: 'Upload between 1 and 10 room photos.' })
  }
  if (!dimensions || !['width', 'depth', 'height'].every(key => Number.isFinite(Number(dimensions[key])) && Number(dimensions[key]) >= 500)) {
    return res.status(400).json({ error: 'Room dimensions are invalid.' })
  }

  const totalBytes = photos.reduce((sum, photo) => sum + (typeof photo?.dataUrl === 'string' ? Math.ceil(photo.dataUrl.length * 0.75) : 0), 0)
  if (totalBytes > 5 * 1024 * 1024) return res.status(413).json({ error: 'The selected photos are too large. Use fewer or smaller images.' })

  try {
    const photosToAnalyze = photos.map((photo, index) => {
    if (typeof photo?.dataUrl !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo.dataUrl)) {
      throw new Error('Photo ' + (index + 1) + ' has an unsupported image format.')
    }
    return { index: index + 1, name: String(photo.name || ('Photo ' + (index + 1))).slice(0, 100), dataUrl: photo.dataUrl }
  })
  const room = {
    width: Math.min(30000, Number(dimensions.width)),
    depth: Math.min(30000, Number(dimensions.depth)),
    height: Math.min(6000, Number(dimensions.height)),
  }
  const outputMode = ['room', 'complete', 'editable'].includes(mode) ? mode : 'editable'

  async function askOpenRouter(messages, maxTokens) {
    const upstream = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + requestApiKey,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'http://localhost:5173',
        'X-Title': 'ROOMCRAFT',
      },
      body: JSON.stringify({
        model, temperature: 0.1, max_tokens: maxTokens,
        reasoning: { max_tokens: 256, exclude: true },
        response_format: { type: 'json_object' }, messages,
      }),
      signal: AbortSignal.timeout(90000),
    })
    const payload = await upstream.json().catch(() => ({}))
    if (!upstream.ok) throw new Error(String(payload?.error?.message || ('OpenRouter returned HTTP ' + upstream.status)).slice(0, 400))
    const choice = payload?.choices?.[0]
    const providerError = payload?.error || choice?.error
    if (providerError) throw new Error('OpenRouter: ' + String(providerError.message || 'Provider error').slice(0, 350))
    const content = choice?.message?.content
    const textContent = Array.isArray(content)
      ? content.filter(part => part?.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n')
      : content
    if (typeof textContent !== 'string' || !textContent.trim()) {
      throw new Error('Empty AI response (finish_reason: ' + (choice?.finish_reason || 'unknown') + ', model: ' + (payload?.model || model) + ').')
    }
    try {
      return extractJson(textContent)
    } catch (parseError) {
      // Some vision providers occasionally return almost-valid JSON. Ask the same
      // model to repair the syntax without changing the observations or inventing data.
      const repairResponse = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + requestApiKey,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'http://localhost:5173',
          'X-Title': 'ROOMCRAFT JSON repair',
        },
        body: JSON.stringify({
          model, temperature: 0, max_tokens: Math.min(maxTokens, 1800),
          reasoning: { max_tokens: 128, exclude: true },
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: 'Repair the syntax of the supplied JSON. Preserve every value and the exact meaning. Do not add, remove, or infer data. Return only valid JSON.' },
            { role: 'user', content: 'Fix this malformed JSON. Return a valid JSON object only.\n\n' + textContent },
          ],
        }),
        signal: AbortSignal.timeout(60000),
      })
      const repairPayload = await repairResponse.json().catch(() => ({}))
      if (!repairResponse.ok) {
        throw new Error('AI returned malformed JSON and automatic repair failed: ' + String(repairPayload?.error?.message || repairResponse.status).slice(0, 250))
      }
      const repairedContent = repairPayload?.choices?.[0]?.message?.content
      try {
        return extractJson(repairedContent)
      } catch {
        throw new Error('The AI returned malformed JSON twice. Please retry; the model response could not be repaired.')
      }
    }
  }

  // Pass 1: analyze each image independently to preserve view-specific evidence.
  const observations = []
  for (const photo of photosToAnalyze) {
    const viewPrompt = 'Analyze ONLY this single photograph of an interior. This is view ' + photo.index + ' of ' + photosToAnalyze.length + ' of the same room. Do not invent unseen parts and do not produce global world coordinates. Return JSON with: view, cameraView, roomEvidence (array), openings (array of {kind,visualDescription,wallRelation,confidence}), objects (array of {temporaryId,kind,visualDescription,relativePosition,facesToward,touchesWall,partiallyOccluded,confidence}), uncertainties (array). Recognize only directly visible objects. Never infer furniture from room type. Do not treat photo-left as world-left. Prefer fewer reliable observations.'
    const observation = await askOpenRouter([
      { role: 'system', content: 'You are a careful visual observer. Report only evidence visible in the supplied image. Output valid JSON.' },
      { role: 'user', content: [{ type: 'text', text: viewPrompt }, { type: 'image_url', image_url: { url: photo.dataUrl } }] },
    ], 1400)
    observations.push({ photo: photo.index, name: photo.name, ...observation })
  }

  // Pass 2: reconcile observations into one shared room coordinate system.
  const fusionPrompt = 'Build ONE coherent approximate 3D room layout from these independent per-photo observations. All describe the same physical room. Measurements in mm: width=' + room.width + ' along X, depth=' + room.depth + ' along Z, height=' + room.height + '. WORLD: origin at floor center; +X right, +Z front, +Y up; front=+Z, back=-Z, left=-X, right=+X. OBSERVATIONS:\n' + JSON.stringify(observations) + '\nFUSION RULES:\n1. Infer connected walls, corners, room shape and visible openings. Measurements are scale anchors, not proof the room is rectangular.\n2. Match repeated sightings by category, appearance and neighboring objects. Output each physical item ONCE; do not merge two genuinely separate similar chairs.\n3. Reconcile camera-relative descriptions using shared corners, windows, doors and object relationships. Never equate photo-left with world-left. If orientation cannot be established, lower confidence and place conservatively.\n4. Preserve walkways; avoid overlaps. Anchor large furniture to walls only when supported.\n5. Output realistic dimensions and center coordinates in mm; y normally equals height/2 for floor-standing items.\n6. Allowed kinds: bed, sofa, couch, mattress, desk, work_desk, table, dining_table, chair, office_chair, gaming_chair, armchair, wardrobe, closet, cabinet, dresser, cupboard, shelf, bookcase, bookshelf, monitor, screen, computer_monitor, tv, television, nightstand, coffee_table, rug, piano, keyboard, guitar, floor_lamp, lamp, plant, refrigerator, washing_machine, bathtub, toilet, sink. Omit uncertain categories.\n7. Wall anchors: front/back with local width along wall; left/right with local depth along wall and appropriate 90-degree orientation. Use anchorWall and alongWall (-1..1), or none. Set rotationY=0 when using a wall anchor; the server applies the required side-wall rotation.\n8. Openings are architectural, not furniture. Report only if confidently associated with a wall.\n9. Resolve conflicts using stronger multi-view evidence; explain uncertainty in notes.\n10. Output mode ' + outputMode + '. room mode has no furniture; complete only major items; editable up to 24.\nReturn ONLY JSON: {"summary":"...","objects":[{"name":"...","kind":"desk","width":1200,"height":750,"depth":600,"x":0,"y":375,"z":0,"rotationY":0,"anchorWall":"back","alongWall":0,"color":"#9aa9b5","confidence":0.8}],"openings":[{"kind":"window","wall":"back","width":1200,"height":1100,"sillHeight":900,"centerAlongWall":0,"confidence":0.8}],"notes":["..."]}. Short accurate list is better than invented detail.'
  const parsed = await askOpenRouter([
    { role: 'system', content: 'You are a multi-view spatial fusion engine. Reconcile independent observations into one physically plausible room coordinate system. Output valid JSON only.' },
    { role: 'user', content: fusionPrompt },
  ], 4200)
  const analysis = validateAnalysis(parsed, room, outputMode)
  res.json({ analysis, model, photosAnalyzed: observations.length, photoObservations: observations.map(item => ({ photo: item.photo, objectsObserved: Array.isArray(item.objects) ? item.objects.length : 0 })) })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown reconstruction error.'
    res.status(502).json({ error: message.slice(0, 500) })
  }
})


const assistantRequests = new Map()
app.post('/api/assistant/command', async (req, res) => {
  const suppliedKey = req.get('x-openrouter-key')
  if (suppliedKey && suppliedKey.trim().length > 500) return res.status(400).json({ error: 'API key is too long.' })
  const requestApiKey = suppliedKey?.trim() || apiKey
  if (!requestApiKey) return res.status(503).json({ error: 'OpenRouter API key is missing. Add it in ROOMCRAFT API settings or configure OPENROUTER_API_KEY in .env.' })
  const now = Date.now()
  const key = req.ip || 'local'
  const previous = (assistantRequests.get(key) || []).filter(time => now - time < 60_000)
  if (previous.length >= 12) return res.status(429).json({ error: 'Too many AI requests. Please wait a minute.' })
  previous.push(now); assistantRequests.set(key, previous)

  const { message, room, objects, history, selectedId } = req.body || {}
  if (typeof message !== 'string' || !message.trim() || message.length > 2000) return res.status(400).json({ error: 'Enter a command up to 2000 characters.' })
  if (!room || !['width','depth','height'].every(k => Number.isFinite(Number(room[k])) && Number(room[k]) >= 500)) return res.status(400).json({ error: 'Room dimensions are invalid.' })
  if (!Array.isArray(objects) || objects.length > 250) return res.status(400).json({ error: 'Scene data is invalid.' })

  const dimensions = { width: Math.min(30000, Number(room.width)), depth: Math.min(30000, Number(room.depth)), height: Math.min(6000, Number(room.height)) }
  const scene = objects.slice(0, 250).map(o => ({
    id: Number(o.id), name: String(o.name || '').slice(0, 80), type: o.type,
    size: Array.isArray(o.size) ? o.size.slice(0,3).map(Number) : [],
    position: Array.isArray(o.position) ? o.position.slice(0,3).map(Number) : [],
    rotation: Array.isArray(o.rotation) ? o.rotation.slice(0,3).map(Number) : [],
    selected: Number(o.id) === Number(selectedId),
  }))
  const systemPrompt = `You are ROOMCRAFT, an assistant that edits a real 3D interior scene. You must return ONLY a valid JSON object with this schema:
{"reply":"short natural-language answer in the user's language","operations":[...]}
Supported operations:
1) Create one or more objects: {"action":"create","object":{"name":"Chair seat","type":"box","size":[450,60,450],"position":[0,450,0],"rotation":[0,0,0],"color":"#9b7958"}}
2) Update an existing object by its exact numeric id: {"action":"update","id":12,"position":[100,0,200],"rotation":[0,1.57,0],"size":[...],"color":"#hex"}
3) Delete an existing object: {"action":"delete","id":12}
All dimensions, positions and sizes are MILLIMETERS. Rotation is RADIANS. World axes: +X is right, -X left; +Z is toward the front/entrance, -Z back; +Y up. Room origin is floor center. A floor-standing object's position Y is its CENTER, usually size[1]/2. Room bounds X +/- ${dimensions.width/2}, Z +/- ${dimensions.depth/2}; floor Y=0, ceiling Y=${dimensions.height}.
Current room: ${JSON.stringify(dimensions)}
Current scene objects (selected=true means the currently selected item): ${JSON.stringify(scene)}
Rules:
- Understand natural language in Russian or English.
- Understand that furniture is a CONSTRUCTION, not one primitive. For a wardrobe create a complete editable assembly: left/right side panels, top, bottom, back panel when appropriate, internal vertical partitions, shelves, hanging rail and doors/drawers only when requested or clearly implied. For a desk/table create a top and separate legs/supports; for a chair create seat, backrest and legs; for a bed create frame, headboard and mattress as separate parts.
- Create every physical component as its own create operation using only box, cylinder or sphere. Use up to 40 components for one complex furniture item and up to 80 operations total. Do not output a single oversized box as a substitute for detailed furniture.
- Use real-world plausible dimensions in millimeters. Default board thickness is 18 mm for ordinary cabinet furniture, 16 mm for thin backs, and 25–30 mm for substantial tops unless the user specifies otherwise. Keep all components aligned, connected and non-intersecting except where a real join/overlap is required.
- Give every part a precise, human-readable name that includes the furniture name and component, e.g. "Wardrobe — left side", "Wardrobe — middle partition", "Wardrobe — shelf 1". Keep all parts of one piece of furniture together spatially. Use consistent colors across related components.
- For wardrobes/cabinets, calculate internal clear dimensions after subtracting side panels and partitions. Shelves must fit between inner side faces; vertical partitions must sit between top and bottom panels; rails must be inside the compartment and oriented along its width. Place the back panel at the rear face. Doors are separate parts at the front face.
- When the user asks to add, remove or move a part of existing furniture, inspect the current scene list and identify the exact target by its name and spatial cluster. Preserve all unrelated parts. For "add a divider/partition/shelf/drawer to [furniture]", create only the requested new components and place them inside that furniture's existing dimensions; do not rebuild or duplicate the whole furniture. For changing a compartment, update only the affected existing component IDs and create/delete only what is needed.
- You may update existing objects by exact numeric ID. Never invent IDs. Use the current scene data to calculate dimensions and positions. If multiple similar furniture items make the target ambiguous, ask a short question and return no operations.
- Respect explicit dimensions and units. Convert cm to mm and m to mm. If dimensions are omitted for a new furniture item, use sensible furniture defaults and state the assumed overall dimensions in the reply.
- If the user specifies coordinates, obey them. For relative placement, calculate from the referenced object's position and size. If the reference is missing or ambiguous, ask a short question and make NO changes.
- Avoid collisions with unrelated objects and keep parts within room bounds. Furniture components may touch or overlap slightly at joints, but should not float apart. If a request is impossible or ambiguous, ask a clarification and return an empty operations array.
- Never claim that an action was completed unless the corresponding operations are returned. Limit output to 80 total operations. Return valid JSON only, no markdown.`
  try {
    const upstream = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + requestApiKey, 'Content-Type': 'application/json', 'HTTP-Referer': 'http://localhost:5173', 'X-Title': 'ROOMCRAFT AI Assistant' },
      body: JSON.stringify({
        model, temperature: 0.12, max_tokens: 6000,
        reasoning: { max_tokens: 256, exclude: true },
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          ...(Array.isArray(history) ? history.slice(-8).filter(item => ['user','assistant'].includes(item?.role) && typeof item?.content === 'string').map(item => ({ role:item.role, content:item.content.slice(0,2000) })) : []),
          { role: 'user', content: message.trim() },
        ],
      }),
      signal: AbortSignal.timeout(90000),
    })
    const payload = await upstream.json().catch(() => ({}))
    if (!upstream.ok) throw new Error(String(payload?.error?.message || ('OpenRouter returned HTTP ' + upstream.status)).slice(0, 350))
    const content = payload?.choices?.[0]?.message?.content
    const parsed = extractJson(content)
    if (!parsed || typeof parsed.reply !== 'string' || !Array.isArray(parsed.operations)) throw new Error('The AI response has an unexpected structure.')
    const allowedIds = new Set(scene.map(o => o.id).filter(Number.isInteger))
    const clamp = (n, min, max, fallback) => Number.isFinite(Number(n)) ? Math.min(max, Math.max(min, Number(n))) : fallback
    const operations = parsed.operations.slice(0, 80).flatMap(op => {
      if (op?.action === 'create' && op.object && ['box','sphere','cylinder'].includes(op.object.type)) {
        const item = op.object
        const size = Array.isArray(item.size) ? [
          clamp(item.size[0], 10, dimensions.width, Math.min(300, dimensions.width)),
          clamp(item.size[1], 10, dimensions.height, Math.min(300, dimensions.height)),
          clamp(item.size[2], 10, dimensions.depth, Math.min(300, dimensions.depth)),
        ] : [300,300,300]
        const position = Array.isArray(item.position) ? [0,1,2].map(i => clamp(item.position[i], i===1 ? size[1]/2 : i===0 ? -dimensions.width/2+size[0]/2 : -dimensions.depth/2+size[2]/2, i===1 ? dimensions.height-size[1]/2 : i===0 ? dimensions.width/2-size[0]/2 : dimensions.depth/2-size[2]/2, i===1 ? size[1]/2 : 0)) : [0,size[1]/2,0]
        const rotation = Array.isArray(item.rotation) ? [0,1,2].map(i => clamp(item.rotation[i], -Math.PI*4, Math.PI*4, 0)) : [0,0,0]
        return [{ action:'create', object:{ name: typeof item.name==='string' ? item.name.slice(0,80) : 'AI object', type:item.type, size, position, rotation, color:typeof item.color==='string' && /^#[0-9a-f]{6}$/i.test(item.color) ? item.color : '#b99a78' } }]
      }
      if (op?.action === 'update' && allowedIds.has(Number(op.id))) {
        const current = scene.find(item => item.id === Number(op.id))
        const clean = { action:'update', id:Number(op.id) }
        const requestedSize = Array.isArray(op.size) && op.size.length===3 && op.size.every(n=>Number.isFinite(n)&&n>=10)
          ? [clamp(op.size[0],10,dimensions.width,current?.size[0]||300),clamp(op.size[1],10,dimensions.height,current?.size[1]||300),clamp(op.size[2],10,dimensions.depth,current?.size[2]||300)]
          : current?.size || [300,300,300]
        if (Array.isArray(op.position) && op.position.length===3 && op.position.every(Number.isFinite)) clean.position = [
          clamp(op.position[0],-dimensions.width/2+requestedSize[0]/2,dimensions.width/2-requestedSize[0]/2,current?.position[0]||0),
          clamp(op.position[1],requestedSize[1]/2,dimensions.height-requestedSize[1]/2,current?.position[1]||requestedSize[1]/2),
          clamp(op.position[2],-dimensions.depth/2+requestedSize[2]/2,dimensions.depth/2-requestedSize[2]/2,current?.position[2]||0),
        ]
        if (Array.isArray(op.rotation) && op.rotation.length===3 && op.rotation.every(Number.isFinite)) clean.rotation = op.rotation.map(n=>clamp(n,-Math.PI*4,Math.PI*4,0))
        if (Array.isArray(op.size) && op.size.length===3 && op.size.every(n=>Number.isFinite(n)&&n>=10)) clean.size = requestedSize
        if (typeof op.color==='string' && /^#[0-9a-f]{6}$/i.test(op.color)) clean.color = op.color
        return Object.keys(clean).length>2 ? [clean] : []
      }
      if (op?.action === 'delete' && allowedIds.has(Number(op.id))) return [{ action:'delete', id:Number(op.id) }]
      return []
    })
    res.json({ reply: parsed.reply.slice(0, 1200), operations, model })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown AI assistant error.'
    res.status(502).json({ error: message.slice(0, 500) })
  }
})

app.listen(port, '127.0.0.1', () => {
  console.log(`ROOMCRAFT AI API listening on http://127.0.0.1:${port}`)
  console.log(`OpenRouter model: ${model}`)
})
