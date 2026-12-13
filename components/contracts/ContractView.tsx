import type { RenderedContract } from '@/lib/contracts/types'
import { money } from '@/lib/contracts/render'

/**
 * The agreement as readable HTML: parties, numbered clauses, Schedule 1 and the
 * other schedules. Used on the proposal accept flow, the standalone signing
 * page and the OS contract page. Uses only the shared colour tokens, so it
 * sits in both the OS and the client-facing (.thmock) pages.
 */
export default function ContractView({ doc }: { doc: RenderedContract }) {
  const sv = doc.services
  const party = (label: string, p: RenderedContract['provider']) => (
    <div className="rounded-[10px] border border-[color:var(--border)] p-3 text-sm">
      <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[color:var(--text-3)]">{label}</p>
      <p className="mt-1 font-semibold text-[color:var(--text)]">{p.legal_name}</p>
      {p.company_number ? <p className="text-[color:var(--text-2)]">Company number {p.company_number}</p> : null}
      {p.address ? <p className="text-[color:var(--text-2)]">{p.address}</p> : null}
      {p.email ? <p className="text-[color:var(--text-2)]">{p.email}</p> : null}
    </div>
  )

  return (
    <article className="space-y-5 text-sm leading-relaxed text-[color:var(--text-2)]">
      <header>
        <h3 className="text-xl font-bold tracking-tight text-[color:var(--text)]">{doc.title}</h3>
        <p className="text-xs text-[color:var(--text-3)]">Reference {doc.reference}</p>
      </header>
      <div className="grid gap-3 sm:grid-cols-2">
        {party('Provider', doc.provider)}
        {party('Client', doc.client)}
      </div>
      <p>{doc.intro}</p>

      {doc.sections.map((section) => (
        <section key={section.number}>
          <h4 className="mb-2 font-semibold text-[color:var(--text)]">
            {section.number}. {section.heading}
          </h4>
          <div className="space-y-2">
            {section.paragraphs.map((p, i) => (
              <div key={i}>
                <p className="flex gap-3">
                  {p.number ? <span className="w-8 shrink-0 tabular-nums text-[color:var(--text-3)]">{p.number}</span> : null}
                  <span>{p.text}</span>
                </p>
                {p.bullets.length > 0 ? (
                  <ul className="ml-11 mt-1 list-disc space-y-1 pl-4">
                    {p.bullets.map((b, j) => (
                      <li key={j}>{b}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      ))}

      <section>
        <h4 className="mb-2 font-semibold text-[color:var(--text)]">Schedule 1. Services and fees</h4>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[420px] text-left text-sm">
            <thead>
              <tr className="border-b border-[color:var(--border)] text-[11px] uppercase tracking-[0.1em] text-[color:var(--text-3)]">
                <th className="py-2 pr-3 font-semibold">Service</th>
                <th className="py-2 pr-3 text-right font-semibold">Qty</th>
                <th className="py-2 pr-3 text-right font-semibold">Price</th>
                <th className="py-2 text-right font-semibold">Amount</th>
              </tr>
            </thead>
            <tbody>
              {sv.lines.map((line, i) => (
                <tr key={i} className="border-b border-[color:var(--border)] align-top">
                  <td className="py-2 pr-3">
                    <span className="text-[color:var(--text)]">{line.title}</span>
                    {line.detail ? <span className="mt-0.5 block text-xs text-[color:var(--text-3)]">{line.detail}</span> : null}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">{line.qty}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{money(line.unit_price)}</td>
                  <td className="py-2 text-right tabular-nums text-[color:var(--text)]">
                    {line.amount === 0 ? 'Included' : `${money(line.amount)}${line.monthly ? ' a month' : ''}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <dl className="ml-auto mt-3 max-w-xs space-y-1">
          {sv.one_off_subtotal > 0 ? (
            <div className="flex justify-between font-semibold text-[color:var(--text)]">
              <dt>One-off total{sv.vat_rate > 0 ? ` incl. VAT (${sv.vat_rate}%)` : ''}</dt>
              <dd className="tabular-nums">{money(sv.one_off_total)}</dd>
            </div>
          ) : null}
          {sv.monthly_subtotal > 0 ? (
            <div className="flex justify-between font-semibold text-[color:var(--text)]">
              <dt>Monthly{sv.vat_rate > 0 ? ` incl. VAT (${sv.vat_rate}%)` : ''}</dt>
              <dd className="tabular-nums">{money(sv.monthly_total)}</dd>
            </div>
          ) : null}
        </dl>
        {sv.payment_terms ? <p className="mt-3">Payment: {sv.payment_terms}</p> : null}
      </section>

      {doc.schedules.map((section) => (
        <section key={section.number}>
          <h4 className="mb-2 font-semibold text-[color:var(--text)]">
            Schedule {section.number}. {section.heading}
          </h4>
          <div className="space-y-2">
            {section.paragraphs.map((p, i) => (
              <div key={i}>
                {p.text ? <p>{p.text}</p> : null}
                {p.bullets.length > 0 ? (
                  <ul className="mt-1 list-disc space-y-1 pl-5">
                    {p.bullets.map((b, j) => (
                      <li key={j}>{b}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      ))}
    </article>
  )
}
