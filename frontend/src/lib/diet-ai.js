// Meal estimation and the daily advice line, called straight from the phone with the same
// provider, model and key the Coach was set up with (Settings → AI Coach). The key comes out
// of secure storage for the one request and is never stored anywhere else; the photo goes
// only to that provider, compressed, and nowhere else. Providers that speak the Chat
// Completions shape are called directly; the rest get a plain refusal naming the fix.
import { HTTP_PROVIDERS, baseUrlFor, phoneMayCall } from '../../../api/coach/core/providers.js'
import { nativeFetch } from './capacitor-fetch.js'
import { getApiKey } from './coach-secrets.js'
import { loadCoachDevice } from './coach-device.js'
import { t } from './i18n.js'

// Providers this module can call in the Chat Completions shape.
const SHAPE = ['openai', 'deepseek', 'zhipu', 'compatible', 'openrouter', 'minimax']

/** Whether the configured provider/model can look at a photo: true, false, or 'model'. */
export function visionOf(provider, model) {
  const meta = HTTP_PROVIDERS[provider]
  if (!meta) return false
  if (meta.vision === true || meta.vision === false) return meta.vision
  // A compatible endpoint serves whatever it serves; the model name is the only hint.
  return /vision|vl|4v|multimodal|omni/i.test(String(model || '')) ? true : 'model'
}

async function settings() {
  const d = await loadCoachDevice()
  if (!d || d.mode !== 'byok' || !d.provider) return null
  const key = await getApiKey()
  const base = baseUrlFor(d.provider, { providerOptions: d.baseUrl ? { [d.provider]: { baseUrl: d.baseUrl } } : {} })
  return { provider: d.provider, model: d.model || HTTP_PROVIDERS[d.provider]?.defaultModel || '', base, key }
}

export async function dietAiReady() {
  const s = await settings()
  return s ? { provider: s.provider, model: s.model, vision: visionOf(s.provider, s.model) } : null
}

async function chat(messages, { json = false } = {}) {
  const s = await settings()
  if (!s) throw new Error(t('Set up the AI Coach first (Settings → AI Coach), then this can use the same provider and key.'))
  if (!SHAPE.includes(s.provider)) {
    throw new Error(t('Meal estimation needs an OpenAI-shaped provider. The Zhipu GLM free vision preset or a custom endpoint works; switch in Settings → AI Coach.'))
  }
  if (!s.model) throw new Error(t('No model is chosen for the Coach yet. Pick one in Settings → AI Coach.'))
  const url = s.base.replace(/\/+$/, '') + (s.base.endsWith('/v1') || s.base.includes('/v4') ? '/chat/completions' : '/v1/chat/completions')
  if (!phoneMayCall(url)) throw new Error(t('Plain http:// only works for an address on your home network. Anything on the internet needs https://.'))
  const res = await nativeFetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(s.key ? { authorization: 'Bearer ' + s.key } : {}) },
    body: JSON.stringify({
      model: s.model, messages, temperature: 0.2,
      ...(json ? { response_format: { type: 'json_object' } } : {})
    })
  })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error((body?.error?.message || t('The provider refused the request ({0}).', res.status)).slice(0, 300))
  const text = body?.choices?.[0]?.message?.content
  if (typeof text !== 'string' || !text.trim()) throw new Error(t('The provider sent back nothing usable.'))
  return text
}

const ESTIMATE_PROMPT = `You estimate the nutrition of one meal. Reply with ONLY a JSON object, no other text:
{"name":"short meal name in the user's language","kcal":number,"protein":grams,"carbs":grams,"fat":grams,"grams":estimated total weight,"note":"one short line on what you assumed"}
Estimate for the portion described or shown, not per 100 g. Be realistic for home cooking with oil.`

function parseEstimate(text) {
  const m = String(text).match(/\{[\s\S]*\}/)
  if (!m) throw new Error(t('The estimate came back unreadable. Try again, or log the meal by hand.'))
  let o
  try { o = JSON.parse(m[0]) } catch { throw new Error(t('The estimate came back unreadable. Try again, or log the meal by hand.')) }
  const kcal = Number(o.kcal)
  if (!o.name || !Number.isFinite(kcal) || kcal < 0 || kcal > 10000) {
    throw new Error(t('The estimate came back unreadable. Try again, or log the meal by hand.'))
  }
  return {
    name: String(o.name).slice(0, 80), kcal: Math.round(kcal),
    protein: Math.max(0, Number(o.protein) || 0), carbs: Math.max(0, Number(o.carbs) || 0),
    fat: Math.max(0, Number(o.fat) || 0),
    ...(Number(o.grams) > 0 ? { grams: Math.round(Number(o.grams)) } : {}),
    ...(o.note ? { note: String(o.note).slice(0, 200) } : {})
  }
}

/** Estimates a meal from a text description, a photo data URL, or both. */
export async function estimateMeal({ text = '', imageDataUrl = null } = {}) {
  const s = await settings()
  if (imageDataUrl && s && visionOf(s.provider, s.model) === false) {
    throw new Error(t('This provider cannot look at photos. The Zhipu GLM free vision preset can; switch in Settings → AI Coach, or describe the meal in words.'))
  }
  const content = [{ type: 'text', text: ESTIMATE_PROMPT + '\n\nMeal: ' + (text || '(see photo)') }]
  if (imageDataUrl) content.push({ type: 'image_url', image_url: { url: imageDataUrl } })
  return parseEstimate(await chat([{ role: 'user', content }], { json: !imageDataUrl }))
}

/** One short daily advice line from today's numbers. `context` is a plain summary string. */
export async function dailyAdvice(context) {
  const text = await chat([
    { role: 'system', content: 'You are a practical nutrition and training coach. Reply in the language of the summary, two to four short sentences, concrete numbers from the summary only, no medical diagnosis.' },
    { role: 'user', content: 'Today so far:\n' + context + '\n\nGive today\'s advice: what to eat next, protein, and training.' }
  ])
  return text.trim().slice(0, 800)
}

/** Reads a picked photo file down to a JPEG data URL no wider than 1024 px. */
export async function photoToDataUrl(file) {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bmp.width * scale))
  canvas.height = Math.max(1, Math.round(bmp.height * scale))
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.82)
}
