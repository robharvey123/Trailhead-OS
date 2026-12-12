// Puts a recording's transcribed pieces back together as one transcript.
//
// The call is recorded as two streams: Rob's mic ("me") and the call audio
// ("them"). Each stream is cut into pieces of about 30 seconds and every piece
// is transcribed on its own, so a piece carries no timings finer than its own
// start. The transcript interleaves the pieces by start time, which keeps the
// back-and-forth of the call to within half a minute: close enough for the
// write-up to tell who said what.

export type RecordingStream = 'me' | 'them'

export interface TranscriptPiece {
  stream: RecordingStream
  seq: number
  offsetMs: number
  text: string | null
}

export const SPEAKER_LABEL: Record<RecordingStream, string> = { me: 'You', them: 'Them' }

function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const mm = String(m).padStart(h ? 2 : 1, '0')
  return `${h ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')}`
}

/**
 * One line per piece with text, "[m:ss] You: ..." or "[m:ss] Them: ...",
 * in time order. At the same moment Rob's piece comes first. Consecutive pieces
 * from the same side join into one line.
 */
export function buildTranscript(pieces: TranscriptPiece[]): string {
  const spoken = pieces
    .map((p) => ({ ...p, text: (p.text ?? '').replace(/\s+/g, ' ').trim() }))
    .filter((p) => p.text)
    .sort((a, b) => a.offsetMs - b.offsetMs || (a.stream === b.stream ? a.seq - b.seq : a.stream === 'me' ? -1 : 1))

  const lines: { stream: RecordingStream; offsetMs: number; text: string }[] = []
  for (const p of spoken) {
    const last = lines[lines.length - 1]
    if (last && last.stream === p.stream) last.text = `${last.text} ${p.text}`
    else lines.push({ stream: p.stream, offsetMs: p.offsetMs, text: p.text })
  }
  return lines.map((l) => `[${clock(l.offsetMs)}] ${SPEAKER_LABEL[l.stream]}: ${l.text}`).join('\n')
}

/** Words in the transcript, to tell a real call from a recording of silence. */
export function wordCount(transcript: string): number {
  return transcript
    .replace(/^\[[^\]]*\]\s+\w+:/gm, '')
    .split(/\s+/)
    .filter(Boolean).length
}
