import type { SupabaseClient } from '@supabase/supabase-js'
import { decryptToken } from '@/lib/crypto/tokens'
import {
  categorise,
  consentState,
  dlaFlag,
  ebAccountName,
  ebStableId,
  findTransferPairs,
  gbpPrice,
  isFiat,
  kindFromCashAccountType,
  netWorth,
  parseEbTransaction,
  pickBalance,
  round2,
  type AccountKind,
  type BusinessLine,
  type EbAccount,
  type ParsedTransaction,
  type ExchangeProvider,
  type WalletChain,
} from './core'
import { exchangeBalances, ratesPerGbp, walletBalance, type Holding } from './crypto'
import { enableBankingConfigured, getBalances, getTransactions } from './enable-banking'

// The personal sync. Runs with the service role from the cron and from the
// owner-only Sync button. Reads Trailhead's business bank lines only to flag
// possible director's loan movements; it never writes to any company table.

export interface ConnectionRow {
  id: string
  kind: 'bank' | 'exchange' | 'wallet' | 'manual'
  provider: string
  label: string
  status: string
  bank_name: string | null
  session_id: string | null
  consent_expires_at: string | null
  address: string | null
  last_synced_at: string | null
}

export interface SyncSummary { connections: number; ok: number; failed: number; newTransactions: number; flagged: number; errors: string[] }

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' })
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 400)

/** Store the bank's accounts after consent. Keeps existing rows (and their history) on renewal. */
export async function saveBankAccounts(admin: SupabaseClient, connectionId: string, bankName: string, accounts: EbAccount[]): Promise<void> {
  // Accounts left out of a renewed consent stop syncing but keep their history.
  await admin.from('personal_accounts').update({ provider_ref: null }).eq('connection_id', connectionId)
  for (const a of accounts) {
    if (!a.uid) continue
    const kind = kindFromCashAccountType(a.cash_account_type)
    await admin.from('personal_accounts').upsert(
      {
        connection_id: connectionId,
        external_id: ebStableId(a),
        provider_ref: a.uid,
        name: ebAccountName(a, bankName),
        kind,
        asset: (a.currency ?? 'GBP').toUpperCase(),
        is_liability: kind === 'credit_card' || kind === 'loan' || kind === 'mortgage',
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'connection_id,external_id' }
    )
  }
}

