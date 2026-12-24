import express from 'express'
const router = express.Router()
let lastRequest = 0
let modelsCache = { at: 0, items: [] }

function getRequestKey(req) {
  const suppliedKey = req.get('x-openrouter-key')
  if (typeof suppliedKey === 'string' && suppliedKey.trim()) {
    if (suppliedKey.trim().length > 500) return { error: 'API key is too long.' }
    return { key: suppliedKey.trim(), source: 'browser' }
  }
  return { key: process.env.OPENROUTER_API_KEY, source: 'server' }
}

router.get('/key-check', async (req, res) => {
  const resolved = getRequestKey(req)
  if (resolved.error) return res.status(400).json({ error: resolved.error })
  if (!resolved.key) return res.status(503).json({ error: 'No OpenRouter API key found. Paste your key or configure OPENROUTER_API_KEY on the server.' })
  try {
    const response = await fetch('https://openrouter.ai/api/v1/key', {
      headers: { Authorization: 'Bearer ' + resolved.key },
      signal: AbortSignal.timeout(15000),
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) return res.status(response.status === 401 ? 401 : 502).json({ error: String(payload.error?.message || 'OpenRouter rejected the API key.') })
    const info = payload.data || {}
    return res.json({ ok: true, source: resolved.source, label: info.label || null, limit: info.limit ?? null, usage: info.usage ?? null })
  } catch (error) {
    return res.status(502).json({ error: String(error?.message || 'Could not reach OpenRouter.').slice(0, 250) })
  }
})

router.get('/models', async (req, res) => {
  const resolved = getRequestKey(req)
  if (resolved.error) return res.status(400).json({ error: resolved.error })
  const key = resolved.key
  if (!key) return res.status(503).json({ error: 'OpenRouter is not configured.' })
  // Do not share a cached model list between different user API keys.
  try {
    const response = await fetch('https://openrouter.ai/api/v1/models', {
      headers: { Authorization: 'Bearer ' + key },
      signal: AbortSignal.timeout(20000),
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) return res.status(502).json({ error: String(payload.error?.message || 'Could not load OpenRouter models.') })
    const models = (Array.isArray(payload.data) ? payload.data : [])
      .filter(item => item?.id && (
        String(item.id).endsWith(':free') ||
        (Number(item.pricing?.prompt) === 0 && Number(item.pricing?.completion) === 0)
      ))
      .map(item => ({
        id: String(item.id),
        name: String(item.name || item.id),
        contextLength: Number(item.context_length) || null,
        modalities: Array.isArray(item.architecture?.input_modalities) ? item.architecture.input_modalities : [],
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
    modelsCache = { at: Date.now(), items: models }
    res.json({ models })
  } catch (error) {
    res.status(502).json({ error: String(error?.message || 'Could not load OpenRouter models.').slice(0, 250) })
  }
})

router.post('/object', async (req, res) => {
  const { prompt, image, model: requestedModel } = req.body || {}
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1500) {
    return res.status(400).json({ error: 'Enter a short object description.' })
  }
  if (image && (typeof image !== 'string' || image.length > 3000000 || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image))) {
    return res.status(400).json({ error: 'Invalid image.' })
  }

  const resolved = getRequestKey(req)
  if (resolved.error) return res.status(400).json({ error: resolved.error })
  const key = resolved.key
  if (!key) return res.status(503).json({ error: 'Add your OpenRouter API key in the API tab or configure OPENROUTER_API_KEY on the server.' })
  if (Date.now() - lastRequest < 3000) return res.status(429).json({ error: 'Please wait before retrying.' })
  lastRequest = Date.now()

  const preferredModel = (image ? process.env.OPENROUTER_VISION_MODEL : process.env.OPENROUTER_TEXT_MODEL)
    || process.env.OPENROUTER_MODEL
    || 'google/gemma-4-26b-a4b-it:free'
  // An explicitly selected model is used alone, so the result tells the user exactly whether it works.
  const models = typeof requestedModel === 'string' && requestedModel.trim()
    ? [requestedModel.trim().slice(0, 180)]
    : [...new Set([preferredModel, 'openrouter/free'])]
  const system = 'Describe ONE furniture object for a parametric 3D editor. Ignore other objects. Follow user description and photo. Return ONLY compact JSON: {"category":"chair|table|wardrobe|bookcase|nightstand","name":"short name","width":480,"depth":520,"height":880,"color":"#a77b51","style":"standard|child|slatted|solid","shelves":3,"doors":2}. Choose ONE category and ONE style. Dimensions in millimeters, realistic real-world furniture dimensions. If unsupported return {"category":"unsupported"}. No explanation.'

  const failures = []
  for (const model of models) {
    try {
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 600,
          reasoning: { max_tokens: 128, exclude: true },
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: image
              ? [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: image } }]
              : prompt }
          ]
        }),
        signal: AbortSignal.timeout(60000)
      })

      const payload = await response.json().catch(() => ({}))
      if (!response.ok || payload.error) {
        const message = String(payload.error?.message || 'OpenRouter error ' + response.status).slice(0, 180)
        failures.push(model + ': ' + message)
        continue
      }

      const message = payload.choices?.[0]?.message
      const raw = Array.isArray(message?.content)
        ? message.content.filter(part => part?.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\\n')
        : message?.content
      if (typeof raw !== 'string' || !raw.trim()) {
        failures.push(model + ': empty AI response (finish_reason: ' + (payload.choices?.[0]?.finish_reason || 'unknown') + ')')
        continue
      }

      const start = raw.indexOf('{')
      const end = raw.lastIndexOf('}')
      if (start < 0 || end <= start) {
        failures.push(model + ': invalid JSON response')
        continue
      }

      let spec
      try {
        spec = JSON.parse(raw.slice(start, end + 1))
      } catch {
        failures.push(model + ': malformed JSON response')
        continue
      }
      if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
        failures.push(model + ': invalid object description')
        continue
      }

      return res.json({ spec, model: payload.model || model, usage: payload.usage || null })
    } catch (error) {
      const message = error?.name === 'TimeoutError' || error?.name === 'AbortError'
        ? 'request timed out after 60 seconds'
        : String(error?.message || 'request failed').slice(0, 180)
      failures.push(model + ': ' + message)
    }
  }

  const timedOut = failures.some(item => item.includes('timed out'))
  const details = failures.join(' | ').slice(0, 350)
  return res.status(502).json({
    error: timedOut
      ? 'Selected/free AI model did not respond in time. Try another model or retry. ' + details
      : 'AI model request failed. ' + details
  })
})

export default router
