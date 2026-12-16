/**
 * The part of a task description worth pasting into another tool.
 *
 * Tasks that carry a ready-made prompt (e.g. a Claude Code brief) put a short
 * note first, then a line that is just `---`, then the prompt. Everything after
 * the first such line is the prompt. Without a separator the whole description
 * is returned.
 */
export function extractPrompt(description: string | null | undefined): { text: string; hasSeparator: boolean } {
  const raw = (description ?? '').replace(/\r\n/g, '\n')
  const lines = raw.split('\n')
  const sep = lines.findIndex((l) => l.trim() === '---')
  if (sep === -1) return { text: raw.trim(), hasSeparator: false }
  const after = lines.slice(sep + 1).join('\n').trim()
  // A trailing `---` with nothing after it: fall back to the whole text.
  if (!after) return { text: raw.trim(), hasSeparator: false }
  return { text: after, hasSeparator: true }
}
