import PageHeader from '@/components/ui/PageHeader'
import SettingsCard, { SettingsPill, type SettingsTone } from '@/components/os/settings/SettingsCard'
import {
  AddExchangeForm,
  AddManualForm,
  AddWalletForm,
  ConnectBankForm,
  DisconnectButton,
  IncludeToggle,
  KindSelect,
  ManualValueEditor,
  RemoveManualButton,
  RenewButton,
  SyncButton,
  UploadStatementForm,
} from '@/components/os/personal/PersonalControls'
import PersonalTabs from '@/components/os/personal/PersonalTabs'
import SetupNeeded from '@/components/os/personal/SetupNeeded'
import { requireOwnerPage } from '@/lib/build/guard'
import { ACCOUNT_KIND_LABEL, consentState, maskAddress, netWorthContribution, type AccountRow } from '@/lib/personal/core'
import { ago, formatQuantity, gbp, loadPersonal, type ConnectionView } from '@/lib/personal/data'
import { enableBankingConfigured } from '@/lib/personal/enable-banking'
import { tokenEncryptionReady } from '@/lib/crypto/tokens'

export const metadata = { title: 'Personal accounts' }
export const dynamic = 'force-dynamic'

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' }) : '')

function statusPill(c: ConnectionView): { tone: SettingsTone; label: string } {
  if (c.status === 'pending') return { tone: 'grey', label: 'Not finished' }
  if (c.status === 'error') return { tone: 'red', label: 'Sync failed' }
  if (c.kind === 'bank' && c.provider === 'statement') return { tone: 'grey', label: 'Statements' }
  if (c.kind === 'bank') {
    const cs = consentState(c.consent_expires_at)
    if (c.status === 'expired' || cs.state === 'expired') return { tone: 'red', label: 'Consent ended' }
    if (cs.state === 'renew_soon') return { tone: 'amber', label: `Renew in ${cs.daysLeft}d` }
  }
  return { tone: 'green', label: 'Connected' }
}

