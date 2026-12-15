import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildRequestText, fireFixRoutine, fixRoutineConfigured } from './fix-routine'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('fix routine trigger', () => {
  it('lists the fix ids under a BUILD NOW line', () => {
    expect(buildRequestText(['a', 'b'])).toBe('BUILD NOW\nfix a\nfix b')
  })

  it('is not configured without both env vars', () => {
    vi.stubEnv('SEO_FIX_ROUTINE_ID', 'trig_1')
    vi.stubEnv('SEO_FIX_ROUTINE_TOKEN', '')
    expect(fixRoutineConfigured()).toBe(false)
  })

  it('posts to the routine and returns the session link', async () => {
    vi.stubEnv('SEO_FIX_ROUTINE_ID', 'trig_1')
    vi.stubEnv('SEO_FIX_ROUTINE_TOKEN', 'tok')
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ type: 'routine_fire', claude_code_session_url: 'https://claude.ai/code/s1' }), { status: 200 })
    )
    vi.stubGlobal('fetch', fetchMock)
    await expect(fireFixRoutine(['x'])).resolves.toEqual({ sessionUrl: 'https://claude.ai/code/s1' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.anthropic.com/v1/claude_code/routines/trig_1/fire')
    expect(init.headers.Authorization).toBe('Bearer tok')
    expect(JSON.parse(init.body).text).toBe('BUILD NOW\nfix x')
  })

  it('explains the hourly limit', async () => {
    vi.stubEnv('SEO_FIX_ROUTINE_ID', 'trig_1')
    vi.stubEnv('SEO_FIX_ROUTINE_TOKEN', 'tok')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 429, headers: { 'retry-after': '600' } })))
    await expect(fireFixRoutine(['x'])).rejects.toThrow('Try again in 10 minutes')
  })
})
