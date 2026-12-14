import { describe, expect, it } from 'vitest'
import { buildRawMessage } from './gmail'

function decodeRaw(raw: string): string {
  return Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
}

describe('buildRawMessage', () => {
  const sig = '<table>\r\n  <tr><td><a href="https://app.trailheadholdings.uk/book/rob">Book a call with me</a></td></tr>\r\n</table>'

  it('base64-encodes both body parts with CRLF line endings only', () => {
    const { raw, html } = buildRawMessage({ to: 'a@example.com', subject: 'Test', body: `<p>Hi</p><br><br>${sig}` })
    const mime = decodeRaw(raw)
    expect(mime.match(/Content-Transfer-Encoding: base64/g)).toHaveLength(2)
    expect(mime).not.toMatch(/[^\r]\n/)
    expect(mime.split('\r\n').every((line) => line.length <= 998)).toBe(true)
    const htmlPart = mime.split('Content-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n')[1].split('\r\n--')[0]
    expect(Buffer.from(htmlPart.replace(/\r\n/g, ''), 'base64').toString('utf8')).toBe(html)
    expect(html).toContain('Book a call with me')
  })

  it('keeps attachments in a multipart/mixed wrapper', () => {
    const { raw } = buildRawMessage({
      to: 'a@example.com', subject: 'File', body: '<p>See attached</p>',
      attachments: [{ filename: 'a.txt', contentType: 'text/plain', dataBase64: Buffer.from('x'.repeat(200)).toString('base64') }],
    })
    const mime = decodeRaw(raw)
    expect(mime).toContain('Content-Type: multipart/mixed')
    expect(mime).toContain('Content-Disposition: attachment; filename="a.txt"')
    expect(mime).not.toMatch(/[^\r]\n/)
  })
})
