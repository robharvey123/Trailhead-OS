/** Everyone on a message except us, to offer their Drive folders first. */
export function otherParties(
  m: { from_address?: string | null; to_addresses?: string[] | null; cc_addresses?: string[] | null },
  self: Set<string>
): string[] {
  const all = [m.from_address, ...(m.to_addresses ?? []), ...(m.cc_addresses ?? [])]
    .map((e) => (e ?? '').trim().toLowerCase())
    // "Name <a@b.com>" → a@b.com
    .map((e) => e.match(/<([^>]+)>/)?.[1] ?? e)
    .filter((e) => e.includes('@') && !self.has(e))
  return Array.from(new Set(all))
}
