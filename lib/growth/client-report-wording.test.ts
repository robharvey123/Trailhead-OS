import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/anthropic/client', () => ({ anthropic: {}, ANTHROPIC_MODELS: { SONNET: 'x' } }))
import { buildWordingPrompt, parseWording } from './client-report-wording'

describe('parseWording', () => {
  it('accepts one line per item and tidies dashes and full stops', () => {
    expect(parseWording('```json\n{"lines":["Added a Biggin Hill page — so locals find you.","Fixing your Google listing"]}\n```', 2)).toEqual([
      'Added a Biggin Hill page, so locals find you',
      'Fixing your Google listing',
    ])
  })

  it('rejects a wrong count or bad JSON so the titles are kept', () => {
    expect(parseWording('{"lines":["Only one"]}', 2)).toBeNull()
    expect(parseWording('not json', 1)).toBeNull()
  })
})

describe('buildWordingPrompt', () => {
  it('numbers the items with their notes', () => {
    const p = buildWordingPrompt('Add Shutters', 'done', [{ title: 'Push the near-wins', detail: 'Retitle /areas/essex/' }])
    expect(p).toContain('1. Title: Push the near-wins')
    expect(p).toContain('Notes: Retitle /areas/essex/')
  })
})
