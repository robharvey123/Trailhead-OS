import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { parsePrUrl, statusForPr, verifyGithubSignature } from './fix-pr-status'

describe('parsePrUrl', () => {
  it('reads owner/repo and number, case-insensitive repo', () => {
    expect(parsePrUrl('https://github.com/robharvey123/Golf_Society/pull/164')).toEqual({ repo: 'robharvey123/golf_society', number: 164 })
    expect(parsePrUrl('https://github.com/a/b/pull/7/files')).toEqual({ repo: 'a/b', number: 7 })
  })
  it('rejects anything that is not a PR link', () => {
    expect(parsePrUrl(null)).toBeNull()
    expect(parsePrUrl('https://github.com/a/b/issues/7')).toBeNull()
    expect(parsePrUrl('https://evil.example/a/b/pull/7')).toBeNull()
  })
})

describe('statusForPr', () => {
  it('maps merged, closed and open', () => {
    expect(statusForPr({ state: 'closed', merged: true })).toBe('merged')
    expect(statusForPr({ state: 'closed', merged: false })).toBe('closed')
    expect(statusForPr({ state: 'open', merged: false })).toBe('pr_open')
  })
})

describe('verifyGithubSignature', () => {
  const body = '{"action":"closed"}'
  const sig = `sha256=${createHmac('sha256', 's3cret').update(body).digest('hex')}`
  it('accepts the right signature', () => {
    expect(verifyGithubSignature('s3cret', body, sig)).toBe(true)
  })
  it('rejects a wrong or missing one', () => {
    expect(verifyGithubSignature('other', body, sig)).toBe(false)
    expect(verifyGithubSignature('s3cret', body + ' ', sig)).toBe(false)
    expect(verifyGithubSignature('s3cret', body, null)).toBe(false)
  })
})
