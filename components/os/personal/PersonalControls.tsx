'use client'

import { useState } from 'react'
import ConfirmDialog from '@/components/os/ConfirmDialog'
import { ResultLine, useBuildAction } from '@/components/os/build/useBuildAction'
import {
  addExchangeAction,
  addManualAction,
  addWalletAction,
  listBanksAction,
  removeAccountAction,
  removeConnectionAction,
  reviewDlaAction,
  setAccountKindAction,
  setCategoryAction,
  setIncludedAction,
  setStatementBalanceAction,
  uploadStatementAction,
  startBankConnectAction,
  syncNowAction,
  updateManualValueAction,
} from '@/app/(os)/personal/actions'
import { ACCOUNT_KIND_LABEL, CATEGORIES, MANUAL_KINDS, type AccountKind } from '@/lib/personal/core'

const fieldLabel = 'field-label block'
const input = 'os-input mt-1.5 w-full'

export function SyncButton({ connectionId, label = 'Sync now', small = false }: { connectionId?: string; label?: string; small?: boolean }) {
  const { pending, result, run } = useBuildAction()
  return (
    <div className="flex flex-col items-end gap-1">
      <button type="button" className={`btn btn-secondary ${small ? 'btn-sm' : ''}`} disabled={pending} onClick={() => run(() => syncNowAction(connectionId))}>
        {pending ? 'Syncing...' : label}
      </button>
      <ResultLine result={result} />
    </div>
  )
}

export function ConnectBankForm({ configured }: { configured: boolean }) {
  const [country, setCountry] = useState('IE')
  const [banks, setBanks] = useState<string[] | null>(null)
  const [bank, setBank] = useState('')
  const [filter, setFilter] = useState('')
  const { pending, result, run } = useBuildAction()

  function loadBanks(cc: string) {
    run(async () => {
      const r = await listBanksAction(cc)
      setBanks(r.banks)
      return r.ok ? { ok: true, message: `${r.banks.length} banks available.` } : { ok: false, message: r.message }
    })
  }

  const shown = (banks ?? []).filter((b) => b.toLowerCase().includes(filter.toLowerCase())).slice(0, 200)

  if (!configured) {
    return (
      <p className="text-sm text-[color:var(--text-2)]">
        Bank links need a free Enable Banking app. Add <code>ENABLE_BANKING_APP_ID</code> and <code>ENABLE_BANKING_PRIVATE_KEY</code> in Vercel, then reload. The steps are in docs/PERSONAL.md.
      </p>
    )
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[140px_1fr_auto] sm:items-end">
        <label className="text-sm">
          <span className={fieldLabel}>Country</span>
          <select className={input} value={country} onChange={(e) => { setCountry(e.target.value); setBanks(null); setBank('') }}>
            <option value="IE">Ireland</option>
            <option value="LT">Lithuania (Revolut EU)</option>
          </select>
        </label>
        {banks ? (
          <label className="text-sm">
            <span className={fieldLabel}>Bank</span>
            <input className={input} placeholder="Search, for example Revolut, Barclays, Monzo" value={filter} onChange={(e) => setFilter(e.target.value)} list="personal-banks" />
            <datalist id="personal-banks">{shown.map((b) => <option key={b} value={b} />)}</datalist>
          </label>
        ) : (
          <div className="text-sm text-[color:var(--text-2)]">Load the list of banks, then pick yours.</div>
        )}
        {banks ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending || !banks.includes(filter)}
            onClick={() => {
              setBank(filter)
              run(async () => {
                const r = await startBankConnectAction(filter, country)
                if (r.ok && r.url) window.location.assign(r.url)
                return r
              })
            }}
          >
            {pending && bank ? 'Opening bank...' : 'Connect'}
          </button>
        ) : (
          <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => loadBanks(country)}>
            {pending ? 'Loading...' : 'Choose bank'}
          </button>
        )}
      </div>
      <p className="text-xs text-[color:var(--text-3)]">
        You sign in at your bank and approve read-only access. Nothing here can move money. Consent lasts 90 to 180 days depending on the bank, then you press Renew.
      </p>
      <ResultLine result={result} />
    </div>
  )
}

