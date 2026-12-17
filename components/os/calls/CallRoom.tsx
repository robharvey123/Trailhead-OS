'use client'

import Daily, {
  type DailyCall,
  type DailyEventObjectAppMessage,
  type DailyParticipant,
  type DailyWaitingParticipant,
} from '@daily-co/daily-js'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { callAudioMix, closeCallAudioMix } from '@/lib/calls/audioMix'
import { useElapsed, useRecorder } from '@/components/recorder/RecorderProvider'
import type { DockMode } from './CallProvider'

// The OS's own call screen, built on a Daily call object rather than the
// Daily Prebuilt iframe. Running the call in this page means:
// - the recorder reads the call's audio directly (no "Sharing this tab" bar),
// - a screen share is the only Chrome sharing bar you see,
// - the controls are ours: one centred bar with the recording in it.
// Guests still join with the Daily link in any browser.

export interface CallRoomCall {
  id: string
  title: string
  url: string
  token: string
}

interface ChatMessage {
  id: string
  name: string
  text: string
  at: number
  mine: boolean
}

type Panel = 'people' | 'chat' | null
type JoinState = 'joining' | 'joined' | 'error'

/** Prebuilt's chat message shape, so guests on the Daily link see our messages and we see theirs. */
interface PrebuiltChat {
  event: 'chat-msg'
  message: string
  name: string
  room: string
  date?: string
}

function isChat(data: unknown): data is PrebuiltChat {
  return !!data && typeof data === 'object' && (data as { event?: unknown }).event === 'chat-msg' && typeof (data as { message?: unknown }).message === 'string'
}

function playable(p: DailyParticipant | undefined, kind: 'audio' | 'video' | 'screenVideo' | 'screenAudio'): MediaStreamTrack | null {
  const t = p?.tracks?.[kind]
  return t && t.state === 'playable' && t.persistentTrack ? t.persistentTrack : null
}

function displayName(p: DailyParticipant): string {
  return p.local ? `${p.user_name || 'You'} (you)` : p.user_name || 'Guest'
}

