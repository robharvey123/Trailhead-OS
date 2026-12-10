// Daily (daily.co) REST API: private rooms, owner tokens and call history.
// Server only. Needs DAILY_API_KEY; without it calls are switched off.

// Overridable for local testing against a stand-in server.
const API = process.env.DAILY_API_URL || 'https://api.daily.co/v1'

export class DailyNotConfiguredError extends Error {
  constructor() {
    super('Video calls are not set up yet. Add DAILY_API_KEY in Vercel.')
  }
}

export function dailyConfigured(): boolean {
  return !!process.env.DAILY_API_KEY
}

async function daily<T>(path: string, init: RequestInit = {}): Promise<T> {
  const key = process.env.DAILY_API_KEY
  if (!key) throw new DailyNotConfiguredError()
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    cache: 'no-store',
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { info?: string; error?: string }
    throw new Error(`Daily ${res.status}: ${body.info ?? body.error ?? res.statusText}`)
  }
  return (await res.json()) as T
}

export interface DailyRoom {
  name: string
  url: string
}

/**
 * A private room that closes at `expiresAt`. Guests knock and are let in from
 * inside the call, so the link alone is not enough to join.
 */
export async function createDailyRoom(expiresAt: Date): Promise<DailyRoom> {
  const room = await daily<{ name: string; url: string }>('/rooms', {
    method: 'POST',
    body: JSON.stringify({
      privacy: 'private',
      properties: {
        exp: Math.floor(expiresAt.getTime() / 1000),
        enable_knocking: true,
        enable_prejoin_ui: true,
        enable_screenshare: true,
        enable_chat: true,
        enable_people_ui: true,
        eject_at_room_exp: false,
        lang: 'en',
      },
    }),
  })
  return { name: room.name, url: room.url }
}

/** A token that joins the room as its owner (lets guests in, can remove them). */
export async function createOwnerToken(roomName: string, userName: string, expiresAt: Date): Promise<string> {
  const res = await daily<{ token: string }>('/meeting-tokens', {
    method: 'POST',
    body: JSON.stringify({
      properties: {
        room_name: roomName,
        is_owner: true,
        user_name: userName,
        exp: Math.floor(expiresAt.getTime() / 1000),
      },
    }),
  })
  return res.token
}

export interface DailyParticipant {
  user_name: string | null
  join_time: number
  duration: number
  participant_id: string
}

export interface DailySession {
  id: string
  room: string
  start_time: number
  duration: number
  ongoing: boolean
  participants: DailyParticipant[]
}

/** Past and live sessions in a room, newest first. */
export async function listRoomSessions(roomName: string): Promise<DailySession[]> {
  const res = await daily<{ data?: DailySession[] }>(`/meetings?room=${encodeURIComponent(roomName)}&limit=20`)
  return res.data ?? []
}
