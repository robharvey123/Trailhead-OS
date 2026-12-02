import { z } from 'zod'
import {
  RFI_ITEM_TYPES,
  RFI_RESPONSE_STATES,
  SHOW_IF_OPS,
  type RfiItemType,
  type RfiValue,
} from '@/lib/rfi/types'

/**
 * Server-side Zod schemas. Every public payload is parsed here; the browser's
 * own checks are never trusted. Lengths are generous for real answers and
 * tight enough that nobody can park megabytes in a jsonb column.
 */

const short = z.string().max(500)
const long = z.string().max(20000)

export const showIfSchema = z.object({
  item: z.string().regex(/^[a-z][a-z0-9_]*$/).max(80),
  op: z.enum(SHOW_IF_OPS),
  value: z.union([z.boolean(), z.string().max(200), z.array(z.string().max(200)).max(30)]),
})

export const itemOptionsSchema = z
  .object({
    choices: z.array(z.string().trim().min(1).max(200)).max(40).optional(),
    detail_on: z.array(z.string().max(200)).max(40).optional(),
    detail_label: z.string().max(200).optional(),
    item_type: z.enum(['text', 'url']).optional(),
    with_note: z.boolean().optional(),
    allow_no_date: z.boolean().optional(),
  })
  .strip()

const VALUE_SCHEMAS: Record<RfiItemType, z.ZodTypeAny> = {
  text: short,
  longtext: long,
  email: short,
  phone: short,
  url: short,
  date: z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    no_fixed_date: z.boolean().optional(),
  }),
  choice: z.object({ choice: short.nullable(), detail: short.optional() }),
  multichoice: z.object({ choices: z.array(short).max(40), detail: short.optional() }),
  yesno: z.boolean(),
  file: z.null(),
  files: z.null(),
  colours: z.object({
    colours: z.array(z.string().max(20)).max(6),
    not_sure: z.boolean().optional(),
  }),
  contact: z.object({ name: short.optional(), email: short.optional(), phone: short.optional() }),
  address: z.object({ line1: short.optional(), line2: short.optional(), town: short.optional(), postcode: short.optional() }),
  list: z.object({
    rows: z.array(z.object({ text: short, note: short.optional() })).max(50),
  }),
  access: z.object({ service: short.optional(), holder: short.optional(), note: z.string().max(2000).optional() }),
}

/** Parse a value for an item type. Returns null for "no value". Throws a ZodError on a bad shape. */
export function parseValue(type: RfiItemType, raw: unknown): RfiValue {
  if (raw === null || raw === undefined) return null
  return VALUE_SCHEMAS[type].parse(raw) as RfiValue
}

/** Body of POST /api/rfi-link/{token}/answer */
export const answerBodySchema = z.object({
  item_id: z.string().uuid(),
  state: z.enum(RFI_RESPONSE_STATES),
  value: z.unknown().optional(),
  help_note: z.string().max(2000).nullable().optional(),
})

export const uploadBodySchema = z.object({
  item_id: z.string().uuid(),
  file_name: z.string().min(1).max(255),
  mime_type: z.string().max(200).optional(),
  size_bytes: z.number().int().positive(),
})

export const confirmUploadBodySchema = z.object({
  item_id: z.string().uuid(),
  path: z.string().min(1).max(600),
  file_name: z.string().min(1).max(255),
  mime_type: z.string().max(200).optional(),
})

export const submitBodySchema = z.object({ confirm_missing: z.boolean().optional() })

/* ---------------- admin ---------------- */

export const builderItemSchema = z.object({
  id: z.string().uuid().nullable(),
  library_item_id: z.string().uuid().nullable(),
  section_key: z.string().min(1).max(80),
  section_title: z.string().min(1).max(200),
  key: z.string().regex(/^[a-z][a-z0-9_]*$/).max(80),
  label: z.string().trim().min(1).max(300),
  help_text: z.string().max(1000).nullable(),
  example_text: z.string().max(500).nullable(),
  type: z.enum(RFI_ITEM_TYPES),
  options: itemOptionsSchema.nullable(),
  show_if: showIfSchema.nullable(),
  is_sensitive: z.boolean(),
  enabled: z.boolean(),
  required: z.boolean(),
  sort_order: z.number().int(),
  is_custom: z.boolean(),
})

export const overrideSchema = z.object({
  key: z.string().min(1),
  enabled: z.boolean().optional(),
  required: z.boolean().optional(),
  label: z.string().trim().min(1).max(300).optional(),
  help_text: z.string().max(1000).nullable().optional(),
})

export const customItemSchema = z.object({
  section_key: z.string().min(1),
  label: z.string().trim().min(1).max(300),
  type: z.enum(RFI_ITEM_TYPES),
  help_text: z.string().max(1000).nullable().optional(),
  example_text: z.string().max(500).nullable().optional(),
  options: itemOptionsSchema.nullable().optional(),
  show_if: showIfSchema.nullable().optional(),
  required: z.boolean().optional(),
  key: z.string().regex(/^[a-z][a-z0-9_]*$/).max(80).optional(),
})

const optionalEmail = z
  .union([z.string().trim().email(), z.literal('')])
  .nullable()
  .optional()
  .transform((v) => (v ? v : null))

const optionalPhone = z
  .string()
  .trim()
  .max(40)
  .nullable()
  .optional()
  .transform((v) => (v ? v : null))

export const createRequestSchema = z.object({
  /** Optional: a first-contact request can go out before an account exists. */
  account_id: z.string().uuid().nullable().optional(),
  client_name: z.string().trim().max(200).nullable().optional(),
  engagement_id: z.string().uuid().nullable().optional(),
  project_id: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(1).max(300).optional(),
  preset_key: z.string().min(1).max(80).optional(),
  recipient_name: z.string().trim().max(200).nullable().optional(),
  recipient_email: optionalEmail,
  recipient_phone: optionalPhone,
  approver_name: z.string().trim().max(200).nullable().optional(),
  approver_email: optionalEmail,
  intro_message: z.string().max(5000).nullable().optional(),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  reminders_enabled: z.boolean().optional(),
  reminder_after_days: z.number().int().min(1).max(60).optional(),
  strict_required: z.boolean().optional(),
  from_name: z.string().trim().min(1).max(200).optional(),
  from_email: z.string().trim().email().optional(),
  from_phone: z.string().trim().min(1).max(50).optional(),
  /** Full builder state. When present it replaces the preset snapshot. */
  items: z.array(builderItemSchema).max(400).optional(),
  overrides: z.array(overrideSchema).max(400).optional(),
  custom_items: z.array(customItemSchema).max(100).optional(),
})
export type CreateRequestInput = z.infer<typeof createRequestSchema>

export const updateRequestSchema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  account_id: z.string().uuid().nullable().optional(),
  client_name: z.string().trim().max(200).nullable().optional(),
  engagement_id: z.string().uuid().nullable().optional(),
  project_id: z.string().uuid().nullable().optional(),
  intro_message: z.string().max(5000).nullable().optional(),
  recipient_name: z.string().trim().max(200).nullable().optional(),
  recipient_email: optionalEmail,
  recipient_phone: optionalPhone,
  approver_name: z.string().trim().max(200).nullable().optional(),
  approver_email: optionalEmail,
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  reminders_enabled: z.boolean().optional(),
  reminder_after_days: z.number().int().min(1).max(60).optional(),
  strict_required: z.boolean().optional(),
  from_name: z.string().trim().min(1).max(200).optional(),
  from_email: z.string().trim().email().optional(),
  from_phone: z.string().trim().min(1).max(50).optional(),
})
export type UpdateRequestInput = z.infer<typeof updateRequestSchema>