function initials(name: string): string {
  return (
    name
      .replace(/\(you\)/, '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || '?'
  )
}

export default function CallRoom({ call, mode, onLeave }: { call: CallRoomCall; mode: DockMode; onLeave: () => void }) {
  const callRef = useRef<DailyCall | null>(null)
  const [joinState, setJoinState] = useState<JoinState>('joining')
  const [joinError, setJoinError] = useState<string | null>(null)
  const [participants, setParticipants] = useState<Record<string, DailyParticipant>>({})
  const [waiting, setWaiting] = useState<DailyWaitingParticipant[]>([])
  const [speakerId, setSpeakerId] = useState<string | null>(null)
  const [panel, setPanel] = useState<Panel>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [unread, setUnread] = useState(0)
  const [shareError, setShareError] = useState<string | null>(null)
  const panelRef = useRef<Panel>(null)
  useEffect(() => {
    panelRef.current = panel
  }, [panel])

  const onLeaveRef = useRef(onLeave)
  useEffect(() => {
    onLeaveRef.current = onLeave
  }, [onLeave])

  // One call object for the life of the call. Resizing the dock never rejoins.
  useEffect(() => {
    const co = Daily.createCallObject({ allowMultipleCallInstances: true, subscribeToTracksAutomatically: true })
    callRef.current = co
    let alive = true
    const refresh = () => {
      if (alive) setParticipants({ ...co.participants() })
    }
    const refreshWaiting = () => {
      if (alive) setWaiting(Object.values(co.waitingParticipants()))
    }
    co.on('joined-meeting', () => {
      if (!alive) return
      setJoinState('joined')
      refresh()
    })
      .on('participant-joined', refresh)
      .on('participant-updated', refresh)
      .on('participant-left', refresh)
      .on('track-started', refresh)
      .on('track-stopped', refresh)
      .on('waiting-participant-added', refreshWaiting)
      .on('waiting-participant-updated', refreshWaiting)
      .on('waiting-participant-removed', refreshWaiting)
      .on('active-speaker-change', (e) => {
        if (alive && e?.activeSpeaker?.peerId) setSpeakerId(e.activeSpeaker.peerId)
      })
      .on('app-message', (e?: DailyEventObjectAppMessage) => {
        if (!alive || !e || !isChat(e.data)) return
        const data = e.data
        setMessages((m) => [...m, { id: `${e.fromId}-${Date.now()}`, name: data.name || 'Guest', text: data.message, at: Date.now(), mine: false }])
        if (panelRef.current !== 'chat') setUnread((n) => n + 1)
      })
      .on('nonfatal-error', (e) => {
        if (alive && e?.type === 'screen-share-error') setShareError('Screen share stopped or was refused.')
      })
      .on('error', (e) => {
        if (!alive) return
        setJoinState('error')
        setJoinError(e?.errorMsg || 'The call dropped.')
      })
      .on('left-meeting', () => {
        if (alive) onLeaveRef.current()
      })

    co.join({ url: call.url, token: call.token }).catch((error: unknown) => {
      if (!alive) return
      setJoinState('error')
      setJoinError(error instanceof Error ? error.message : 'Could not join the call.')
    })

    return () => {
      alive = false
      callRef.current = null
      void co
        .leave()
        .catch(() => {})
        .finally(() => void co.destroy().catch(() => {}))
      closeCallAudioMix()
    }
  }, [call.url, call.token])

  const list = useMemo(() => Object.values(participants), [participants])
  const local = participants.local
  const remotes = useMemo(() => list.filter((p) => !p.local), [list])

  // Feed every remote voice (and shared-screen sound) to the recorder's mix.
  useEffect(() => {
    const mix = callAudioMix()
    if (!mix) return
    const keep = new Set<string>()
    for (const p of remotes) {
      for (const kind of ['audio', 'screenAudio'] as const) {
        const key = `${p.session_id}:${kind}`
        keep.add(key)
        mix.set(key, playable(p, kind))
      }
    }
    mix.prune(keep)
  }, [remotes])

  const screen = useMemo(() => list.find((p) => playable(p, 'screenVideo')) ?? null, [list])
  const sharing = !!local && !!playable(local, 'screenVideo')
  const micOn = !!local && local.tracks.audio.state !== 'off' && local.tracks.audio.state !== 'blocked'
  const camOn = !!local && local.tracks.video.state !== 'off' && local.tracks.video.state !== 'blocked'

  const toggleMic = () => callRef.current?.setLocalAudio(!micOn)
  const toggleCam = () => callRef.current?.setLocalVideo(!camOn)
  const toggleShare = () => {
    const co = callRef.current
    if (!co) return
    setShareError(null)
    if (sharing) co.stopScreenShare()
    // Tab audio on, and never offer this tab itself (sharing the call into the call).
    else co.startScreenShare({ displayMediaOptions: { audio: true, selfBrowserSurface: 'exclude', surfaceSwitching: 'include', systemAudio: 'include' } })
  }
  const leave = useCallback(() => {
    void callRef.current?.leave().catch(() => {})
    onLeaveRef.current()
  }, [])

  const sendChat = (text: string) => {
    const co = callRef.current
    if (!co || !text.trim()) return
    const name = local?.user_name || 'Host'
    const payload: PrebuiltChat = { event: 'chat-msg', message: text.trim(), name, room: 'main-room', date: new Date().toISOString() }
    co.sendAppMessage(payload, '*')
    setMessages((m) => [...m, { id: `me-${Date.now()}`, name, text: text.trim(), at: Date.now(), mine: true }])
  }

  const admit = (id: string, grant: boolean) => {
    void callRef.current?.updateWaitingParticipant(id, { grantRequestedAccess: grant }).catch(() => {})
  }

  const compact = mode === 'mini'
  const full = mode === 'full'

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* Remote audio plays here; the mix above only feeds the recorder. */}
      {remotes.map((p) => (
        <RemoteAudio key={p.session_id} voice={playable(p, 'audio')} screen={playable(p, 'screenAudio')} />
      ))}

      {waiting.length ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-white/10 bg-amber-500/15 px-3 py-2 text-xs text-white">
          {waiting.map((w) => (
            <span key={w.id} className="flex items-center gap-2">
              <span className="font-semibold">{w.name || 'A guest'}</span> wants to join
              <button type="button" className="rounded-control bg-emerald-500 px-2 py-0.5 font-semibold text-white hover:bg-emerald-400" onClick={() => admit(w.id, true)}>
                Let in
              </button>
              <button type="button" className="rounded-control px-2 py-0.5 text-white/80 ring-1 ring-white/25 hover:bg-white/10" onClick={() => admit(w.id, false)}>
                Deny
              </button>
            </span>
          ))}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col p-2">
          {joinState === 'error' ? (
            <div className="m-auto max-w-sm text-center text-sm text-white/80">
              <p className="font-semibold text-white">The call could not connect</p>
              <p className="mt-1 text-white/60">{joinError}</p>
            </div>
          ) : joinState === 'joining' ? (
            <p className="m-auto animate-pulse text-sm text-white/70">Joining the call…</p>
          ) : (
            <Stage local={local} remotes={remotes} screen={screen} speakerId={speakerId} mode={mode} />
          )}
        </div>
        {panel && !compact ? (
          <aside
            className={`flex min-h-0 flex-col border-l border-white/10 bg-[#0e1628] ${
              full ? 'w-80' : 'absolute inset-y-0 right-0 z-10 w-full'
            }`}
          >
            <div className="flex items-center justify-between border-b border-white/10 px-3 py-2">
              <p className="text-sm font-semibold text-white">{panel === 'chat' ? 'Chat' : `People (${list.length})`}</p>
              <button type="button" className="rounded-control px-2 py-1 text-xs text-white/70 hover:bg-white/10 hover:text-white" onClick={() => setPanel(null)}>
                Close
              </button>
            </div>
            {panel === 'chat' ? <ChatPanel messages={messages} onSend={sendChat} /> : <PeoplePanel people={list} />}
          </aside>
        ) : null}
      </div>

      {shareError ? <p className="px-3 pb-1 text-center text-xs text-amber-300">{shareError}</p> : null}

      <ControlBar
        call={call}
        compact={compact}
        labels={full}
        micOn={micOn}
        camOn={camOn}
        sharing={sharing}
        canShare={joinState === 'joined' && !compact}
        people={list.length}
        unread={unread}
        panel={panel}
        onMic={toggleMic}
        onCam={toggleCam}
        onShare={toggleShare}
        onPanel={(p) => {
          if (p === 'chat') setUnread(0)
          setPanel((cur) => (cur === p ? null : p))
        }}
        onLeave={leave}
      />
    </div>
  )
}

