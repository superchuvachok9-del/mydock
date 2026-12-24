import 'dotenv/config'
import express from 'express'
import objectRoute from './objectRoute.mjs'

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
  if (!apiKey) return res.status(503).json({ error: 'OpenRouter API key is not configured. Add it to the .env file and restart ROOMCRAFT.' })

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
        Authorization: 'Bearer ' + apiKey,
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
    if (typeof content !== 'string' || !content.trim()) throw new Error('Empty AI response (finish_reason: ' + (choice?.finish_reason || 'unknown') + ').')
    try {
      return extractJson(content)
    } catch (parseError) {
      // Some vision providers occasionally return almost-valid JSON. Ask the same
      // model to repair the syntax without changing the observations or inventing data.
      const repairResponse = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + apiKey,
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
            { role: 'user', content: 'Fix this malformed JSON. Return a valid JSON object only.\\n\\n' + content },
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

app.listen(port, '127.0.0.1', () => {
  console.log(`ROOMCRAFT AI API listening on http://127.0.0.1:${port}`)
  console.log(`OpenRouter model: ${model}`)
})
