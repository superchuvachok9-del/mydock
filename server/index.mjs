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
  const objects = (outputMode === 'room' ? [] : value.objects.slice(0, 60)).map((item, index) => {
    const width = clamp(item?.width, 80, dimensions.width, 600)
    const height = clamp(item?.height, 80, dimensions.height, 700)
    const depth = clamp(item?.depth, 80, dimensions.depth, 500)
    const color = typeof item?.color === 'string' && /^#[0-9a-f]{6}$/i.test(item.color) ? item.color : '#9aa9b5'
    return {
      name: typeof item?.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 80) : `Object ${index + 1}`,
      kind: typeof item?.kind === 'string' ? item.kind.slice(0, 40) : 'furniture',
      width, height, depth,
      x: clamp(item?.x, -dimensions.width / 2, dimensions.width / 2, 0),
      y: clamp(item?.y, height / 2, dimensions.height - height / 2, height / 2),
      z: clamp(item?.z, -dimensions.depth / 2, dimensions.depth / 2, 0),
      rotationY: clamp(item?.rotationY, -360, 360, 0),
      color,
      confidence: clamp(item?.confidence, 0, 1, 0.35),
    }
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
  const prompt = `Analyze the uploaded photos of ONE real room and create a practical approximate 3D layout for a room editor.
The user supplied room dimensions in millimeters: width=${room.width}, depth=${room.depth}, height=${room.height}. Treat these measurements as authoritative. Do not invent exact measurements from perspective. Estimate furniture dimensions and locations visually, and clearly mark uncertainty through confidence values.
Coordinate system: origin is the center of the floor; +X is right, +Z points toward the camera/front, +Y is up. All dimensions and positions are millimeters. Every object's x/y/z is its CENTER position. rotationY is degrees.
Output mode: ${outputMode}.
- room: return an empty objects array.
- complete: identify the main large furniture only.
- editable: identify visible furniture and major freestanding objects as separate objects. Do not split one object into tiny components.
Do not include walls, floor, ceiling, doors or windows in objects; report doors/windows in openings instead. Do not hallucinate objects hidden from view. If multiple photos show the same object, include it only once. Keep all objects inside the room bounds. For each object, estimate a simple box footprint suitable as an editable placeholder, not a photorealistic mesh.
Return ONLY valid JSON with this shape:
{
 "summary":"short room description",
 "objects":[{"name":"Bed","kind":"bed","width":1600,"height":550,"depth":2000,"x":-700,"y":275,"z":-500,"rotationY":0,"color":"#9b8067","confidence":0.8}],
 "openings":[{"kind":"window","wall":"back","width":1200,"height":1100,"sillHeight":900,"centerAlongWall":0,"confidence":0.7}],
 "notes":["uncertain details or assumptions"]
}
Confidence must be a number from 0 to 1. Use conservative estimates. If a detail cannot be determined, explain it in notes.`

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
          { role: 'system', content: 'You are a careful interior-scene vision assistant. Never claim measurements are exact when inferred from photos. Follow the requested JSON structure.' },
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