function RemoteAudio({ voice, screen }: { voice: MediaStreamTrack | null; screen: MediaStreamTrack | null }) {
  return (
    <>
      <TrackAudio track={voice} />
      <TrackAudio track={screen} />
    </>
  )
}

function TrackAudio({ track }: { track: MediaStreamTrack | null }) {
  const ref = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.srcObject = track ? new MediaStream([track]) : null
    if (track) void el.play().catch(() => {})
  }, [track])
  return <audio ref={ref} autoPlay className="hidden" />
}

function Tile({ p, kind = 'video', fit = 'cover', small = false }: { p: DailyParticipant; kind?: 'video' | 'screenVideo'; fit?: 'cover' | 'contain'; small?: boolean }) {
  const track = playable(p, kind)
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.srcObject = track ? new MediaStream([track]) : null
  }, [track])
  const name = displayName(p)
  const muted = p.tracks.audio.state !== 'playable' && p.tracks.audio.state !== 'sendable' && p.tracks.audio.state !== 'loading'
  return (
    <div className="relative flex h-full min-h-0 w-full items-center justify-center overflow-hidden rounded-card bg-[#141d31]">
      {track ? (
        <video
          ref={ref}
          autoPlay
          playsInline
          muted
          className={`h-full w-full ${fit === 'contain' ? 'object-contain' : 'object-cover'} ${p.local && kind === 'video' ? '-scale-x-100' : ''}`}
        />
      ) : (
        <span className={`flex items-center justify-center rounded-full bg-white/10 font-semibold text-white/80 ${small ? 'h-9 w-9 text-xs' : 'h-16 w-16 text-lg'}`}>
          {initials(name)}
        </span>
      )}
      <span className="absolute bottom-1.5 left-1.5 flex max-w-[calc(100%-0.75rem)] items-center gap-1 truncate rounded-control bg-black/55 px-1.5 py-0.5 text-[11px] text-white">
        {muted && kind === 'video' ? <MicOffIcon className="h-3 w-3 shrink-0 text-red-300" /> : null}
        <span className="truncate">{kind === 'screenVideo' ? `${name} is sharing` : name}</span>
      </span>
    </div>
  )
}

