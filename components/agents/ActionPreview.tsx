import { gbp, prettyJson } from '@/lib/agents/format'

/**
 * Plain-text preview of an agent action's payload, by action type. Agent
 * payloads are untrusted: every value is rendered as a React text node (escaped,
 * never auto-linked), and anything unrecognised falls back to JSON in a <pre>.
 */

type Obj = Record<string, unknown>

function asObj(value: unknown): Obj {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : {}
}

/** Any value as display text. */
export function text(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map((v) => (typeof v === 'object' ? recipient(v) : text(v))).join(', ')
  return prettyJson(value)
}

function recipient(value: unknown): string {
  if (typeof value === 'string') return value
  const o = asObj(value)
  const name = text(o.name)
  const email = text(o.email ?? o.address)
  return name && email ? `${name} <${email}>` : name || email || prettyJson(value)
}

function num(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value.replace(/[£,\s]/g, '')) : Number(value)
  return value === null || value === undefined || value === '' || !Number.isFinite(n) ? null : n
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[72px_1fr] gap-x-3 gap-y-0.5 text-sm sm:grid-cols-[96px_1fr]">
      <div className="pt-0.5 text-xs font-semibold uppercase tracking-wide text-[var(--text-3)]">{label}</div>
      <div className="min-w-0 break-words text-[var(--text)]">{children}</div>
    </div>
  )
}

function Body({ value, max }: { value: unknown; max?: number }) {
  const s = text(value)
  const shown = max && s.length > max ? `${s.slice(0, max)}…` : s
  return (
    <div className="max-h-72 overflow-auto whitespace-pre-wrap rounded-card border border-[var(--border)] bg-[var(--surface-2)] p-3 text-sm text-[var(--text)]">
      {shown || <span className="text-[var(--text-3)]">(empty)</span>}
    </div>
  )
}

export const EMAIL_TYPES = new Set(['send_email', 'draft_email'])

function EmailPreview({ p }: { p: Obj }) {
  return (
    <div className="space-y-2">
      <Row label="To">{text(p.to) || <span className="text-[var(--text-3)]">missing</span>}</Row>
      {p.cc ? <Row label="Cc">{text(p.cc)}</Row> : null}
      <Row label="Subject">{text(p.subject)}</Row>
      <Body value={p.body ?? p.text ?? p.html_text} />
    </div>
  )
}

function CampaignPreview({ p }: { p: Obj }) {
  const recipients = Array.isArray(p.recipients) ? p.recipients : []
  const audience = num(p.audience_size) ?? (recipients.length || null)
  return (
    <div className="space-y-2">
      <Row label="Audience">{audience !== null ? `${audience} recipients` : 'not stated'}</Row>
      <Row label="Subject">{text(p.subject)}</Row>
      <Body value={p.body ?? p.body_sample} max={800} />
      {recipients.length ? (
        <Row label="First 5">
          <ul className="space-y-0.5">
            {recipients.slice(0, 5).map((r, i) => (
              <li key={i}>{recipient(r)}</li>
            ))}
          </ul>
        </Row>
      ) : null}
    </div>
  )
}

function InvoicePreview({ p }: { p: Obj }) {
  const lines = (Array.isArray(p.line_items) ? p.line_items : []).map(asObj)
  const rows = lines.map((l) => {
    const qty = num(l.quantity ?? l.qty) ?? 1
    const unit = num(l.unit_price ?? l.rate ?? l.price) ?? 0
    const amount = num(l.amount) ?? qty * unit
    return { description: text(l.description), qty, unit, amount }
  })
  const subtotal = rows.reduce((s, r) => s + r.amount, 0)
  const vatRate = num(p.vat_rate) ?? 20
  const vat = Math.round(subtotal * vatRate) / 100
  const account = text(p.account_name ?? p.account ?? p.client ?? p.bill_to)
  return (
    <div className="space-y-2">
      <Row label="Account">{account || <span className="text-[var(--text-3)]">not stated</span>}</Row>
      <div className="overflow-x-auto rounded-card border border-[var(--border)]">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-[var(--text-3)]">
              <th className="px-3 py-2">Line</th>
              <th className="px-3 py-2 text-right">Qty</th>
              <th className="px-3 py-2 text-right">Unit</th>
              <th className="px-3 py-2 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-[var(--border)]">
                <td className="px-3 py-2">{r.description}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.qty}</td>
                <td className="px-3 py-2 text-right tabular-nums">{gbp(r.unit)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{gbp(r.amount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-[var(--border)] text-sm">
            <tr><td className="px-3 py-1.5" colSpan={3}>Subtotal</td><td className="px-3 py-1.5 text-right tabular-nums">{gbp(subtotal)}</td></tr>
            <tr><td className="px-3 py-1.5" colSpan={3}>VAT at {vatRate}%</td><td className="px-3 py-1.5 text-right tabular-nums">{gbp(vat)}</td></tr>
            <tr className="font-semibold"><td className="px-3 py-1.5" colSpan={3}>Total</td><td className="px-3 py-1.5 text-right tabular-nums">{gbp(subtotal + vat)}</td></tr>
          </tfoot>
        </table>
      </div>
      <Row label="Due">{text(p.due_date) || 'not stated'}</Row>
      {vatRate === 0 ? (
        <p className="text-xs text-[var(--amber-strong)]">VAT is 0%. Check whether this is a reverse charge supply and that the invoice says so.</p>
      ) : null}
    </div>
  )
}

export default function ActionPreview({ actionType, payload }: { actionType: string; payload: unknown }) {
  const p = asObj(payload)
  if (EMAIL_TYPES.has(actionType)) return <EmailPreview p={p} />
  if (actionType === 'send_campaign') return <CampaignPreview p={p} />
  if (actionType === 'raise_invoice') return <InvoicePreview p={p} />
  return (
    <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-card border border-[var(--border)] bg-[var(--surface-2)] p-3 text-xs text-[var(--text-2)]">
      {prettyJson(payload)}
    </pre>
  )
}
