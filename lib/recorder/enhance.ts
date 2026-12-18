// Writes up a recorded call: the same rules and "General meeting" template the
// Trailhead Notes Mac app uses (src/config/trailhead in that repo), so notes
// from the OS and from the app read the same and parse the same (Decisions,
// then Actions as `- [ ] Action (Owner, due date)`). Server only.

import { anthropic, ANTHROPIC_MODELS } from '@/lib/anthropic/client'

/** Who recorded the call, when the recording doesn't say. */
export const DEFAULT_RECORDER_NAME = 'Rob'

/** The rules, with the person who recorded the call named throughout. */
export function enhanceRules(recorderName: string = DEFAULT_RECORDER_NAME): string {
  const name = recorderName.trim() || DEFAULT_RECORDER_NAME
  return ENHANCE_RULES.replaceAll('{{RECORDER}}', name)
}

export const ENHANCE_RULES = `# Trailhead Notes: enhance rules

Where anything further down this prompt disagrees with these rules, these rules win.

## Sources

- The transcript is the record of the call. Write the notes from it.
- Keep every number, price, date, name, quantity, commitment and decision.
- Leave out small talk and filler.
- Never invent anything. If a fact is not in the transcript, it does not go in. If something is unclear, write "[unclear]" and do not guess.

## People

- Transcript lines labelled "You" are {{RECORDER}}, who recorded the call. Refer to them by name as "{{RECORDER}}", never as "Me", "I" or "the user".
- Transcript lines labelled "Them" are the other side. Refer to them as "Them", unless a real name is given in the meeting context or the conversation, in which case use the name.
- The transcript is cut into pieces about 30 seconds long, so the order of "You" and "Them" lines is only roughly right. Work out who said what from the content.
- Never guess who someone is from context.

## Style

- UK English spelling throughout (organise, colour, programme, licence as a noun).
- Never use an em dash or an en dash. Use a comma, a full stop, brackets or the word "to" for ranges.
- Short sections with a heading, and bullets under each heading. No long paragraphs.
- Plain, direct wording. No preamble, no closing remarks, no summary of what you did.
- Keep exact figures, currencies, dates and names as stated.

## Ending

Always finish with these two sections, in this order, even if another instruction asks for different closing sections:

## Decisions

- One bullet per decision that was actually made or agreed. If none were made, write "- None recorded." as a bullet.

## Actions

- One checkbox per action, in this form: \`- [ ] Action (Owner, due date)\`.
- List only actions that someone actually stated or agreed to in the transcript. Do not add follow-ups of your own. A point that still needs clarifying is an open question, not an action.
- Use "{{RECORDER}}" for {{RECORDER}}'s own actions. For the other side use their name if known, otherwise "Them". Put in the brackets only what was stated: owner and date, owner alone, or date alone. If neither was stated, leave the brackets out. Never write a placeholder such as "owner not stated" or "TBD".
- If there are no actions, write "- None recorded." as a bullet.`

export const GENERAL_MEETING_TEMPLATE = `A general business meeting or call.

Write these sections, in this order, each as a "##" heading:

## Summary
2 to 4 bullets: why the call happened and where it landed.

## Discussion
Topic subheadings in the order they came up, each with the detail, numbers and names from the transcript.

## Open questions
Anything raised and left unresolved.

## Decisions
Only decisions that were actually made or clearly agreed.

## Actions
One checkbox per action, as the rules above say.`

export interface EnhanceInput {
  title: string
  /** True when the title is a placeholder and the model should name the call. */
  needsTitle: boolean
  startedAt: string
  durationSeconds: number
  context: string[]
  transcript: string
  /** First name of whoever recorded the call. Defaults to Rob. */
  recorderName?: string | null
}

export interface EnhanceResult {
  title: string
  markdown: string
}

/** Pulls a "Title: ..." first line off the model's answer. */
export function splitTitle(answer: string, fallback: string): EnhanceResult {
  const text = answer.trim()
  const match = text.match(/^title:\s*(.+)\n+/i)
  if (!match) return { title: fallback, markdown: text }
  const title = match[1].replace(/^["'#\s]+|["'\s]+$/g, '').slice(0, 120) || fallback
  return { title, markdown: text.slice(match[0].length).trim() }
}

export async function enhanceCall(input: EnhanceInput): Promise<EnhanceResult> {
  const when = new Date(input.startedAt).toLocaleString('en-GB', {
    timeZone: 'Europe/London',
    dateStyle: 'full',
    timeStyle: 'short',
  })
  const minutes = Math.max(1, Math.round(input.durationSeconds / 60))
  const context = [
    `Call: ${input.title}`,
    `When: ${when} (about ${minutes} min)`,
    ...input.context,
  ].join('\n')

  const ask = input.needsTitle
    ? 'Start your answer with one line "Title: <a short title for this call, under 8 words>", then a blank line, then the notes.'
    : 'Answer with the notes only.'

  const response = await anthropic.messages.create({
    model: ANTHROPIC_MODELS.SONNET,
    // Thinking counts against max_tokens on the Claude 5 family: leave room.
    max_tokens: 16000,
    system: `${enhanceRules(input.recorderName ?? undefined)}\n\n# Template\n\n${GENERAL_MEETING_TEMPLATE}`,
    messages: [
      {
        role: 'user',
        content: `<meeting_context>\n${context}\n</meeting_context>\n\n<transcript>\n${input.transcript}\n</transcript>\n\n${ask}`,
      },
    ],
  })

  const answer = response.content
    .filter((block) => block.type === 'text')
    .map((block) => (block as { text: string }).text)
    .join('\n')
  if (!answer.trim()) throw new Error('The write-up came back empty')
  return splitTitle(answer, input.title)
}
