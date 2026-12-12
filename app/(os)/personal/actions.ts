'use server'

import { randomBytes } from 'crypto'
import { revalidatePath } from 'next/cache'
import { appUrl } from '@/lib/auth/app-url'
import { requireOwnerAction } from '@/lib/build/guard'
import { encryptToken, tokenEncryptionReady } from '@/lib/crypto/tokens'
import { consentValidUntil, isAccountKind, isCategory, LIABILITY_KINDS, parseExchangeForm, parseManualForm, validWalletAddress, type WalletChain } from '@/lib/personal/core'
import { exchangeBalances, walletBalance } from '@/lib/personal/crypto'
import { deleteSession, enableBankingConfigured, listBanks, startAuthorisation } from '@/lib/personal/enable-banking'
import { syncPersonal, writeSnapshot } from '@/lib/personal/sync'
import { createAdminClient } from '@/lib/supabase/admin'

// Every action here checks the signed-in user is the owner before touching
// anything, then works through the service role. Nothing writes to a company
// table: the director's loan review records Rob's answer on the personal row
// only.

export type PersonalActionResult = { ok: boolean; message: string; url?: string }

const fail = (message: string): PersonalActionResult => ({ ok: false, message })
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err))
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function refresh() {
  revalidatePath('/personal', 'layout')
}

export async function listBanksAction(country: string): Promise<{ ok: boolean; message: string; banks: string[] }> {
  await requireOwnerAction()
  if (!enableBankingConfigured()) return { ok: false, message: 'Add ENABLE_BANKING_APP_ID and ENABLE_BANKING_PRIVATE_KEY in Vercel first. See docs/PERSONAL.md.', banks: [] }
  try {
    const banks = await listBanks(/^[A-Z]{2}$/.test(country) ? country : 'GB')
    return { ok: true, message: '', banks: banks.map((b) => b.name) }
  } catch (err) {
    return { ok: false, message: errText(err), banks: [] }
  }
}

/** Start (or renew) a bank consent. Returns the bank's sign-in URL. */
export async function startBankConnectAction(bank: string, country: string, renewConnectionId?: string): Promise<PersonalActionResult> {
  await requireOwnerAction()
  if (!enableBankingConfigured()) return fail('Enable Banking is not set up yet. See docs/PERSONAL.md.')
  const name = bank.trim()
  const cc = /^[A-Z]{2}$/.test(country) ? country : 'GB'
  if (!name) return fail('Pick your bank.')
  const admin = createAdminClient()
  try {
    const banks = await listBanks(cc)
    const match = banks.find((b) => b.name === name)
    if (!match) return fail('That bank is not on the Enable Banking list for this country.')
    const state = randomBytes(24).toString('base64url')
    if (renewConnectionId) {
      if (!UUID.test(renewConnectionId)) return fail('Unknown connection.')
      const { error } = await admin.from('personal_connections').update({ auth_state: state, updated_at: new Date().toISOString() }).eq('id', renewConnectionId).eq('kind', 'bank')
      if (error) return fail(error.message)
    } else {
      const { error } = await admin.from('personal_connections').insert({ kind: 'bank', provider: 'enable_banking', label: name, status: 'pending', auth_state: state, bank_name: name, bank_country: cc })
      if (error) return fail(error.message)
    }
    const url = await startAuthorisation({ bank: name, country: cc, validUntil: consentValidUntil(match.maximum_consent_validity), state, redirectUrl: `${appUrl()}/api/personal/banks/callback` })
    return { ok: true, message: 'Opening your bank...', url }
  } catch (err) {
    return fail(errText(err))
  }
}

