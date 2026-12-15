import { describe, expect, it } from 'vitest'
import { mergeBlocker, mergeErrorMessage, previewFromStatuses } from './fix-merge'

describe('mergeBlocker', () => {
  const open = { state: 'open', merged: false, draft: false, mergeable: true, mergeable_state: 'clean' }
  it('lets a clean open PR through', () => {
    expect(mergeBlocker(open)).toBeNull()
    // GitHub still working it out, or checks red (Actions is billing-locked): allowed.
    expect(mergeBlocker({ ...open, mergeable: null, mergeable_state: 'unknown' })).toBeNull()
    expect(mergeBlocker({ ...open, mergeable_state: 'unstable' })).toBeNull()
  })
  it('explains conflicts, drafts, merged and closed PRs', () => {
    expect(mergeBlocker({ ...open, mergeable: false, mergeable_state: 'dirty' })).toMatch(/merge conflict/)
    expect(mergeBlocker({ ...open, draft: true })).toMatch(/draft/)
    expect(mergeBlocker({ ...open, merged: true, state: 'closed' })).toMatch(/already merged/)
    expect(mergeBlocker({ ...open, state: 'closed' })).toMatch(/closed/)
  })
})

describe('mergeErrorMessage', () => {
  it('gives a plain sentence per GitHub reply', () => {
    expect(mergeErrorMessage(409, 'Head branch was modified')).toMatch(/changed after this page loaded/)
    expect(mergeErrorMessage(405, 'Merge conflict')).toMatch(/merge conflict/)
    expect(mergeErrorMessage(405, 'At least 1 approving review is required')).toMatch(/branch rules/)
    expect(mergeErrorMessage(403, '')).toMatch(/token/)
    expect(mergeErrorMessage(500, '')).toMatch(/HTTP 500/)
  })
})

describe('previewFromStatuses', () => {
  it('takes the first successful deployment link', () => {
    expect(
      previewFromStatuses([
        { state: 'in_progress', target_url: 'https://vercel.com/x' },
        { state: 'success', environment_url: 'https://site-git-fix.vercel.app', target_url: 'https://vercel.com/y' },
      ])
    ).toBe('https://site-git-fix.vercel.app')
    expect(previewFromStatuses([{ state: 'failure', target_url: 'https://vercel.com/x' }])).toBeNull()
  })
})
