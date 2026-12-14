import { describe, expect, it } from 'vitest'
import { parseBrandForm, parsePageForm, parseQuestions, parseTypeForm, questionsToText, slugify } from './forms'

const getter = (o: Record<string, string>) => (k: string) => (k in o ? o[k]! : null)

describe('booking forms', () => {
  it('slugifies names', () => {
    expect(slugify('Engineer OS demo (30 min)')).toBe('engineer-os-demo-30-min')
  })

  it('reads questions with * as required, and round-trips', () => {
    const q = parseQuestions('What do you do? *\n\n  How many engineers?  ')
    expect(q).toEqual([
      { label: 'What do you do?', required: true },
      { label: 'How many engineers?', required: false },
    ])
    expect(parseQuestions(questionsToText(q))).toEqual(q)
  })

  it('refuses reserved and bad page slugs', () => {
    expect(parsePageForm(getter({ slug: 'manage' }))).toHaveProperty('error')
    expect(parsePageForm(getter({ slug: 'a' }))).toHaveProperty('error')
    const ok = parsePageForm(getter({ slug: 'Rob', display_name: ' Rob Harvey ', active: 'on' }))
    expect(ok).toEqual({ value: { slug: 'rob', display_name: 'Rob Harvey', headline: null, active: true } })
  })

  it('parses a meeting type with defaults and notice in hours', () => {
    const r = parseTypeForm(getter({ name: 'Intro call', minutes: '20', location: 'google_meet', notice_hours: '24', active: 'on' }))
    expect('value' in r && r.value).toMatchObject({ slug: 'intro-call', minutes: 20, notice_minutes: 1440, buffer_minutes: 10, horizon_days: 21, use_sales_block: false, brand: 'trailhead' })
  })

  it('needs an address in person and a sane length', () => {
    expect(parseTypeForm(getter({ name: 'Visit', location: 'in_person', minutes: '60' }))).toEqual({ error: 'Add the address for an in-person meeting' })
    expect(parseTypeForm(getter({ name: 'Long', location: 'phone', minutes: '500' }))).toHaveProperty('error')
  })
})

describe('booking brands', () => {
  it('reads a brand and tidies the website to its origin', () => {
    expect(parseBrandForm(getter({ name: 'MVP Golf', site_url: 'mvpgolf.app/home' }))).toEqual({
      value: { name: 'MVP Golf', link: 'mvp-golf', site_url: 'https://mvpgolf.app' },
    })
  })
  it('refuses a bad website or link name', () => {
    expect(parseBrandForm(getter({ name: 'Labs', site_url: 'not a site' }))).toHaveProperty('error')
    expect(parseBrandForm(getter({ name: 'Labs', link: 'x' }))).toHaveProperty('error')
  })
  it('only accepts a call on a known brand', () => {
    const base = { name: 'Golf call', minutes: '30', location: 'google_meet' }
    expect(parseTypeForm(getter({ ...base, brand: 'mvp-golf' }), ['trailhead', 'mvp-golf'])).toHaveProperty('value')
    expect(parseTypeForm(getter({ ...base, brand: 'mvp-golf' }))).toEqual({ error: 'Pick a brand' })
  })
})