function Stage({
  local,
  remotes,
  screen,
  speakerId,
  mode,
}: {
  local: DailyParticipant | undefined
  remotes: DailyParticipant[]
  screen: DailyParticipant | null
  speakerId: string | null
  mode: DockMode
}) {
  const people = [...remotes, ...(local ? [local] : [])]
  const speaker = remotes.find((p) => p.session_id === speakerId) ?? remotes[0] ?? local

  if (mode === 'mini') {
    const main = screen ?? speaker
    if (!main) return null
    return <Tile p={main} kind={screen ? 'screenVideo' : 'video'} fit={screen ? 'contain' : 'cover'} />
  }

  if (screen) {
    // The share fills the stage; faces sit in a strip beside it (full) or under it (docked).
    const full = mode === 'full'
    return (
      <div className={`flex min-h-0 flex-1 gap-2 ${full ? 'flex-row' : 'flex-col'}`}>
        <div className="min-h-0 min-w-0 flex-1">
          <Tile p={screen} kind="screenVideo" fit="contain" />
        </div>
        <div className={`flex shrink-0 gap-2 ${full ? 'w-48 flex-col overflow-y-auto' : 'h-24 flex-row overflow-x-auto'}`}>
          {people.map((p) => (
            <div key={p.session_id} className={full ? 'aspect-video w-full shrink-0' : 'aspect-video h-full shrink-0'}>
              <Tile p={p} small />
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (remotes.length === 0 && local) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <div className="min-h-0 flex-1">
          <Tile p={local} />
        </div>
        <p className="text-center text-xs text-white/60">Waiting for others to join. Send them the guest link.</p>
      </div>
    )
  }

  const cols = people.length <= 1 ? 'grid-cols-1' : people.length <= 4 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-2 lg:grid-cols-3'
  return (
    <div className={`grid min-h-0 flex-1 auto-rows-fr gap-2 ${mode === 'side' ? 'grid-cols-1' : cols}`}>
      {people.map((p) => (
        <Tile key={p.session_id} p={p} />
      ))}
    </div>
  )
}

function ControlBar({
  call,
  compact,
  labels,
  micOn,
  camOn,
  sharing,
  canShare,
  people,
  unread,
  panel,
  onMic,
  onCam,
  onShare,
  onPanel,
  onLeave,
}: {
  call: CallRoomCall
  compact: boolean
  labels: boolean
  micOn: boolean
  camOn: boolean
  sharing: boolean
  canShare: boolean
  people: number
  unread: number
  panel: Panel
  onMic: () => void
  onCam: () => void
  onShare: () => void
  onPanel: (p: Exclude<Panel, null>) => void
  onLeave: () => void
}) {
  return (
    <div className="flex shrink-0 justify-center border-t border-white/10 px-2 py-2">
      <div role="toolbar" aria-label="Call controls" className="flex max-w-full items-center gap-1 overflow-x-auto">
        <RecordControl call={call} compact={compact || !labels} />
        <span className="mx-0.5 h-7 w-px shrink-0 bg-white/15" aria-hidden />
        <CtrlButton label={micOn ? 'Mute' : 'Unmute'} showLabel={labels} danger={!micOn} onClick={onMic}>
          {micOn ? <MicIcon /> : <MicOffIcon />}
        </CtrlButton>
        <CtrlButton label={camOn ? 'Camera off' : 'Camera on'} showLabel={labels} danger={!camOn} onClick={onCam}>
          {camOn ? <CamIcon /> : <CamOffIcon />}
        </CtrlButton>
        {canShare ? (
          <CtrlButton label={sharing ? 'Stop share' : 'Share'} showLabel={labels} active={sharing} onClick={onShare}>
            <ScreenIcon />
          </CtrlButton>
        ) : null}
        {!compact ? (
          <>
            <CtrlButton label={`People ${people}`} showLabel={labels} active={panel === 'people'} onClick={() => onPanel('people')}>
              <PeopleIcon />
            </CtrlButton>
            <CtrlButton label="Chat" showLabel={labels} active={panel === 'chat'} badge={unread} onClick={() => onPanel('chat')}>
              <ChatIcon />
            </CtrlButton>
          </>
        ) : null}
        <span className="mx-0.5 h-7 w-px shrink-0 bg-white/15" aria-hidden />
        <CtrlButton label="Leave" showLabel={labels} leave onClick={onLeave}>
          <LeaveIcon />
        </CtrlButton>
      </div>
    </div>
  )
}

function CtrlButton({
  label,
  showLabel,
  active,
  danger,
  leave,
  badge,
  onClick,
  children,
}: {
  label: string
  showLabel: boolean
  active?: boolean
  danger?: boolean
  leave?: boolean
  badge?: number
  onClick: () => void
  children: ReactNode
}) {
  const tone = leave
    ? 'bg-red-600 text-white hover:bg-red-500'
    : danger
      ? 'bg-red-500/20 text-red-200 hover:bg-red-500/30'
      : active
        ? 'bg-white text-[#0b1220] hover:bg-white/90'
        : 'bg-white/10 text-white hover:bg-white/20'
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} aria-pressed={active} className={`group flex shrink-0 flex-col items-center gap-1 ${showLabel ? 'w-16' : ''}`}>
      <span className={`relative flex items-center justify-center rounded-full transition ${showLabel ? (leave ? 'h-10 w-14' : 'h-10 w-10') : 'h-9 w-9'} ${tone}`}>
        {children}
        {badge ? (
          <span className="absolute -right-1 -top-1 min-w-[1.1rem] rounded-full bg-red-500 px-1 text-[10px] font-semibold leading-[1.1rem] text-white">{badge}</span>
        ) : null}
      </span>
      {showLabel ? <span className="whitespace-nowrap text-[11px] text-white/70 group-hover:text-white">{label}</span> : null}
    </button>
  )
}

/** The recorder's live state, inside the call bar rather than floating over it. */
function RecordControl({ call, compact }: { call: CallRoomCall; compact: boolean }) {
  const recorder = useRecorder()
  const setInline = recorder?.setInline
  useEffect(() => {
    if (!setInline) return
    setInline(true)
    return () => setInline(false)
  }, [setInline])

  const recordingThis = recorder?.session?.mode === 'daily'
  const elapsed = useElapsed(recordingThis && recorder?.session ? recorder.session.startedAt : null)
  if (!recorder) return null

  if (recorder.finishing && !recordingThis) {
    return (
      <span className="flex h-10 shrink-0 items-center gap-2 rounded-pill bg-white/10 px-3 text-xs text-white/80">
        <span className="h-2 w-2 animate-pulse rounded-full bg-sky-400" aria-hidden />
        Filing notes…
      </span>
    )
  }

  if (recordingThis) {
    return (
      <span className={`flex shrink-0 items-center gap-2 rounded-pill bg-red-600/20 pr-1 ${compact ? 'h-9 pl-2.5' : 'h-10 pl-3'} text-xs text-white ring-1 ring-red-500/40`}>
        <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" aria-hidden />
        <span className="tabular-nums" aria-label={`Recording, ${elapsed}`}>
          {compact ? elapsed : `Recording ${elapsed}`}
        </span>
        <button
          type="button"
          onClick={() => void recorder.stop()}
          title="Stop recording and file the notes in Meetings"
          className="rounded-pill bg-white/15 px-2.5 py-1 font-semibold hover:bg-white/25"
        >
          {compact ? 'Stop' : 'Stop and file'}
        </button>
      </span>
    )
  }

  return (
    <button
      type="button"
      disabled={recorder.busy || !!recorder.session}
      onClick={() => void recorder.start({ mode: 'daily', title: call.title, callRoomId: call.id })}
      title="Record this call: Trailhead writes the notes and files them in Meetings"
      className="flex h-10 shrink-0 items-center gap-2 rounded-pill bg-white/10 px-3 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-50"
    >
      <span className="h-2 w-2 rounded-full bg-red-500" aria-hidden />
      Record
    </button>
  )
}

function PeoplePanel({ people }: { people: DailyParticipant[] }) {
  return (
    <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
      {people.map((p) => (
        <li key={p.session_id} className="flex items-center gap-2 rounded-control px-2 py-1.5 text-sm text-white">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-[11px] font-semibold">{initials(displayName(p))}</span>
          <span className="min-w-0 flex-1 truncate">{displayName(p)}</span>
          {p.owner ? <span className="text-[10px] uppercase tracking-wide text-white/50">Host</span> : null}
        </li>
      ))}
    </ul>
  )
}

function ChatPanel({ messages, onSend }: { messages: ChatMessage[]; onSend: (text: string) => void }) {
  const [draft, setDraft] = useState('')
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [messages.length])
  return (
    <>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {messages.length === 0 ? <p className="text-xs text-white/50">Messages are seen by everyone in the call and are not saved.</p> : null}
        {messages.map((m) => (
          <div key={m.id} className={m.mine ? 'text-right' : ''}>
            <p className="text-[10px] text-white/50">{m.mine ? 'You' : m.name}</p>
            <p className={`inline-block max-w-full whitespace-pre-wrap break-words rounded-card px-2.5 py-1.5 text-sm ${m.mine ? 'bg-sky-600 text-white' : 'bg-white/10 text-white'}`}>
              {m.text}
            </p>
          </div>
        ))}
        <div ref={end} />
      </div>
      <form
        className="flex gap-2 border-t border-white/10 p-2"
        onSubmit={(e) => {
          e.preventDefault()
          onSend(draft)
          setDraft('')
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Message everyone"
          aria-label="Chat message"
          className="min-w-0 flex-1 rounded-control border border-white/15 bg-white/5 px-2 py-1.5 text-sm text-white placeholder:text-white/40 focus:outline-none focus:ring-1 focus:ring-white/40"
        />
        <button type="submit" className="rounded-control bg-white px-3 text-sm font-semibold text-[#0b1220] hover:bg-white/90">
          Send
        </button>
      </form>
    </>
  )
}

const iconProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
}

function MicIcon() {
  return (
    <svg {...iconProps} className="h-5 w-5">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  )
}

function MicOffIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M9 9V6a3 3 0 0 1 5.7-1.3M15 10v1a3 3 0 0 1-4.4 2.6M5 11a7 7 0 0 0 11.2 5.6M19 11a7 7 0 0 1-.6 2.8M12 18v3M3 3l18 18" />
    </svg>
  )
}