export function RenewButton({ connectionId, bank, country }: { connectionId: string; bank: string; country: string }) {
  const { pending, result, run } = useBuildAction()
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        className="btn btn-primary btn-sm"
        disabled={pending}
        onClick={() =>
          run(async () => {
            const r = await startBankConnectAction(bank, country, connectionId)
            if (r.ok && r.url) window.location.assign(r.url)
            return r
          })
        }
      >
        {pending ? 'Opening bank...' : 'Renew'}
      </button>
      <ResultLine result={result} />
    </div>
  )
}

export function DisconnectButton({ connectionId, label }: { connectionId: string; label: string }) {
  const [open, setOpen] = useState(false)
  const { pending, result, run } = useBuildAction()
  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>
        Disconnect
      </button>
      <ResultLine result={result} />
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Disconnect ${label}?`}
        description="Ends the read-only access, deletes any stored key and removes its balances and transactions from Trailhead OS. Your actual account is not touched."
        confirmLabel="Disconnect"
        variant="destructive"
        loading={pending}
        onConfirm={() => run(() => removeConnectionAction(connectionId), () => setOpen(false))}
      />
    </>
  )
}

export function AddExchangeForm() {
  const { pending, result, run } = useBuildAction()
  const [provider, setProvider] = useState('coinbase')
  const hint: Record<string, string> = {
    coinbase: 'Coinbase Developer Platform > API keys > Secret API key. Algorithm ECDSA, permission View only. Key name looks like organizations/.../apiKeys/...',
    kraken: 'Kraken > Settings > API > Create key. Tick Query Funds only. Nothing else.',
    binance: 'Binance > API Management > Create API. Leave Enable Reading on and every other permission off.',
  }
  return (
    <form
      className="grid gap-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault()
        const fd = new FormData(e.currentTarget)
        const form = e.currentTarget
        run(
          () => addExchangeAction({ provider, key: String(fd.get('key') ?? ''), secret: String(fd.get('secret') ?? ''), label: String(fd.get('label') ?? '') }),
          (r) => { if (r.ok) form.reset() }
        )
      }}
    >
      <label className="text-sm">
        <span className={fieldLabel}>Exchange</span>
        <select className={input} value={provider} onChange={(e) => setProvider(e.target.value)}>
          <option value="coinbase">Coinbase</option>
          <option value="kraken">Kraken</option>
          <option value="binance">Binance</option>
        </select>
      </label>
      <label className="text-sm">
        <span className={fieldLabel}>Name (optional)</span>
        <input name="label" className={input} placeholder="Coinbase" />
      </label>
      <label className="text-sm sm:col-span-2">
        <span className={fieldLabel}>{provider === 'coinbase' ? 'Key name' : 'API key'}</span>
        <input name="key" className={input} autoComplete="off" spellCheck={false} required />
      </label>
      <label className="text-sm sm:col-span-2">
        <span className={fieldLabel}>{provider === 'coinbase' ? 'Private key' : 'Secret'}</span>
        <textarea name="secret" className={`${input} font-mono text-xs`} rows={provider === 'coinbase' ? 5 : 2} autoComplete="off" spellCheck={false} required />
      </label>
      <p className="text-xs text-[color:var(--text-3)] sm:col-span-2">{hint[provider]} The key is checked, then stored encrypted. Only balances are ever read.</p>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? 'Checking key...' : 'Add exchange'}
        </button>
        <ResultLine result={result} />
      </div>
    </form>
  )
}

export function AddWalletForm() {
  const { pending, result, run } = useBuildAction()
  return (
    <form
      className="grid gap-3 sm:grid-cols-[120px_1fr_180px_auto] sm:items-end"
      onSubmit={(e) => {
        e.preventDefault()
        const fd = new FormData(e.currentTarget)
        const form = e.currentTarget
        run(
          () => addWalletAction({ chain: String(fd.get('chain') ?? ''), address: String(fd.get('address') ?? ''), label: String(fd.get('label') ?? '') }),
          (r) => { if (r.ok) form.reset() }
        )
      }}
    >
      <label className="text-sm">
        <span className={fieldLabel}>Chain</span>
        <select name="chain" className={input} defaultValue="BTC">
          <option value="BTC">Bitcoin</option>
          <option value="ETH">Ethereum</option>
          <option value="SOL">Solana</option>
        </select>
      </label>
      <label className="text-sm">
        <span className={fieldLabel}>Public address</span>
        <input name="address" className={`${input} font-mono text-xs`} autoComplete="off" spellCheck={false} required />
      </label>
      <label className="text-sm">
        <span className={fieldLabel}>Name (optional)</span>
        <input name="label" className={input} placeholder="Ledger" />
      </label>
      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? 'Checking...' : 'Add wallet'}
      </button>
      <div className="sm:col-span-4"><ResultLine result={result} /></div>
    </form>
  )
}

export function AddManualForm() {
  const { pending, result, run } = useBuildAction()
  return (
    <form
      className="grid gap-3 sm:grid-cols-[1fr_160px_140px_auto] sm:items-end"
      onSubmit={(e) => {
        e.preventDefault()
        const fd = new FormData(e.currentTarget)
        const form = e.currentTarget
        run(
          () => addManualAction({ name: String(fd.get('name') ?? ''), kind: String(fd.get('kind') ?? ''), value: String(fd.get('value') ?? ''), notes: '' }),
          (r) => { if (r.ok) form.reset() }
        )
      }}
    >
      <label className="text-sm">
        <span className={fieldLabel}>Name</span>
        <input name="name" className={input} placeholder="House, workplace pension, car" required />
      </label>
      <label className="text-sm">
        <span className={fieldLabel}>Type</span>
        <select name="kind" className={input} defaultValue="property">
          {MANUAL_KINDS.map((k) => <option key={k} value={k}>{ACCOUNT_KIND_LABEL[k]}</option>)}
        </select>
      </label>
      <label className="text-sm">
        <span className={fieldLabel}>Value (£)</span>
        <input name="value" className={input} inputMode="decimal" required />
      </label>
      <button type="submit" className="btn btn-primary" disabled={pending}>Add</button>
      <div className="sm:col-span-4"><ResultLine result={result} /></div>
    </form>
  )
}

export function ManualValueEditor({ accountId, value, statement = false }: { accountId: string; value: number; statement?: boolean }) {
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState(String(value))
  const { pending, result, run } = useBuildAction()
  if (!editing) {
    return (
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>
        {statement ? 'Set balance' : 'Update value'}
      </button>
    )
  }
  return (
    <form
      className="flex flex-wrap items-center justify-end gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        run(() => (statement ? setStatementBalanceAction(accountId, v) : updateManualValueAction(accountId, v)), (r) => { if (r.ok) setEditing(false) })
      }}
    >
      <input className="os-input w-32" inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} aria-label="New value in pounds" autoFocus />
      <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>Save</button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancel</button>
      <ResultLine result={result} />
    </form>
  )
}

export function RemoveManualButton({ accountId, name }: { accountId: string; name: string }) {
  const [open, setOpen] = useState(false)
  const { pending, run } = useBuildAction()
  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>Remove</button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Remove ${name}?`}
        description="It drops out of your net worth from today. Past net worth figures stay as they were."
        confirmLabel="Remove"
        variant="destructive"
        loading={pending}
        onConfirm={() => run(() => removeAccountAction(accountId), () => setOpen(false))}
      />
    </>
  )
}

