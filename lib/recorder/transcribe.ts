// Speech to text for the call recorder. Server only.
//
// Either provider works; Deepgram wins when both keys are set.
//   DEEPGRAM_API_KEY: Nova-3, about $0.0043 a minute, with $200 of free
//     credit on a new account (several hundred hours of calls).
//   OPENAI_API_KEY: gpt-transcribe, about $0.0045 a minute.
// Only pieces with speech in them are sent (the browser skips silent ones),
// so a one-hour call with both sides talking half the time costs about $0.26.

const OPENAI_API = process.env.OPENAI_API_URL || 'https://api.openai.com/v1'
const DEEPGRAM_API = process.env.DEEPGRAM_API_URL || 'https://api.deepgram.com/v1'
export const TRANSCRIBE_MODEL = process.env.OPENAI_TRANSCRIBE_MODEL || 'gpt-transcribe'
const DEEPGRAM_MODEL = process.env.DEEPGRAM_MODEL || 'nova-3'

export const NOT_CONFIGURED_MESSAGE =
  'Call transcription is not set up yet. Add DEEPGRAM_API_KEY (or OPENAI_API_KEY) in Vercel.'

export class TranscriptionNotConfiguredError extends Error {
  constructor() {
    super(NOT_CONFIGURED_MESSAGE)
  }
}

export function transcriptionConfigured(): boolean {
  return !!(process.env.DEEPGRAM_API_KEY || process.env.OPENAI_API_KEY)
}

async function withRetries(run: () => Promise<Response>, label: string): Promise<Response> {
  let lastError: Error | null = null
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = await run()
    if (res.ok) return res
    const detail = (await res.json().catch(() => ({}))) as { error?: { message?: string } | string; err_msg?: string }
    const message = typeof detail.error === 'string' ? detail.error : detail.error?.message ?? detail.err_msg
    lastError =
      res.status === 401 || res.status === 403
        ? new Error(`The speech-to-text key was rejected (${label} ${res.status}). Check it in Vercel and redeploy.`)
        : new Error(`${label} ${res.status}: ${message ?? res.statusText}`)
    // Retry only what can pass on a second go: rate limits and server errors.
    if (res.status !== 429 && res.status < 500) break
    await new Promise((r) => setTimeout(r, 800 * (attempt + 1)))
  }
  throw lastError ?? new Error(`${label} failed`)
}

async function transcribeDeepgram(key: string, audio: Blob, keyterms: string[]): Promise<string> {
  const params = new URLSearchParams({ model: DEEPGRAM_MODEL, smart_format: 'true', language: 'en-GB' })
  for (const term of keyterms.slice(0, 20)) params.append('keyterm', term)
  const body = await audio.arrayBuffer()
  const res = await withRetries(
    () =>
      fetch(`${DEEPGRAM_API}/listen?${params}`, {
        method: 'POST',
        headers: { Authorization: `Token ${key}`, 'Content-Type': audio.type || 'audio/webm' },
        body,
        cache: 'no-store',
      }),
    'Transcription'
  )
  const json = (await res.json()) as {
    results?: { channels?: { alternatives?: { transcript?: string }[] }[] }
  }
  return (json.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? '').trim()
}

/** Words from the call's title worth listening out for: names, brands. */
function keytermsFrom(prompt: string | undefined): string[] {
  return [...new Set((prompt ?? '').match(/\b[A-Z][\w&'-]{2,}\b/g) ?? [])].filter(
    (w) => !['UK', 'English', 'A', 'The', 'Call'].includes(w)
  )
}

/** Transcribes one short piece of audio (webm/opus, ogg or mp4). Empty string for silence. */
export async function transcribePiece(audio: Blob, filename: string, prompt?: string): Promise<string> {
  const deepgram = process.env.DEEPGRAM_API_KEY
  if (deepgram) return transcribeDeepgram(deepgram, audio, keytermsFrom(prompt))
  const key = process.env.OPENAI_API_KEY
  if (!key) throw new TranscriptionNotConfiguredError()

  const form = new FormData()
  form.append('file', audio, filename)
  form.append('model', TRANSCRIBE_MODEL)
  form.append('response_format', 'json')
  if (prompt) form.append('prompt', prompt.slice(0, 800))

  const res = await withRetries(
    () =>
      fetch(`${OPENAI_API}/audio/transcriptions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}` },
        body: form,
        cache: 'no-store',
      }),
    'Transcription'
  )
  const body = (await res.json()) as { text?: string }
  return (body.text ?? '').trim()
}
