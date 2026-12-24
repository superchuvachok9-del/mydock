import express from 'express'
const router = express.Router()
let lastRequest = 0

router.post('/object', async (req, res) => {
  const { prompt, image } = req.body || {}
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1500) {
    return res.status(400).json({ error: 'Enter a short object description.' })
  }
  if (image && (typeof image !== 'string' || image.length > 3000000 || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image))) {
    return res.status(400).json({ error: 'Invalid image.' })
  }

  const key = process.env.OPENROUTER_API_KEY
  if (!key) return res.status(503).json({ error: 'OpenRouter is not configured.' })
  if (Date.now() - lastRequest < 3000) return res.status(429).json({ error: 'Please wait before retrying.' })
  lastRequest = Date.now()

  const preferredModel = (image ? process.env.OPENROUTER_VISION_MODEL : process.env.OPENROUTER_TEXT_MODEL)
    || process.env.OPENROUTER_MODEL
    || 'google/gemma-4-26b-a4b-it:free'
  // Try the configured free model first, then OpenRouter's free-model router.
  const models = [...new Set([preferredModel, 'openrouter/free'])]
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

      const raw = payload.choices?.[0]?.message?.content
      if (typeof raw !== 'string' || !raw.trim()) {
        failures.push(model + ': empty AI response')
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
      ? 'Free AI models did not respond in time. Try a smaller/clearer photo or retry. ' + details
      : 'All free AI model attempts failed. ' + details
  })
})

export default router