export function IncludeToggle({ accountId, included }: { accountId: string; included: boolean }) {
  const { pending, run } = useBuildAction()
  return (
    <label className="inline-flex items-center gap-2 text-xs text-[color:var(--text-2)]">
      <input type="checkbox" checked={included} disabled={pending} onChange={(e) => run(() => setIncludedAction(accountId, e.target.checked))} />
      In net worth
    </label>
  )
}

export function KindSelect({ accountId, kind }: { accountId: string; kind: AccountKind }) {
  const { pending, run } = useBuildAction()
  return (
    <select className="os-input py-1 text-xs" value={kind} disabled={pending} aria-label="Account type" onChange={(e) => run(() => setAccountKindAction(accountId, e.target.value))}>
      {(Object.keys(ACCOUNT_KIND_LABEL) as AccountKind[]).map((k) => <option key={k} value={k}>{ACCOUNT_KIND_LABEL[k]}</option>)}
    </select>
  )
}

export function CategorySelect({ txId, category }: { txId: string; category: string | null }) {
  const { pending, result, run } = useBuildAction()
  return (
    <span className="inline-flex flex-col">
      <select className="os-input py-1 text-xs" value={category ?? 'Other'} disabled={pending} aria-label="Category" onChange={(e) => run(() => setCategoryAction(txId, e.target.value))}>
        {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      {result && !result.ok ? <ResultLine result={result} /> : null}
    </span>
  )
}

export function DlaButtons({ txId, status }: { txId: string; status: 'possible' | 'confirmed' | 'dismissed' }) {
  const { pending, result, run } = useBuildAction()
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap gap-2">
        {status === 'possible' ? (
          <>
            <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => run(() => reviewDlaAction(txId, 'confirmed'))}>
              Director&apos;s loan
            </button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => run(() => reviewDlaAction(txId, 'dismissed'))}>
              Not a loan
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => run(() => reviewDlaAction(txId, 'possible'))}>
            Undo
          </button>
        )}
      </div>
      <ResultLine result={result} />
    </div>
  )
}

