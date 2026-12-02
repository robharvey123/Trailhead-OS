import { z } from 'zod'
import { findAccountByExactName } from '@/lib/cowork-api'
import { exportSections, toMarkdown, type ExportInput } from '@/lib/rfi/export'
import { customItemSchema, overrideSchema } from '@/lib/rfi/schemas'
import {
  RfiError,
  applyOverrides,
  builderItemsFromDetail,
  createRequest,
  getRequestDetail,
  issueLink,
  listRequests,
  revokeLink,
  replaceItems,
  type RfiDetail,
} from '@/lib/rfi/server'
import { RFI_REQUEST_STATUSES, STATUS_LABEL } from '@/lib/rfi/types'
import { whatsappMessage, whatsappUrl } from '@/lib/rfi/whatsapp'

/**
 * Cowork helpers for information requests. Shared by the /api/cowork/rfis
 * routes and the MCP tools. The raw client link is returned only when one is
 * minted (create_rfi, regenerate_rfi_link); reads never include it.
 */

export const rfiId = z.string().uuid()

export const coworkCreateRfiSchema = z
  .object({
    account_id: z.string().uuid().optional(),
    account_name: z.string().min(1).optional(),
    client_name: z.string().min(1).max(200).optional(),
    engagement_id: z.string().uuid().nullable().optional(),
    project_id: z.string().uuid().nullable().optional(),
    title: z.string().min(1).max(300).optional(),
    preset_key: z.string().min(1).optional(),
    recipient_name: z.string().max(200).nullable().optional(),
    recipient_email: z.string().email().nullable().optional(),
    recipient_phone: z.string().max(40).nullable().optional(),
    due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    intro_message: z.string().max(5000).nullable().optional(),
    strict_required: z.boolean().optional(),
    reminders_enabled: z.boolean().optional(),
    overrides: z.array(overrideSchema).max(400).optional(),
    custom_items: z.array(customItemSchema).max(100).optional(),
    create_link: z.boolean().optional(),
  })
  .refine((v) => v.account_id || v.account_name || v.client_name || v.recipient_name, {
    message: 'Give account_id or account_name, or client_name (or recipient_name) for a first contact with no account yet.',
  })

export type CoworkCreateRfiInput = z.infer<typeof coworkCreateRfiSchema>

export const coworkUpdateItemsSchema = z.object({
  overrides: z.array(overrideSchema).max(400).optional(),
  custom_items: z.array(customItemSchema).max(100).optional(),
})

async function resolveAccountId(input: { account_id?: string; account_name?: string }): Promise<string> {
  if (input.account_id) return input.account_id
  const account = await findAccountByExactName(input.account_name ?? '')
  if (!account) throw new RfiError(`No sales account is called "${input.account_name}". Use find_account first.`, 404)
  return account.id
}

export async function listCoworkRfis(filters: { status?: string | null; account_id?: string | null; account_name?: string | null; include_archived?: boolean; limit?: number }) {
  const status = filters.status && (RFI_REQUEST_STATUSES as readonly string[]).includes(filters.status) ? (filters.status as (typeof RFI_REQUEST_STATUSES)[number]) : undefined
  const accountId = filters.account_id || (filters.account_name ? await resolveAccountId({ account_name: filters.account_name }) : undefined)
  const rows = await listRequests({ status, account_id: accountId, include_archived: filters.include_archived, limit: filters.limit ?? 50 })
  return {
    requests: rows.map((row) => {
      const copy: Partial<typeof row> = { ...row }
      delete copy.link_url
      return { ...copy, status_label: STATUS_LABEL[row.status] }
    }),
  }
}

function exportInput(detail: RfiDetail): ExportInput {
  return {
    title: detail.request.title,
    accountName: detail.account?.name ?? detail.request.client_name ?? detail.request.recipient_name ?? 'Client',
    recipientName: detail.request.recipient_name,
    submittedAt: detail.request.submitted_at,
    items: detail.items,
    responses: detail.responses,
    files: detail.files,
  }
}

