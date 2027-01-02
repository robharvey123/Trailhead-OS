import { z } from 'zod'

/**
 * The morning brief the Chief of Staff writes for /agents/command. It is saved
 * on its run (agent_runs.metadata.brief), so every brief is kept with the run
 * that wrote it. Pure: shared by the MCP tool, the page and the tests.
 */

export const CHIEF_OF_STAFF_SLUG = 'chief-of-staff'

const text = (max: number) => z.string().trim().min(1).max(max)
const httpsUrl = z
  .string()
  .trim()
  .max(1000)
  .url()
  .refine((url) => url.startsWith('https://'), 'link must start with https://')

const briefItem = z.object({ title: text(120), detail: text(500), link: httpsUrl.optional() }).strict()

export const agentBriefInput = z
  .object({
    headline: text(120),
    priorities: z
      .array(
        z
          .object({
            title: text(100),
            why: text(400),
            action: text(40).optional(),
            link: httpsUrl.optional(),
            hour: z.number().min(7).max(19).describe('When to do it, UK time, 24 hour decimal'),
          })
          .strict()
      )
      .min(1)
      .max(3),
    watch: z.array(briefItem).max(5).default([]),
    handled: z.array(briefItem).max(8).default([]),
  })
  .strict()

export type AgentBrief = z.infer<typeof agentBriefInput>

/** The brief on a run, or null when there is none or it does not fit the shape. */
export function briefFromMetadata(metadata: unknown): AgentBrief | null {
  if (!metadata || typeof metadata !== 'object') return null
  const parsed = agentBriefInput.safeParse((metadata as Record<string, unknown>).brief)
  return parsed.success ? parsed.data : null
}

// ---------------------------------------------------------------------------
// The day drawn as a trail, 07:00 to 19:00 London
// ---------------------------------------------------------------------------

export const TRAIL_START = 7
export const TRAIL_END = 19

/** Decimal London hour of an instant: 13:30 is 13.5. */
export function londonHour(iso: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso))
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0)
  return get('hour') + get('minute') / 60
}

/** Horizontal place of an hour on a trail of this width. Hours outside the day sit at its ends. */
export function trailX(hour: number, width: number, margin: number): number {
  const clamped = Math.min(TRAIL_END, Math.max(TRAIL_START, hour))
  return margin + ((clamped - TRAIL_START) / (TRAIL_END - TRAIL_START)) * (width - 2 * margin)
}

/** Height of the trail line at x. */
export function trailY(x: number, width: number, height: number): number {
  const u = x / width
  return height * (0.66 - 0.16 * Math.sin(u * 5.2 - 0.6) - 0.09 * Math.sin(u * 11 + 1))
}
