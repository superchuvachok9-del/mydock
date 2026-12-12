import 'dotenv/config'
import express from 'express'

const app = express()
const port = Number(process.env.PORT || 3001)
const apiKey = process.env.OPENROUTER_API_KEY
const model = process.env.OPENROUTER_MODEL || 'google/gemma-4-26b-a4b-it:free'

app.disable('x-powered-by')
app.use(express.json({ limit: '8mb' }))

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
    const rotationY = clamp(item?.rotationY, -360, 360, wallRotation) + wallRotation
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

  const imageParts = []
  for (const photo of photos) {
    if (typeof photo?.dataUrl !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo.dataUrl)) {
      return res.status(400).json({ error: 'One of the uploaded images has an unsupported format.' })
    }
    imageParts.push({ type: 'image_url', image_url: { url: photo.dataUrl } })
  }

  const room = {
    width: Math.min(30000, Number(dimensions.width)),
    depth: Math.min(30000, Number(dimensions.depth)),
    height: Math.min(6000, Number(dimensions.height)),
  }
  const outputMode = ['room', 'complete', 'editable'].includes(mode) ? mode : 'editable'
  const prompt = `You are reconstructing a coherent 3D SPACE, not describing separate pictures. Analyze every uploaded image as another view of the SAME physical room. First infer one consistent room layout, then place objects into that shared layout. Never treat each photo as a separate room.
USER MEASUREMENTS (authoritative, millimeters): width=${room.width} along X, depth=${room.depth} along Z, height=${room.height} along Y.
WORLD COORDINATES: floor center is (0,0,0); +X right, +Z toward the viewer/front, +Y up. The front wall is +Z, back wall is -Z. left/right walls are -X/+X. Object x/y/z are center coordinates; rotationY is degrees.
SPATIAL REASONING RULES:
1. Establish the room envelope before identifying furniture: infer room type and whether the visible footprint is rectangular, square, narrow or irregular; identify the four connected wall planes, floor, ceiling height, corners and visible openings. The entered width/depth/height are scale anchors, NOT proof that the room is rectangular. If the photo suggests an irregular footprint, explain uncertainty in notes rather than inventing corners.
2. Use cross-view consistency. The same bed, sofa, table, TV, window or door seen in multiple photos is ONE object. Never duplicate it because it appears in another image.
3. Identify only clearly visible, meaningful furniture. Prefer 3–12 major objects over many speculative small items. Never invent objects in occluded areas. CRITICAL VISUAL EVIDENCE RULE: do not infer a bed, sofa, table, wardrobe, chair or any other category from room type or expectation. Name an object only when its visible shape supports that exact category. If uncertain, omit it. Never use generic kind='furniture'.
4. Infer relationships: which wall a large object touches/faces, which objects are beside/in front of others, and whether it sits on the floor. Use these relationships to derive coordinates. If an object is clearly against a wall, set anchorWall to that wall and alongWall from -1 (one end) to +1 (other end), where 0 is the wall center. For front/back walls, object local width runs along the wall. For left/right walls, object local depth runs along the wall and the object must be rotated 90 degrees. Do not reuse the same alongWall coordinate for different objects that visibly occupy different positions. If not clearly against a wall, use anchorWall="none" and estimate x/z conservatively.
5. Every object must fit completely inside the room after accounting for its rotated footprint. Estimate plausible real-world dimensions; avoid implausible scale. Do not place furniture at the room center by default. Large wardrobes, desks and cabinets should usually be wall-aligned when visually supported. Keep walkways and visible gaps between separate pieces of furniture; do not overlap their footprints. y is the object's center and should normally equal height/2 for floor-standing furniture.
6. Do not infer a wall location from a single perspective cue if uncertain. Lower confidence and explain uncertainty in notes. Do not force all objects against walls.
7. Do not report the same furniture twice under different names. Do not split a bed into mattress/frame/pillows or a sofa into cushions. Use only these canonical kind values when applicable: bed, sofa, couch, desk, work_desk, table, dining_table, chair, office_chair, gaming_chair, armchair, wardrobe, closet, cabinet, dresser, shelf, bookcase, monitor, tv, nightstand, coffee_table, rug, piano, keyboard, guitar, floor_lamp, lamp, plant. For other items use notes rather than guessing a category.
8. Doors/windows are architectural openings, not furniture. Report them only when visibly supported. Wall names use the coordinate system above. centerAlongWall is millimeters along X for front/back walls and along Z for left/right walls.
Output mode: ${outputMode}. room mode returns no furniture; complete returns only major furniture; editable returns clearly visible furniture, maximum 24 objects.
Return ONLY valid JSON. No markdown, no prose outside JSON:
{
 "summary":"room type, overall layout and visible spatial relationships",
 "objects":[{"name":"Bed","kind":"bed","width":1600,"height":550,"depth":2000,"x":-700,"y":275,"z":-500,"rotationY":0,"anchorWall":"back","alongWall":-0.25,"color":"#9b8067","confidence":0.8}],
 "openings":[{"kind":"window","wall":"back","width":1200,"height":1100,"sillHeight":900,"centerAlongWall":0,"confidence":0.7}],
 "notes":["uncertain geometry, hidden areas, or assumptions"]
}
Use numeric confidence from 0 to 1. Confidence must reflect direct visual evidence, not certainty of the language model. Only return objects with confidence >= 0.48. Prioritize a physically coherent layout over listing every visible item. A short correct list is better than a long hallucinated list.`

  try {
    const upstream = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'http://localhost:5173',
        'X-Title': 'ROOMCRAFT',
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 8000,
        reasoning: { max_tokens: 512, exclude: true },
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: 'You are a spatial reconstruction system for interior rooms. Build one consistent shared 3D layout across all views. Never claim inferred measurements are exact. Follow the JSON schema and spatial constraints strictly.' },
          { role: 'user', content: [{ type: 'text', text: prompt }, ...imageParts] },
        ],
      }),
      signal: AbortSignal.timeout(90_000),
    })

    const payload = await upstream.json().catch(() => ({}))
    if (!upstream.ok) {
      const message = payload?.error?.message || `OpenRouter returned HTTP ${upstream.status}.`
      return res.status(upstream.status === 429 ? 429 : 502).json({ error: String(message).slice(0, 500) })
    }

    const choice = payload?.choices?.[0]
    const providerError = payload?.error || choice?.error
    if (providerError) {
      const message = providerError.message || 'The model provider failed while generating the response.'
      return res.status(502).json({ error: `OpenRouter: ${String(message).slice(0, 400)}` })
    }

    const content = choice?.message?.content
    if (typeof content !== 'string' || !content.trim()) {
      const finishReason = choice?.finish_reason || 'unknown'
      const reasoningTokens = payload?.usage?.completion_tokens_details?.reasoning_tokens
      const details = reasoningTokens ? ` Reasoning tokens: ${reasoningTokens}.` : ''
      const hint = finishReason === 'length'
        ? ' The model exhausted its token limit before producing the JSON result.'
        : ' The provider may be warming up or returned an incomplete generation.'
      return res.status(502).json({ error: `The AI provider returned an empty response (finish_reason: ${finishReason}).${details}${hint} Please retry in 30–60 seconds.` })
    }
    const parsed = extractJson(content)
    const analysis = validateAnalysis(parsed, room, outputMode)
    res.json({ analysis, model })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown reconstruction error.'
    res.status(502).json({ error: message.slice(0, 500) })
  }
})

app.listen(port, '127.0.0.1', () => {
  console.log(`ROOMCRAFT AI API listening on http://127.0.0.1:${port}`)
  console.log(`OpenRouter model: ${model}`)
})