/** Save a read-only exchange key. The key is checked against the exchange before it is stored. */
export async function addExchangeAction(form: { provider: string; key: string; secret: string; label: string }): Promise<PersonalActionResult> {
  await requireOwnerAction()
  if (!tokenEncryptionReady()) return fail('APP_ENCRYPTION_KEY is not set, so the key cannot be stored safely.')
  const parsed = parseExchangeForm(form)
  if (!parsed.ok) return fail(parsed.message)
  try {
    await exchangeBalances(parsed.provider, parsed.key, parsed.secret)
  } catch (err) {
    return fail(`The exchange did not accept that key: ${errText(err)}`)
  }
  const admin = createAdminClient()
  const { data: conn, error } = await admin.from('personal_connections').insert({ kind: 'exchange', provider: parsed.provider, label: parsed.label, status: 'active' }).select('id').single()
  if (error || !conn) return fail(error?.message ?? 'Could not save.')
  const { error: secretError } = await admin.from('personal_secrets').insert({ connection_id: conn.id, credentials_encrypted: encryptToken(JSON.stringify({ key: parsed.key, secret: parsed.secret })) })
  if (secretError) {
    await admin.from('personal_connections').delete().eq('id', conn.id)
    return fail(secretError.message)
  }
  await syncPersonal(admin, conn.id).catch(() => undefined)
  refresh()
  return { ok: true, message: `${parsed.label} added. Balances are in.` }
}

export async function addWalletAction(form: { chain: string; address: string; label: string }): Promise<PersonalActionResult> {
  await requireOwnerAction()
  const chain = form.chain as WalletChain
  if (!['BTC', 'ETH', 'SOL'].includes(chain)) return fail('Pick the chain.')
  const address = form.address.trim()
  if (!validWalletAddress(chain, address)) return fail(`That does not look like a ${chain} address.`)
  try {
    await walletBalance(chain, address)
  } catch (err) {
    return fail(`Could not read that address: ${errText(err)}`)
  }
  const admin = createAdminClient()
  const label = form.label.trim().slice(0, 60) || `${chain} wallet`
  const { data: conn, error } = await admin.from('personal_connections').insert({ kind: 'wallet', provider: chain, label, status: 'active', address }).select('id').single()
  if (error || !conn) return fail(error?.message ?? 'Could not save.')
  await syncPersonal(admin, conn.id).catch(() => undefined)
  refresh()
  return { ok: true, message: `${label} added.` }
}

export async function addManualAction(form: { name: string; kind: string; value: string; notes: string }): Promise<PersonalActionResult> {
  await requireOwnerAction()
  const parsed = parseManualForm(form)
  if (!parsed.ok) return fail(parsed.message)
  const admin = createAdminClient()
  const { error } = await admin.from('personal_accounts').insert({
    name: parsed.name,
    kind: parsed.kind,
    asset: 'GBP',
    quantity: parsed.value,
    price_gbp: 1,
    value_gbp: parsed.value,
    is_liability: LIABILITY_KINDS.includes(parsed.kind),
    manual: true,
    notes: parsed.notes,
    balance_at: new Date().toISOString(),
  })
  if (error) return fail(error.message)
  await writeSnapshot(admin)
  refresh()
  return { ok: true, message: `${parsed.name} added.` }
}