export async function getCoworkRfi(id: string) {
  const detail = await getRequestDetail(id)
  const r = detail.request
  return {
    id: r.id,
    title: r.title,
    status: r.status,
    status_label: STATUS_LABEL[r.status],
    account: detail.account,
    client_name: detail.request.client_name,
    engagement: detail.engagement,
    project: detail.project,
    recipient_name: r.recipient_name,
    recipient_email: r.recipient_email,
    recipient_phone: r.recipient_phone,
    due_date: r.due_date,
    link_state: detail.link_state,
    link_expires_at: r.token_expires_at,
    first_opened_at: r.first_opened_at,
    last_activity_at: r.last_activity_at,
    submitted_at: r.submitted_at,
    progress: detail.progress,
    items: builderItemsFromDetail(detail).map((i) => ({
      key: i.key,
      section: i.section_title,
      label: i.label,
      type: i.type,
      enabled: i.enabled,
      required: i.required,
      is_custom: i.is_custom,
      answered: Boolean(i.has_answer),
    })),
    answers: exportSections(exportInput(detail)),
    os_url: `/rfi/${r.id}`,
  }
}

export async function createCoworkRfi(input: CoworkCreateRfiInput) {
  const accountId = input.account_id || input.account_name ? await resolveAccountId(input) : null
  const { request, items } = await createRequest({
    account_id: accountId,
    client_name: accountId ? null : (input.client_name ?? null),
    engagement_id: input.engagement_id ?? null,
    project_id: input.project_id ?? null,
    title: input.title,
    preset_key: input.preset_key,
    recipient_name: input.recipient_name ?? null,
    recipient_email: input.recipient_email ?? null,
    recipient_phone: input.recipient_phone ?? null,
    approver_email: null,
    due_date: input.due_date ?? null,
    intro_message: input.intro_message ?? undefined,
    strict_required: input.strict_required,
    reminders_enabled: input.reminders_enabled ?? true,
    overrides: input.overrides,
    custom_items: input.custom_items,
  })
  const link = input.create_link === false ? null : await issueLink(request.id)
  return {
    id: request.id,
    title: request.title,
    status: link ? 'sent' : request.status,
    items_total: items,
    /** Shown once. Store it or share it now; later reads never include it. */
    link_url: link?.url ?? null,
    link_expires_at: link?.expires_at ?? null,
    /** wa.me link with the message prefilled. Rob presses send in WhatsApp. */
    whatsapp_url: link ? waFor(request, link.url) : null,
    os_url: `/rfi/${request.id}`,
  }
}

export async function updateCoworkRfiItems(id: string, input: z.infer<typeof coworkUpdateItemsSchema>) {
  const detail = await getRequestDetail(id)
  if (detail.request.status === 'closed') throw new RfiError('This request is closed. Reopen it in the OS first.', 409)
  const next = applyOverrides(builderItemsFromDetail(detail), input.overrides ?? [], input.custom_items ?? [])
  const result = await replaceItems(id, next)
  return {
    id,
    title: detail.request.title,
    items_on: result.items.filter((i) => i.enabled).length,
    required: result.items.filter((i) => i.enabled && i.required).length,
    kept_disabled: result.kept_disabled,
  }
}

export async function regenerateCoworkRfiLink(id: string) {
  const detail = await getRequestDetail(id)
  const link = await issueLink(id)
  return {
    id,
    title: detail.request.title,
    link_url: link.url,
    link_expires_at: link.expires_at,
    whatsapp_url: waFor(detail.request, link.url),
    previous_link_revoked: detail.link_state !== 'none' }
}

function waFor(r: { recipient_name: string | null; recipient_phone: string | null; title: string; from_name: string; due_date: string | null }, url: string): string {
  return whatsappUrl(r.recipient_phone, whatsappMessage({ recipientName: r.recipient_name, title: r.title, fromName: r.from_name, url, dueDate: r.due_date }))
}

export async function revokeCoworkRfiLink(id: string) {
  const detail = await getRequestDetail(id)
  const result = await revokeLink(id)
  return { id, title: detail.request.title, ...result }
}

export async function getCoworkRfiExport(id: string) {
  const detail = await getRequestDetail(id)
  return { id, title: detail.request.title, status: detail.request.status, markdown: toMarkdown(exportInput(detail)) }
}
