import { afterEach, describe, expect, it, vi } from 'vitest'
import { AUTO_RULES, BUILD_NOW_RULES, RECORD_RULES, buildRequestText, fireFixRoutine, fixRoutineConfigured } from './fix-routine'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('fix routine trigger', () => {
  it('starts with BUILD NOW, then the rules, then one fix line per id', () => {
    const lines = buildRequestText(['a', 'b']).split('\n')
    expect(lines[0]).toBe('BUILD NOW')
    expect(lines.slice(1, -2)).toEqual([...BUILD_NOW_RULES, ...RECORD_RULES])
    expect(lines.slice(-2)).toEqual(['fix a', 'fix b'])
  })

  it('lifts the one-PR-per-site limit and keeps never merge', () => {
    const text = buildRequestText(['a'])
    expect(text).toContain('one fix, one branch, one PR')
    expect(text).toContain('does not apply to this run')
    expect(text).toContain('Never merge.')
    expect(text).not.toMatch(/\u2014/)
  })

  it('sends the automatic rules for an automatic run, and still never merges', () => {
    const text = buildRequestText(['a'], true)
    expect(text.split('\n').slice(1, -1)).toEqual([...AUTO_RULES, ...RECORD_RULES])
    expect(text).toContain('Never merge.')
    expect(text).not.toContain('Rob picked these fixes himself')
    expect(text).not.toMatch(/\u2014/)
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
    expect(JSON.parse(init.body).text).toBe(buildRequestText(['x']))
  })

  it('explains the hourly limit', async () => {
    vi.stubEnv('SEO_FIX_ROUTINE_ID', 'trig_1')
    vi.stubEnv('SEO_FIX_ROUTINE_TOKEN', 'tok')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 429, headers: { 'retry-after': '600' } })))
    await expect(fireFixRoutine(['x'])).rejects.toThrow('Try again in 10 minutes')
  })
})
