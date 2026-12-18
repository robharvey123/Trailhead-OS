import { PendingButton } from '@/components/growth/PendingButton'

/**
 * Download or email the client search report PDF for one site. The email goes
 * from Rob's Gmail only when he presses Send, to the addresses in the form.
 */
export default function ClientReportCard({
  siteId,
  siteName,
  defaultTo,
  firstName,
  sendAction,
}: {
  siteId: string
  siteName: string
  defaultTo: string
  firstName: string | null
  sendAction: (formData: FormData) => Promise<void>
}) {
  const pdf = `/api/growth/client-report/${siteId}`
  const defaultMessage = [
    `Hi ${firstName ?? 'there'},`,
    `Here's how ${siteName} has done online over the last 28 days, from Google searches to what visitors did on the site. The headlines are below and the full report is attached.`,
    'Happy to talk any of it through.',
    'Best,\nRob Harvey\nTrailhead Holdings Ltd',
  ].join('\n\n')

  return (
    <section id="client-report" className="os-card scroll-mt-20 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[color:var(--text)]">Client report</h2>
          <p className="text-xs text-[color:var(--text-3)]">
            A PDF of the last 28 days in plain English: Google search results, quick wins, and (when Google Analytics is linked) a visual page on who
            visited, where they came from and what they did. Every chart has a &quot;how to read it&quot; line. Internal notes and PR links are left out.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={pdf} target="_blank" rel="noopener" className="btn btn-secondary btn-sm">
            Preview
          </a>
          <a href={`${pdf}?download=1`} className="btn btn-primary btn-sm">
            Download PDF
          </a>
        </div>
      </div>

      <details className="mt-4 border-t border-[color:var(--border)] pt-4">
        <summary className="cursor-pointer text-sm font-semibold text-[color:var(--text)]">Email it to the client</summary>
        <form action={sendAction} className="mt-3 grid gap-3">
          <label className="text-xs text-[color:var(--text-2)]">
            To
            <input name="to" defaultValue={defaultTo} required placeholder="name@client.co.uk" className="os-input mt-1 w-full" />
          </label>
          <label className="text-xs text-[color:var(--text-2)]">
            Cc (optional)
            <input name="cc" placeholder="Separate addresses with commas" className="os-input mt-1 w-full" />
          </label>
          <label className="text-xs text-[color:var(--text-2)]">
            Subject
            <input
              name="subject"
              required
              maxLength={200}
              defaultValue={`${siteName}: your website report`}
              className="os-input mt-1 w-full"
            />
          </label>
          <label className="text-xs text-[color:var(--text-2)]">
            Message
            <textarea name="message" rows={8} defaultValue={defaultMessage} className="os-input mt-1 w-full" />
          </label>
          <p className="text-xs text-[color:var(--text-3)]">
            Sends from your Gmail with the PDF attached and the short version of the report under your message. Preview the PDF first.
          </p>
          <div>
            <PendingButton pendingLabel="Sending…" variant="primary">Send report</PendingButton>
          </div>
        </form>
      </details>
    </section>
  )
}