function CamIcon() {
  return (
    <svg {...iconProps} className="h-5 w-5">
      <rect x="3" y="6" width="13" height="12" rx="2" />
      <path d="m16 10 5-3v10l-5-3z" />
    </svg>
  )
}

function CamOffIcon() {
  return (
    <svg {...iconProps} className="h-5 w-5">
      <path d="M8 6h6a2 2 0 0 1 2 2v4m0 4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 1.5-1.9M16 10l5-3v10l-3.5-2.1M3 3l18 18" />
    </svg>
  )
}

function ScreenIcon() {
  return (
    <svg {...iconProps} className="h-5 w-5">
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4M12 13V7m-3 3 3-3 3 3" />
    </svg>
  )
}

function PeopleIcon() {
  return (
    <svg {...iconProps} className="h-5 w-5">
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6.5 6.5 0 0 1 3.5 5.5" />
    </svg>
  )
}

function ChatIcon() {
  return (
    <svg {...iconProps} className="h-5 w-5">
      <path d="M4 5h16v11H9l-5 4z" />
    </svg>
  )
}

function LeaveIcon() {
  return (
    <svg {...iconProps} className="h-5 w-5">
      <path d="M3 14.5c5-5 13-5 18 0l-2.5 2.5-3-1.5v-2.5a10 10 0 0 0-7 0v2.5l-3 1.5z" />
    </svg>
  )
}
