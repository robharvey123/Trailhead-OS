'use client'

// The other side of an OS video call, as one audio stream. The call runs in
// this page (a Daily call object), so the recorder reads the call's audio
// straight from here instead of asking Chrome to share the tab. That keeps the
// "Sharing this tab" bar away and means no share picker when a call starts.

class CallAudioMix {
  private readonly context: AudioContext
  private readonly destination: MediaStreamAudioDestinationNode
  private readonly sources = new Map<string, { trackId: string; node: MediaStreamAudioSourceNode }>()

  constructor() {
    this.context = new AudioContext()
    this.destination = this.context.createMediaStreamDestination()
  }

  /** The mixed call audio: every remote voice and shared-screen sound. */
  get stream(): MediaStream {
    return this.destination.stream
  }

  /** Adds, swaps or (with null) removes one remote track. */
  set(key: string, track: MediaStreamTrack | null) {
    const existing = this.sources.get(key)
    if (existing && track && existing.trackId === track.id) return
    if (existing) {
      existing.node.disconnect()
      this.sources.delete(key)
    }
    if (!track || track.readyState === 'ended') return
    const node = this.context.createMediaStreamSource(new MediaStream([track]))
    node.connect(this.destination)
    this.sources.set(key, { trackId: track.id, node })
    if (this.context.state === 'suspended') void this.context.resume().catch(() => {})
  }

  /** Drops every key not in `keep`. */
  prune(keep: Set<string>) {
    for (const key of [...this.sources.keys()]) if (!keep.has(key)) this.set(key, null)
  }

  close() {
    for (const { node } of this.sources.values()) node.disconnect()
    this.sources.clear()
    this.destination.stream.getTracks().forEach((t) => t.stop())
    void this.context.close().catch(() => {})
  }
}

let current: CallAudioMix | null = null

/** The live call's audio mix, made on first use (ideally inside the click that opens the call). */
export function callAudioMix(): CallAudioMix | null {
  if (typeof window === 'undefined' || typeof AudioContext === 'undefined') return null
  if (!current) current = new CallAudioMix()
  return current
}

export function closeCallAudioMix() {
  current?.close()
  current = null
}