async function syncBank(admin: SupabaseClient, conn: ConnectionRow, rates: Record<string, string>, business: BusinessLine[]): Promise<{ added: number; flagged: number }> {
  if (!enableBankingConfigured()) throw new Error('Enable Banking is not set up.')
  if (!conn.session_id) throw new Error('No bank session. Press Renew to connect again.')
  if (consentState(conn.consent_expires_at).state === 'expired') {
    await admin.from('personal_connections').update({ status: 'expired', updated_at: new Date().toISOString() }).eq('id', conn.id)
    throw new Error('The bank consent has ended. Press Renew to reconnect.')
  }
  const { data: accounts } = await admin.from('personal_accounts').select('id, provider_ref').eq('connection_id', conn.id)
  // First sync reaches back a year (banks give what they allow); after that, ten days of overlap.
  const from = conn.last_synced_at ? new Date(Date.parse(conn.last_synced_at) - 10 * 86_400_000).toISOString().slice(0, 10) : daysAgo(365)
  let added = 0
  let flagged = 0
  for (const acct of accounts ?? []) {
    if (!acct.provider_ref) continue
    const bal = pickBalance(await getBalances(acct.provider_ref))
    if (bal) {
      const price = gbpPrice(bal.currency, rates)
      await admin
        .from('personal_accounts')
        .update({ quantity: bal.amount, asset: bal.currency, price_gbp: price, value_gbp: price == null ? null : round2(bal.amount * price), balance_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('id', acct.id)
    }
    const parsed = (await getTransactions(acct.provider_ref, from)).map(parseEbTransaction).filter((t): t is NonNullable<typeof t> => t !== null)
    const { data: existing } = await admin.from('personal_transactions').select('id, external_id, pending').eq('account_id', acct.id).gte('booked_on', from)
    const known = new Map((existing ?? []).map((r) => [r.external_id as string, r]))
    const seen = new Set(parsed.map((p) => p.external_id))
    // A pending line usually comes back booked under a new reference: drop pending rows the bank no longer lists.
    const stalePending = (existing ?? []).filter((r) => r.pending && !seen.has(r.external_id as string)).map((r) => r.id as string)
    if (stalePending.length) await admin.from('personal_transactions').delete().in('id', stalePending)

    const fresh = parsed.filter((p) => !known.has(p.external_id))
    const updates = parsed.filter((p) => known.has(p.external_id))
    if (fresh.length) {
      const rows = fresh.map((p) => {
        const flag = dlaFlag(p, business)
        if (flag) flagged++
        return {
          account_id: acct.id,
          ...p,
          category: categorise(p.description, p.counterparty, p.amount),
          category_set_by: 'auto',
          dla_status: flag ? 'possible' : null,
          dla_reason: flag?.reason ?? null,
          dla_bank_transaction_id: flag?.businessLineId ?? null,
        }
      })
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await admin.from('personal_transactions').upsert(rows.slice(i, i + 500), { onConflict: 'account_id,external_id', ignoreDuplicates: true })
        if (error) throw new Error(`Saving transactions: ${error.message}`)
      }
      added += fresh.length
    }
    // Only the bank's own fields are refreshed on known rows; Rob's category and reviews are left alone.
    for (const p of updates) {
      const row = known.get(p.external_id)!
      if (row.pending && !p.pending) {
        await admin.from('personal_transactions').update({ pending: false, booked_on: p.booked_on, amount: p.amount, description: p.description, updated_at: new Date().toISOString() }).eq('id', row.id)
      }
    }
  }
  return { added, flagged }
}

async function upsertHoldings(admin: SupabaseClient, conn: ConnectionRow, holdings: Holding[], rates: Record<string, string>, nameFor: (asset: string) => string, kind: AccountKind = 'crypto') {
  const now = new Date().toISOString()
  for (const h of holdings) {
    const price = gbpPrice(h.asset, rates)
    await admin.from('personal_accounts').upsert(
      {
        connection_id: conn.id,
        external_id: h.asset,
        name: nameFor(h.asset),
        kind: isFiat(h.asset) ? 'current' : kind,
        asset: h.asset,
        quantity: h.quantity,
        price_gbp: price,
        value_gbp: price == null ? null : round2(h.quantity * price),
        balance_at: now,
        updated_at: now,
      },
      { onConflict: 'connection_id,external_id' }
    )
  }
  // Assets sold down to nothing drop off.
  const held = holdings.map((h) => h.asset)
  const { data: rows } = await admin.from('personal_accounts').select('id, external_id').eq('connection_id', conn.id)
  const gone = (rows ?? []).filter((r) => !held.includes(r.external_id as string)).map((r) => r.id as string)
  if (gone.length) await admin.from('personal_accounts').delete().in('id', gone)
}

async function syncExchange(admin: SupabaseClient, conn: ConnectionRow, rates: Record<string, string>) {
  const { data: secret } = await admin.from('personal_secrets').select('credentials_encrypted').eq('connection_id', conn.id).maybeSingle()
  if (!secret?.credentials_encrypted) throw new Error('The API key is missing. Remove this exchange and add it again.')
  const { key, secret: sec } = JSON.parse(decryptToken(secret.credentials_encrypted as string)) as { key: string; secret: string }
  const holdings = await exchangeBalances(conn.provider as ExchangeProvider, key, sec)
  await upsertHoldings(admin, conn, holdings, rates, (asset) => `${conn.label} ${asset}`)
}

async function syncWallet(admin: SupabaseClient, conn: ConnectionRow, rates: Record<string, string>) {
  if (!conn.address) throw new Error('No address saved.')
  const holding = await walletBalance(conn.provider as WalletChain, conn.address)
  await upsertHoldings(admin, conn, [holding], rates, () => conn.label)
}


/** Pair moves between Rob's own accounts over the last four months. Rob's own category choices stand. */
export async function markTransfers(admin: SupabaseClient) {
  const { data } = await admin
    .from('personal_transactions')
    .select('id, account_id, booked_on, amount, currency, is_transfer, category_set_by')
    .gte('booked_on', daysAgo(120))
    .limit(5000)
  const rows = (data ?? []) as { id: string; account_id: string; booked_on: string; amount: number; currency: string; is_transfer: boolean; category_set_by: string | null }[]
  const pairs = findTransferPairs(rows.map((r) => ({ ...r, amount: Number(r.amount) })))
  const toMark = rows.filter((r) => pairs.has(r.id) && !r.is_transfer && r.category_set_by !== 'rob').map((r) => r.id)
  for (let i = 0; i < toMark.length; i += 200) {
    // A transfer between Rob's own accounts is never a director's loan movement.
    await admin
      .from('personal_transactions')
      .update({ is_transfer: true, category: 'Transfers', dla_status: null, dla_reason: null, dla_bank_transaction_id: null })
      .in('id', toMark.slice(i, i + 200))
      .or('dla_status.is.null,dla_status.neq.confirmed')
  }
}

/** Today's net worth, one row per day for the trend chart. */
export async function writeSnapshot(admin: SupabaseClient) {
  const { data } = await admin.from('personal_accounts').select('kind, value_gbp, is_liability, include_in_net_worth')
  const nw = netWorth(((data ?? []) as { kind: AccountKind; value_gbp: number | null; is_liability: boolean; include_in_net_worth: boolean }[]).map((a) => ({ ...a, value_gbp: a.value_gbp == null ? null : Number(a.value_gbp) })))
  await admin.from('personal_snapshots').upsert(
    { day: today(), assets_gbp: nw.assets, liabilities_gbp: nw.liabilities, net_worth_gbp: nw.netWorth, cash_gbp: nw.cash, crypto_gbp: nw.crypto },
    { onConflict: 'day' }
  )
}

/** Trailhead's Revolut Business lines, read only, for the director's loan check. */
export async function businessLines(admin: SupabaseClient, from: string): Promise<BusinessLine[]> {
  const { data } = await admin.from('bank_transactions').select('id, direction, amount, currency, occurred_at, description').gte('occurred_at', from).limit(10000)
  return ((data ?? []) as BusinessLine[]).map((l) => ({ ...l, amount: Number(l.amount) }))
}

/**
 * Add a statement's lines to one account. Lines already stored (same key)
 * are skipped, so overlapping uploads are safe. Returns how many were new.
 */
export async function importStatementLines(admin: SupabaseClient, accountId: string, parsed: ParsedTransaction[]): Promise<{ added: number; skipped: number; flagged: number }> {
  if (!parsed.length) return { added: 0, skipped: 0, flagged: 0 }
  const from = parsed.reduce((m, p) => (p.booked_on < m ? p.booked_on : m), parsed[0].booked_on)
  const { data: existing } = await admin.from('personal_transactions').select('external_id').eq('account_id', accountId).gte('booked_on', from)
  const known = new Set((existing ?? []).map((r) => r.external_id as string))
  const fresh = parsed.filter((p) => !known.has(p.external_id))
  const business = await businessLines(admin, new Date(Date.parse(`${from}T00:00:00Z`) - 5 * 86_400_000).toISOString())
  let flagged = 0
  const rows = fresh.map((p) => {
    const flag = dlaFlag(p, business)
    if (flag) flagged++
    return {
      account_id: accountId,
      ...p,
      category: categorise(p.description, p.counterparty, p.amount),
      category_set_by: 'auto',
      dla_status: flag ? 'possible' : null,
      dla_reason: flag?.reason ?? null,
      dla_bank_transaction_id: flag?.businessLineId ?? null,
    }
  })
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await admin.from('personal_transactions').upsert(rows.slice(i, i + 500), { onConflict: 'account_id,external_id', ignoreDuplicates: true })
    if (error) throw new Error(`Saving transactions: ${error.message}`)
  }
  await markTransfers(admin)
  return { added: fresh.length, skipped: parsed.length - fresh.length, flagged }
}

