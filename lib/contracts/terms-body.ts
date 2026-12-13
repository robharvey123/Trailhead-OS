import { z } from 'zod'

/** Term overrides as sent from the OS. Blank fields fall back to the template default. */
export const TermsBody = z
  .object({
    start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    initial_term_months: z.number().int().min(0).max(120).optional(),
    notice_days: z.number().int().min(0).max(365).optional(),
    uptime_percent: z.number().min(0).max(100).optional(),
    response_hours: z.number().min(0).max(720).optional(),
    payment_days: z.number().int().min(0).max(365).optional(),
    liability_months: z.number().int().min(1).max(120).optional(),
  })
  .strict()