export async function updateManualValueAction(accountId: string, value: string): Promise<PersonalActionResult> {
  await requireOwnerAction()
  if (!UUID.test(accountId)) return fail('Unknown account.')
  const v = Number(value.replace(/[£,\s]/g, ''))
  if (!Number.isFinite(v)) return fail('Enter the value in pounds.')
  const admin = createAdminClient()
  const amount = Math.round(Math.abs(v) * 100) / 100
  const { error } = await admin.from('personal_accounts').update({ quantity: amount, value_gbp: amount, balance_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', accountId).eq('manual', true)
  if (error) return fail(error.message)
  await writeSnapshot(admin)
  refresh()
  return { ok: true, message: 'Value updated.' }
}

export async function setIncludedAction(accountId: string, include: boolean): Promise<PersonalActionResult> {
  await requireOwnerAction()
  if (!UUID.test(accountId)) return fail('Unknown account.')
  const admin = createAdminClient()
  const { error } = await admin.from('personal_accounts').update({ include_in_net_worth: include, updated_at: new Date().toISOString() }).eq('id', accountId)
  if (error) return fail(error.message)
  await writeSnapshot(admin)
  refresh()
  return { ok: true, message: include ? 'Counted in net worth.' : 'Left out of net worth.' }
}

export async function setAccountKindAction(accountId: string, kind: string): Promise<PersonalActionResult> {
  await requireOwnerAction()
  if (!UUID.test(accountId) || !isAccountKind(kind)) return fail('Unknown account or type.')
  const admin = createAdminClient()
  const { error } = await admin.from('personal_accounts').update({ kind, is_liability: LIABILITY_KINDS.includes(kind), updated_at: new Date().toISOString() }).eq('id', accountId)
  if (error) return fail(error.message)
  await writeSnapshot(admin)
  refresh()
  return { ok: true, message: 'Type changed.' }
}

export async function removeAccountAction(accountId: string): Promise<PersonalActionResult> {
  await requireOwnerAction()
  if (!UUID.test(accountId)) return fail('Unknown account.')
  const admin = createAdminClient()
  const { error } = await admin.from('personal_accounts').delete().eq('id', accountId).eq('manual', true)
  if (error) return fail(error.message)
  await writeSnapshot(admin)
  refresh()
  return { ok: true, message: 'Removed.' }
}

/** Disconnect: ends the bank consent at the provider, deletes the key, removes the accounts and their history. */
export async function removeConnectionAction(connectionId: string): Promise<PersonalActionResult> {
  await requireOwnerAction()
  if (!UUID.test(connectionId)) return fail('Unknown connection.')
  const admin = createAdminClient()
  const { data: conn } = await admin.from('personal_connections').select('kind, session_id, label').eq('id', connectionId).maybeSingle()
  if (!conn) return fail('Already removed.')
  if (conn.kind === 'bank' && conn.session_id && enableBankingConfigured()) await deleteSession(conn.session_id as string)
  const { error } = await admin.from('personal_connections').delete().eq('id', connectionId)
  if (error) return fail(error.message)
  await writeSnapshot(admin)
  refresh()
  return { ok: true, message: `${conn.label} disconnected and its data deleted.` }
}

export async function syncNowAction(connectionId?: string): Promise<PersonalActionResult> {
  await requireOwnerAction()
  if (connectionId && !UUID.test(connectionId)) return fail('Unknown connection.')
  try {
    const s = await syncPersonal(createAdminClient(), connectionId)
    refresh()
    if (s.failed) return { ok: false, message: s.errors.slice(0, 2).join(' ') }
    const extra = s.newTransactions ? ` ${s.newTransactions} new transaction${s.newTransactions === 1 ? '' : 's'}.` : ''
    return { ok: true, message: `Synced.${extra}` }
  } catch (err) {
    return fail(errText(err))
  }
}

export async function setCategoryAction(txId: string, category: string): Promise<PersonalActionResult> {
  await requireOwnerAction()
  if (!UUID.test(txId) || !isCategory(category)) return fail('Unknown transaction or category.')
  const { error } = await createAdminClient()
    .from('personal_transactions')
    .update({ category, category_set_by: 'rob', is_transfer: category === 'Transfers', updated_at: new Date().toISOString() })
    .eq('id', txId)
  if (error) return fail(error.message)
  refresh()
  return { ok: true, message: 'Saved.' }
}

/**
 * Rob's answer to a director's loan flag. Confirmed marks the line as a loan
 * movement and files it under "Director's loan"; nothing is posted to Books.
 */
export async function reviewDlaAction(txId: string, decision: 'confirmed' | 'dismissed' | 'possible'): Promise<PersonalActionResult> {
  await requireOwnerAction()
  if (!UUID.test(txId) || !['confirmed', 'dismissed', 'possible'].includes(decision)) return fail('Unknown transaction.')
  const admin = createAdminClient()
  const patch: Record<string, unknown> = { dla_status: decision, dla_reviewed_at: decision === 'possible' ? null : new Date().toISOString(), updated_at: new Date().toISOString() }
  if (decision === 'confirmed') Object.assign(patch, { category: "Director's loan", category_set_by: 'rob' })
  const { error } = await admin.from('personal_transactions').update(patch).eq('id', txId)
  if (error) return fail(error.message)
  refresh()
  return {
    ok: true,
    message: decision === 'confirmed' ? "Marked as a director's loan movement. Post it in Books > Directors when you are ready." : decision === 'dismissed' ? 'Dismissed.' : 'Back in the review list.',
  }
}