/** Sync every live connection, or one. Never throws for a single failed source. */
export async function syncPersonal(admin: SupabaseClient, onlyConnectionId?: string): Promise<SyncSummary> {
  let q = admin.from('personal_connections').select('id, kind, provider, label, status, bank_name, session_id, consent_expires_at, address, last_synced_at').in('status', ['active', 'error', 'expired'])
  if (onlyConnectionId) q = q.eq('id', onlyConnectionId)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  const connections = (data ?? []) as ConnectionRow[]
  const summary: SyncSummary = { connections: connections.length, ok: 0, failed: 0, newTransactions: 0, flagged: 0, errors: [] }

  let rates: Record<string, string> = {}
  try {
    rates = await ratesPerGbp()
  } catch (err) {
    summary.errors.push(`Prices: ${errText(err)}`)
  }

  const business = connections.some((c) => c.kind === 'bank' && c.provider !== 'statement') ? await businessLines(admin, daysAgo(400)) : []

  for (const conn of connections) {
    try {
      if (conn.kind === 'bank' && conn.provider === 'statement') {
        // Filled by statement upload; nothing to fetch.
      } else if (conn.kind === 'bank') {
        const r = await syncBank(admin, conn, rates, business)
        summary.newTransactions += r.added
        summary.flagged += r.flagged
      } else if (conn.kind === 'exchange') await syncExchange(admin, conn, rates)
      else if (conn.kind === 'wallet') await syncWallet(admin, conn, rates)
      await admin.from('personal_connections').update({ status: 'active', last_synced_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() }).eq('id', conn.id)
      summary.ok++
    } catch (err) {
      const message = errText(err)
      summary.failed++
      summary.errors.push(`${conn.label}: ${message}`)
      const expired = /consent has ended/i.test(message)
      await admin.from('personal_connections').update({ status: expired ? 'expired' : 'error', last_error: message, updated_at: new Date().toISOString() }).eq('id', conn.id)
    }
  }

  await markTransfers(admin)
  await writeSnapshot(admin)
  return summary
}
