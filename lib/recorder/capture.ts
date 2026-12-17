'use client'

// Browser capture for the call recorder: Rob's mic ("me") plus the call audio
// ("them"), each cut into ~30-second pieces. Pieces with no speech in them are
// dropped here, so silence is never sent or paid for.
//
// An OS video call ('daily') runs in this page, so its audio comes straight
// from the call (lib/calls/audioMix) with no screen-share prompt or Chrome
// sharing bar. Other calls (Meet, Zoom, a phone) still need a tab or screen share.

import { callAudioMix } from '@/lib/calls/audioMix'

export type CaptureMode = 'daily' | 'tab' | 'system' | 'mic'

export interface CaptureStreams {
  me: MediaStream
  them: MediaStream | null
  /** The screen/tab share behind `them`, kept so it can be stopped. */
  display: MediaStream | null
}

export class CaptureError extends Error {}

// Fields newer than lib.dom's DisplayMediaStreamOptions.
type DisplayOptions = DisplayMediaStreamOptions & {
  preferCurrentTab?: boolean
  selfBrowserSurface?: 'include' | 'exclude'
  surfaceSwitching?: 'include' | 'exclude'
  systemAudio?: 'include' | 'exclude'
  monitorTypeSurfaces?: 'include' | 'exclude'
}

type ShareMode = Exclude<CaptureMode, 'mic' | 'daily'>

function displayOptions(mode: ShareMode): DisplayOptions {
  // Chrome needs video to share audio; it is never recorded.
  const base: DisplayOptions = { video: { frameRate: 1 }, audio: true }
  if (mode === 'tab') {
    return { ...base, selfBrowserSurface: 'exclude', surfaceSwitching: 'include', systemAudio: 'exclude', monitorTypeSurfaces: 'exclude' }
  }
  return { ...base, selfBrowserSurface: 'exclude', systemAudio: 'include', monitorTypeSurfaces: 'include' }
}

const SHARE_HINT: Record<ShareMode, string> = {
  tab: 'Pick the call\'s tab and keep "Also share tab audio" ticked.',
  system: 'Pick "Entire screen" and tick "Also share system audio".',
}

export function canCaptureCallAudio(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia
}

/**
 * Asks for the call audio first (the share picker needs the click's activation), then the mic.
 *
 * With `micFallback`, a share that is cancelled or refused still records: the
 * mic alone, with echo cancellation off so the other side is picked up from the
 * speakers too (Chrome would otherwise cancel the call's own audio out of it).
 */
export async function openStreams(mode: CaptureMode, options: { micFallback?: boolean } = {}): Promise<CaptureStreams> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices) throw new CaptureError('This browser cannot record.')
  let display: MediaStream | null = null
  let micOnly = mode === 'mic'
  let callAudio: MediaStream | null = null
  if (mode === 'daily') {
    const mix = callAudioMix()
    // A copy, so stopping the recording never cuts the call's own mix.
    if (mix) callAudio = new MediaStream(mix.stream.getAudioTracks().map((t) => t.clone()))
    else if (!options.micFallback) throw new CaptureError('This browser cannot record the call.')
    else micOnly = true
  } else if (mode !== 'mic') {
    try {
      if (!canCaptureCallAudio()) throw new CaptureError('This browser cannot record call audio. Use Chrome or Edge on a computer.')
      try {
        display = await navigator.mediaDevices.getDisplayMedia(displayOptions(mode))
      } catch (error) {
        const name = error instanceof DOMException ? error.name : ''
        if (name === 'NotAllowedError' || name === 'AbortError') throw new CaptureError('Recording cancelled: nothing was shared.')
        throw new CaptureError(`Could not share the call audio. ${SHARE_HINT[mode]}`)
      }
      if (display.getAudioTracks().length === 0) {
        display.getTracks().forEach((t) => t.stop())
        display = null
        throw new CaptureError(`No call audio was shared. ${SHARE_HINT[mode]}`)
      }
    } catch (error) {
      if (!options.micFallback) throw error
      micOnly = true
    }
  }

  let me: MediaStream
  try {
    me = await navigator.mediaDevices.getUserMedia({
      // Mic only on a call: keep the other side's voice coming out of the speakers.
      audio: { echoCancellation: !(micOnly && mode !== 'mic'), noiseSuppression: true, autoGainControl: true },
    })
  } catch {
    display?.getTracks().forEach((t) => t.stop())
    callAudio?.getTracks().forEach((t) => t.stop())
    throw new CaptureError('Trailhead needs your microphone to record the call. Allow it in the address bar and try again.')
  }

  const them = callAudio ?? (display ? new MediaStream(display.getAudioTracks()) : null)
  return { me, them, display }
}

