/** "15 to 21 Dec", "28 Nov to 4 Dec". Shared by the report pages (server and client). */
export function shortRange(start: string, end: string): string {
  const a = new Date(`${start}T00:00:00Z`)
  const b = new Date(`${end}T00:00:00Z`)
  const day = (x: Date) => x.getUTCDate()
  const mon = (x: Date) => x.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })
  if (start === end) return `${day(a)} ${mon(a)}`
  if (a.getUTCMonth() === b.getUTCMonth() && a.getUTCFullYear() === b.getUTCFullYear()) return `${day(a)} to ${day(b)} ${mon(b)}`
  return `${day(a)} ${mon(a)} to ${day(b)} ${mon(b)}`
}
