import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/anthropic/client', () => ({ anthropic: {}, ANTHROPIC_MODELS: { SONNET: 'x' } }))

import { enhanceRules } from './enhance'

describe('enhanceRules', () => {
  it('names the recorder instead of "Me"', () => {
    const rules = enhanceRules('Rob')
    expect(rules).toContain('labelled "You" are Rob')
    expect(rules).toContain('Use "Rob" for Rob\'s own actions')
    expect(rules).not.toMatch(/Refer to me|"Me" or "Them"|\{\{RECORDER\}\}/)
  })

  it('defaults to Rob and follows whoever recorded', () => {
    expect(enhanceRules()).toContain('are Rob, who recorded')
    expect(enhanceRules('Francesca')).toContain('are Francesca, who recorded')
    expect(enhanceRules('  ')).toContain('are Rob, who recorded')
  })
})
