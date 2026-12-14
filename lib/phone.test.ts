import { describe, expect, it } from 'vitest'
import { dialNumber, telHref, whatsAppHref, whatsAppNumber, whatsAppWebHref } from './phone'

describe('dialNumber', () => {
  it('normalises UK mobiles and landlines to +44', () => {
    expect(dialNumber('07700 900123')).toBe('+447700900123')
    expect(dialNumber('(01277) 123 456')).toBe('+441277123456')
    expect(dialNumber('0044 7700 900123')).toBe('+447700900123')
    expect(dialNumber('44 7700 900123')).toBe('+447700900123')
  })

  it('keeps international numbers that already have a +', () => {
    expect(dialNumber('+49 30 1234567')).toBe('+49301234567')
    expect(dialNumber('+44 (0)20 7946 0018')).toBe('+442079460018')
  })

  it('drops extensions', () => {
    expect(dialNumber('01277 123456 ext 22')).toBe('+441277123456')
  })

  it('returns null for empty input', () => {
    expect(dialNumber('')).toBeNull()
    expect(dialNumber(null)).toBeNull()
    expect(telHref('n/a')).toBeNull()
    expect(telHref('07700 900123')).toBe('tel:+447700900123')
  })
})

describe('whatsAppNumber', () => {
  it('gives bare international digits for mobiles', () => {
    expect(whatsAppNumber('07700 900123')).toBe('447700900123')
    expect(whatsAppNumber('+49 151 2345678')).toBe('491512345678')
    expect(whatsAppHref('07700 900123')).toBe('whatsapp://send?phone=447700900123')
    expect(whatsAppWebHref('07700 900123')).toBe('https://wa.me/447700900123')
  })

  it('skips UK landlines and numbers it cannot put in international form', () => {
    expect(whatsAppNumber('(01277) 123 456')).toBeNull()
    expect(whatsAppNumber('+44 (0)20 7946 0018')).toBeNull()
    expect(whatsAppNumber('999')).toBeNull()
    expect(whatsAppHref(null)).toBeNull()
  })
})