function AccountLines({ rows, showKind = false, statement = false }: { rows: AccountRow[]; showKind?: boolean; statement?: boolean }) {
  if (!rows.length) return <p className="px-5 pb-5 text-sm text-[color:var(--text-3)] sm:px-6">No balances yet. They arrive with the first sync.</p>
  return (
    <ul className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
      {rows.map((a) => (
        <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-6">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-[color:var(--text)]">{a.name}</p>
            <p className="text-xs text-[color:var(--text-3)]">
              {a.kind === 'crypto' ? formatQuantity(a.quantity, a.asset) : ACCOUNT_KIND_LABEL[a.kind]}
              {a.asset !== 'GBP' && a.kind !== 'crypto' ? ` · ${a.quantity.toLocaleString('en-GB', { maximumFractionDigits: 2 })} ${a.asset}` : ''}
              {a.balance_at ? ` · ${ago(a.balance_at)}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {statement ? <ManualValueEditor accountId={a.id} value={Math.abs(a.value_gbp ?? 0)} statement /> : null}
            {showKind ? <KindSelect accountId={a.id} kind={a.kind} /> : null}
            <IncludeToggle accountId={a.id} included={a.include_in_net_worth} />
            <span className={`w-28 text-right text-sm font-semibold tabular-nums ${a.is_liability ? 'text-[color:var(--red-strong)]' : ''}`}>
              {a.value_gbp == null ? 'No price' : gbp.format(netWorthContribution({ ...a, include_in_net_worth: true }))}
            </span>
          </div>
        </li>
      ))}
    </ul>
  )
}

function ConnectionCard({ c, rows }: { c: ConnectionView; rows: AccountRow[] }) {
  const pill = statusPill(c)
  const cs = consentState(c.consent_expires_at)
  const statement = c.kind === 'bank' && c.provider === 'statement'
  const detail = statement
    ? `Filled from uploaded statements. Last upload ${ago(c.last_synced_at)}.`
    : c.kind === 'bank'
      ? c.consent_expires_at
        ? `Read-only consent until ${when(c.consent_expires_at)}. Synced ${ago(c.last_synced_at)}.`
        : c.status === 'pending'
          ? 'Started but not approved at the bank. Connect again, or remove it.'
          : `Synced ${ago(c.last_synced_at)}.`
      : c.kind === 'wallet'
        ? `${c.provider} address ${maskAddress(c.address ?? '')}. Synced ${ago(c.last_synced_at)}.`
        : `Read-only API key. Synced ${ago(c.last_synced_at)}.`
  const needsRenew = c.kind === 'bank' && c.status !== 'pending' && (c.status === 'expired' || cs.state !== 'ok')
  return (
    <SettingsCard
      title={c.label}
      status={<SettingsPill tone={pill.tone}>{pill.label}</SettingsPill>}
      description={
        <>
          {detail}
          {c.last_error ? <span className="mt-1 block text-[color:var(--red-strong)]">{c.last_error}</span> : null}
        </>
      }
      actions={
        <>
          {needsRenew && c.bank_name ? <RenewButton connectionId={c.id} bank={c.bank_name} country={c.bank_country ?? 'GB'} /> : null}
          {c.status !== 'pending' && !statement ? <SyncButton connectionId={c.id} label="Sync" small /> : null}
          <DisconnectButton connectionId={c.id} label={c.label} />
        </>
      }
      flush
    >
      <AccountLines rows={rows} showKind={c.kind === 'bank'} statement={statement} />
    </SettingsCard>
  )
}

export default async function PersonalAccountsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { supabase } = await requireOwnerPage()
  const sp = await searchParams
  const { ready, connections, accounts } = await loadPersonal(supabase)
  const header = <PageHeader eyebrow="Personal" title="Accounts" description="Banks, exchanges, wallets and anything you value by hand. All read-only." tabs={<PersonalTabs active="/personal/accounts" />} />
  if (!ready) return <div className="mx-auto max-w-6xl space-y-5">{header}<SetupNeeded /></div>

  const byConnection = (id: string) => accounts.filter((a) => a.connection_id === id)
  const banks = connections.filter((c) => c.kind === 'bank')
  const exchanges = connections.filter((c) => c.kind === 'exchange')
  const wallets = connections.filter((c) => c.kind === 'wallet')
  const manual = accounts.filter((a) => a.manual)
  const statementIds = new Set(banks.filter((c) => c.provider === 'statement').map((c) => c.id))
  const statementAccounts = accounts.filter((a) => a.connection_id && statementIds.has(a.connection_id)).map((a) => ({ id: a.id, name: a.name }))

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {header}

      {sp.connected ? <div role="status" className="rounded-card border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-900">{sp.connected} connected. Balances and transactions are in.</div> : null}
      {sp.bank_error ? <div role="alert" className="rounded-card border border-red-300 bg-red-50 p-4 text-sm text-red-900">{sp.bank_error}</div> : null}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-[color:var(--text)]">Banks</h2>
        {banks.map((c) => <ConnectionCard key={c.id} c={c} rows={byConnection(c.id)} />)}
        <SettingsCard title="Upload a statement" description="The free route for UK banks, Revolut included. Download the CSV from your bank and drop it here: balances, cash flow, spending and the director's loan check all update.">
          <UploadStatementForm accounts={statementAccounts} />
        </SettingsCard>
        <SettingsCard title="Live bank feed (EU banks)" description="Automatic read-only sync through Enable Banking, free for your own accounts. Its self-serve plan covers EU banks only, not UK ones.">
          <ConnectBankForm configured={enableBankingConfigured()} />
        </SettingsCard>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-[color:var(--text)]">Crypto exchanges</h2>
        {exchanges.map((c) => <ConnectionCard key={c.id} c={c} rows={byConnection(c.id)} />)}
        <SettingsCard title="Add an exchange" description="A view-only API key. No trading or withdrawal permission is needed, and none should be ticked.">
          {tokenEncryptionReady() ? <AddExchangeForm /> : <p className="text-sm text-[color:var(--text-2)]">APP_ENCRYPTION_KEY is not set in Vercel, so keys cannot be stored safely yet.</p>}
        </SettingsCard>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-[color:var(--text)]">Wallets</h2>
        {wallets.map((c) => <ConnectionCard key={c.id} c={c} rows={byConnection(c.id)} />)}
        <SettingsCard title="Add a wallet" description="A public address only. Never paste a seed phrase or private key anywhere.">
          <AddWalletForm />
        </SettingsCard>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-[color:var(--text)]">Valued by hand</h2>
        <SettingsCard title="Property, pensions and loans" description="Things no feed covers. Update the value when you get a statement or valuation." flush>
          {manual.length ? (
            <ul className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
              {manual.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-6">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{a.name}</p>
                    <p className="text-xs text-[color:var(--text-3)]">{ACCOUNT_KIND_LABEL[a.kind]} · updated {ago(a.balance_at)}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <ManualValueEditor accountId={a.id} value={a.value_gbp ?? 0} />
                    <RemoveManualButton accountId={a.id} name={a.name} />
                    <IncludeToggle accountId={a.id} included={a.include_in_net_worth} />
                    <span className={`w-28 text-right text-sm font-semibold tabular-nums ${a.is_liability ? 'text-[color:var(--red-strong)]' : ''}`}>
                      {gbp.format(netWorthContribution({ ...a, include_in_net_worth: true }))}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="border-t border-[var(--border)] px-5 py-4 sm:px-6">
            <AddManualForm />
          </div>
        </SettingsCard>
      </section>
    </div>
  )
}
