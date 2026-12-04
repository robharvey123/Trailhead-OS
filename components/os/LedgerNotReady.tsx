/** Shown on the ledger pages until the ledger migration has been run. */
export default function LedgerNotReady({ error }: { error?: string }) {
  return (
    <div className="os-card p-6 text-sm text-[color:var(--text-2)]">
      <p className="font-semibold text-[color:var(--text)]">The ledger is not set up yet.</p>
      <p className="mt-2">
        Run <code>supabase/migrations/20261205100000_books_ledger.sql</code> in the Supabase SQL editor, then reload this page.
      </p>
      {error ? <p className="mt-2 text-xs text-[color:var(--text-3)]">{error}</p> : null}
    </div>
  )
}
