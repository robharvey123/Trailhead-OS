import { z } from 'zod'
import { anthropic, ANTHROPIC_MODELS } from '@/lib/anthropic/client'
import type { Message } from '@anthropic-ai/sdk/resources/messages'

/**
 * Turns the internal Growth fix titles ("Push the near-wins", "Make
 * /areas/epping/ the Epping page") into one plain-English line a client
 * understands, for the "Improvements made" and "Working on next" lists.
 * The internal detail is only context for the model; it never reaches the
 * PDF. Any failure falls back to the original titles, so the report always
 * builds.
 */

// Local copies of the ai.ts helpers: importing ai.ts pulls in the service Supabase client.
const stripFences = (text: string) => text.replace(/^```(?:json)?\n?/i, '').replace(/\n?```$/, '').trim()
const textOf = (response: Message) => {
  const block = response.content.find((b) => b.type === 'text')
  return block && block.type === 'text' ? block.text : ''
}

export interface FixForWording {
  title: string
  detail: string | null
}

const Schema = z.object({ lines: z.array(z.string().min(1)) })

const SYSTEM = `You rewrite internal website work items into plain English for a monthly report sent to a small business owner who is not technical.

For each item you get its internal title and internal notes. Write ONE short line (max 20 words) saying what was done or will be done, and in a few words why it helps the business get found or contacted.

Rules:
- No jargon: never say SEO, SERP, canonical, redirect, schema, meta, slug, URL path, CTR, impressions, near-wins, PR, merge or GSC. Say "Google", "search results", "page", "web address".
- Never show raw paths like /areas/epping/. Say "the Epping page".
- Use only facts in the title and notes. Never invent numbers, results or promises.
- No em dashes. UK spelling. No full stop needed at the end.
- Keep the same order and the same number of items.
- Write "done" items in the past tense ("Added...", "Rewrote...") and "next" items as plans ("Fixing...", "Adding...").

Return strict JSON only, no preamble, no code fences: { "lines": string[] }`

export function buildWordingPrompt(siteName: string, kind: 'done' | 'next', fixes: FixForWording[]): string {
  const items = fixes.map((f, i) => `${i + 1}. Title: ${f.title}\n   Notes: ${(f.detail ?? '').slice(0, 600).replace(/\s+/g, ' ')}`)
  return `Business: ${siteName}\nThese are "${kind}" items.\n\n${items.join('\n')}`
}

/** Parse the model's answer; null unless it is one usable line per item. */
export function parseWording(text: string, expected: number): string[] | null {
  try {
    const parsed = Schema.safeParse(JSON.parse(stripFences(text)))
    if (!parsed.success || parsed.data.lines.length !== expected) return null
    const lines = parsed.data.lines.map((l) => l.replace(/\s*[—–]\s*/g, ', ').trim().replace(/\.$/, ''))
    return lines.every((l) => l.length > 0 && l.length <= 200) ? lines : null
  } catch {
    return null
  }
}

async function rewrite(siteName: string, kind: 'done' | 'next', fixes: FixForWording[]): Promise<string[]> {
  const fallback = fixes.map((f) => f.title)
  if (fixes.length === 0 || !process.env.ANTHROPIC_API_KEY) return fallback
  try {
    const response = await anthropic.messages.create({
      model: ANTHROPIC_MODELS.SONNET,
      // Headroom: thinking counts against max_tokens on the Claude 5 models.
      max_tokens: 4000,
      system: SYSTEM,
      messages: [{ role: 'user', content: buildWordingPrompt(siteName, kind, fixes) }],
    })
    return parseWording(textOf(response), fixes.length) ?? fallback
  } catch {
    return fallback
  }
}

/** Plain-English versions of the done and next lists, falling back to the titles. */
export async function plainFixLines(
  siteName: string,
  done: FixForWording[],
  next: FixForWording[]
): Promise<{ done: string[]; next: string[] }> {
  const [d, n] = await Promise.all([rewrite(siteName, 'done', done), rewrite(siteName, 'next', next)])
  return { done: d, next: n }
}