export function UploadStatementForm({ accounts }: { accounts: { id: string; name: string }[] }) {
  const { pending, result, run } = useBuildAction()
  const [target, setTarget] = useState(accounts[0]?.id ?? 'new')
  return (
    <form
      className="grid gap-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault()
        const form = e.currentTarget
        const fd = new FormData(form)
        fd.set('account', target)
        run(() => uploadStatementAction(fd), (r) => { if (r.ok) form.reset() })
      }}
    >
      <label className="text-sm">
        <span className={fieldLabel}>Account</span>
        <select className={input} value={target} onChange={(e) => setTarget(e.target.value)}>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          <option value="new">A new account...</option>
        </select>
      </label>
      <label className="text-sm">
        <span className={fieldLabel}>CSV statement</span>
        <input name="file" type="file" accept=".csv,text/csv" className={`${input} py-1.5`} required />
      </label>
      {target === 'new' ? (
        <>
          <label className="text-sm">
            <span className={fieldLabel}>Bank</span>
            <input name="bank" className={input} placeholder="Revolut" required />
          </label>
          <div className="grid grid-cols-[1fr_140px] gap-3">
            <label className="text-sm">
              <span className={fieldLabel}>Account name</span>
              <input name="name" className={input} placeholder="Revolut current" />
            </label>
            <label className="text-sm">
              <span className={fieldLabel}>Type</span>
              <select name="kind" className={input} defaultValue="current">
                <option value="current">Current</option>
                <option value="savings">Savings</option>
                <option value="credit_card">Credit card</option>
              </select>
            </label>
          </div>
        </>
      ) : null}
      <p className="text-xs text-[color:var(--text-3)] sm:col-span-2">
        Revolut: Account, Statement, Excel or CSV. Barclays, HSBC, Lloyds, NatWest, Monzo and Starling all export CSV from their apps or online banking. Upload overlapping periods freely: lines already in are skipped.
      </p>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? 'Reading...' : 'Upload statement'}</button>
        <ResultLine result={result} />
      </div>
    </form>
  )
}
