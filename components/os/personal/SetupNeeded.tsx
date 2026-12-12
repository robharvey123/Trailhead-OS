/** Shown on every Personal page until the SQL has been run. */
export default function SetupNeeded() {
  return (
    <div className="os-card p-5 text-sm text-[color:var(--text-2)]">
      The personal finance tables are not set up yet. Run <code>20261212120000_personal_finance.sql</code> in the Supabase SQL editor, then reload.
    </div>
  )
}