export function stopStreams(streams: CaptureStreams | null) {
  if (!streams) return
  for (const s of [streams.me, streams.them, streams.display]) s?.getTracks().forEach((t) => t.stop())
}

export interface Piece {
  seq: number
  offsetMs: number
  durationMs: number
  blob: Blob
}

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined
  for (const type of ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4']) {
    if (MediaRecorder.isTypeSupported(type)) return type
  }
  return undefined
}

/** Loudness (0 to 1) above which a moment counts as speech. */
const SPEECH_LEVEL = 0.02
/** A piece needs this many speech moments (checked every 100 ms) to be sent. */
const SPEECH_MOMENTS = 5

/**
 * Records one stream in pieces of `pieceMs`. Each piece is a whole, playable
 * file (the recorder restarts for every piece), so each one can be
 * transcribed on its own as soon as it ends.
 */
export class PieceRecorder {
  private recorder: MediaRecorder | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private meter: ReturnType<typeof setInterval> | null = null
  private context: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private running = false
  private seq = 0
  private speech = 0
  private pieceStart = 0
  private stopped: Promise<void> = Promise.resolve()
  /** Last speech moment, for spotting a call that has gone quiet. */
  lastSpeechAt = Date.now()

  constructor(
    private readonly stream: MediaStream,
    private readonly startedAt: number,
    private readonly onPiece: (piece: Piece) => void,
    private readonly pieceMs = 30_000
  ) {}

  start() {
    if (this.running) return
    this.running = true
    try {
      this.context = new AudioContext()
      const source = this.context.createMediaStreamSource(this.stream)
      this.analyser = this.context.createAnalyser()
      this.analyser.fftSize = 1024
      source.connect(this.analyser)
      const samples = new Float32Array(this.analyser.fftSize)
      this.meter = setInterval(() => {
        if (!this.analyser) return
        this.analyser.getFloatTimeDomainData(samples)
        let sum = 0
        for (const v of samples) sum += v * v
        if (Math.sqrt(sum / samples.length) > SPEECH_LEVEL) {
          this.speech += 1
          this.lastSpeechAt = Date.now()
        }
      }, 100)
    } catch {
      // No meter: send every piece rather than lose speech.
      this.speech = SPEECH_MOMENTS
    }
    this.next()
  }

  private next() {
    if (!this.running) return
    const mimeType = pickMimeType()
    const recorder = new MediaRecorder(this.stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32_000 })
    const parts: Blob[] = []
    const seq = this.seq++
    const begin = Date.now()
    this.pieceStart = begin
    if (this.meter) this.speech = 0
    this.stopped = new Promise((resolve) => {
      recorder.ondataavailable = (e) => {
        if (e.data.size) parts.push(e.data)
      }
      recorder.onstop = () => {
        const hadSpeech = this.speech >= SPEECH_MOMENTS
        if (hadSpeech && parts.length) {
          this.onPiece({
            seq,
            offsetMs: begin - this.startedAt,
            durationMs: Date.now() - begin,
            blob: new Blob(parts, { type: recorder.mimeType || mimeType || 'audio/webm' }),
          })
        }
        resolve()
        this.next()
      }
    })
    this.recorder = recorder
    recorder.start()
    this.timer = setTimeout(() => {
      if (recorder.state !== 'inactive') recorder.stop()
    }, this.pieceMs)
  }

  /** Ends the current piece (sending it if it has speech) and stops. */
  async stop() {
    this.running = false
    if (this.timer) clearTimeout(this.timer)
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop()
    await this.stopped
    if (this.meter) clearInterval(this.meter)
    this.meter = null
    await this.context?.close().catch(() => {})
    this.context = null
    this.analyser = null
  }

  get pieceStartedAt() {
    return this.pieceStart
  }
}
