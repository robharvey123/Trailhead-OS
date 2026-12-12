// Personal finance: pure helpers. No I/O here, so every rule is unit tested
// (core.test.ts). The sync (sync.ts) and the pages call into this file.

export type AccountKind =
  | 'current' | 'savings' | 'credit_card' | 'crypto' | 'investment' | 'pension'
  | 'property' | 'vehicle' | 'loan' | 'mortgage' | 'other'

export const ACCOUNT_KIND_LABEL: Record<AccountKind, string> = {
  current: 'Current account',
  savings: 'Savings',
  credit_card: 'Credit card',
  crypto: 'Crypto',
  investment: 'Investments',
  pension: 'Pension',
  property: 'Property',
  vehicle: 'Vehicle',
  loan: 'Loan',
  mortgage: 'Mortgage',
  other: 'Other',
}

/** Kinds that are owed rather than owned. */
export const LIABILITY_KINDS: readonly AccountKind[] = ['credit_card', 'loan', 'mortgage']
export const MANUAL_KINDS: readonly AccountKind[] = ['property', 'pension', 'investment', 'vehicle', 'savings', 'mortgage', 'loan', 'other']

export const isAccountKind = (v: unknown): v is AccountKind => typeof v === 'string' && v in ACCOUNT_KIND_LABEL

export interface AccountRow {
  id: string
  connection_id: string | null
  name: string
  kind: AccountKind
  asset: string
  quantity: number
  price_gbp: number | null
  value_gbp: number | null
  is_liability: boolean
  include_in_net_worth: boolean
  manual: boolean
  balance_at: string | null
}

export interface TransactionRow {
  id: string
  account_id: string
  booked_on: string
  amount: number
  currency: string
  description: string | null
  counterparty: string | null
  pending: boolean
  category: string | null
  is_transfer: boolean
  dla_status: 'possible' | 'confirmed' | 'dismissed' | null
  dla_reason: string | null
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) ? n : 0
}
export const round2 = (n: number) => Math.round(n * 100) / 100

// ---------------------------------------------------------------------------
// Net worth
// ---------------------------------------------------------------------------

/** What an account adds to net worth in GBP. Debts always count against, whatever sign the bank reports. */
export function netWorthContribution(a: Pick<AccountRow, 'value_gbp' | 'is_liability' | 'include_in_net_worth'>): number {
  if (!a.include_in_net_worth || a.value_gbp == null) return 0
  const v = num(a.value_gbp)
  return a.is_liability ? -Math.abs(v) : v
}

export interface NetWorth {
  assets: number
  liabilities: number
  netWorth: number
  cash: number
  crypto: number
  other: number
  unpriced: number
}

export function netWorth(accounts: Pick<AccountRow, 'kind' | 'value_gbp' | 'is_liability' | 'include_in_net_worth'>[]): NetWorth {
  const out: NetWorth = { assets: 0, liabilities: 0, netWorth: 0, cash: 0, crypto: 0, other: 0, unpriced: 0 }
  for (const a of accounts) {
    if (!a.include_in_net_worth) continue
    if (a.value_gbp == null) {
      out.unpriced += 1
      continue
    }
    const c = netWorthContribution(a)
    if (c < 0) out.liabilities += -c
    else out.assets += c
    if (a.is_liability) continue
    if (a.kind === 'current' || a.kind === 'savings') out.cash += c
    else if (a.kind === 'crypto') out.crypto += c
    else out.other += c
  }
  out.netWorth = out.assets - out.liabilities
  for (const k of ['assets', 'liabilities', 'netWorth', 'cash', 'crypto', 'other'] as const) out[k] = round2(out[k])
  return out
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

export const CATEGORIES = [
  'Groceries', 'Eating out', 'Transport', 'Bills', 'Subscriptions', 'Shopping', 'Health',
  'Housing', 'Insurance', 'Family', 'Leisure', 'Travel', 'Cash', 'Fees', 'Gifts',
  'Income', 'Investments', 'Transfers', "Director's loan", 'Other',
] as const
export type Category = (typeof CATEGORIES)[number]
export const isCategory = (v: unknown): v is Category => typeof v === 'string' && (CATEGORIES as readonly string[]).includes(v)

/** Money that moves between pots rather than being spent. Left out of spending. */
export const NOT_SPENDING: readonly string[] = ['Income', 'Investments', 'Transfers', "Director's loan"]

const RULES: [Category, RegExp][] = [
  ['Investments', /\b(coinbase|kraken|binance|vanguard|trading ?212|hargreaves|aj bell|freetrade|nutmeg|moneybox|wealthify|etoro|interactive brokers|premium bonds|ns ?& ?i)\b/i],
  ['Groceries', /\b(tesco|sainsbury'?s?|asda|aldi|lidl|waitrose|morrisons|co-?op|ocado|iceland|m ?& ?s food|marks ?& ?spencer|farmfoods|budgens|spar)\b/i],
  ['Eating out', /\b(deliveroo|just ?eat|uber ?eats|mcdonald'?s?|kfc|burger king|costa|starbucks|caffe nero|pret|nando'?s|greggs|wagamama|pizza|domino'?s|restaurant|bar & grill|pub|tavern|cafe|coffee)\b/i],
  ['Transport', /\b(tfl|trainline|greater anglia|c2c|national rail|lner|uber|bolt|addison lee|shell|bp|esso|texaco|jet|petrol|fuel|parking|ringgo|paybyphone|dvla|dart ?charge|congestion|ulez|halfords|kwik fit)\b/i],
  ['Leisure', /\b(cinema|odeon|vue|cineworld|ticketmaster|see tickets|golf|cricket|bet365|sky bet|paddy power|steam|playstation|xbox|nintendo)\b/i],
  ['Bills', /\b(british gas|octopus|edf|e\.?on|ovo|scottish power|thames water|essex & suffolk|anglian water|council tax|brentwood borough|bt group|bt\b|sky|virgin media|vodafone|\bee\b|o2|three|giffgaff|tv licen[cs]e|plusnet|talktalk)\b/i],
  ['Subscriptions', /\b(netflix|spotify|apple\.com|itunes|amazon prime|prime video|disney|youtube|google (one|storage|play)|icloud|audible|now tv|patreon|chatgpt|openai|anthropic|claude\.ai|microsoft|adobe|dropbox)\b/i],
  ['Shopping', /\b(amazon|amzn|ebay|argos|john lewis|currys|next\b|asos|primark|tk ?maxx|ikea|b&q|screwfix|toolstation|wickes|boots|superdrug|zara|h&m|jd sports|sports direct)\b/i],
  ['Health', /\b(pharmacy|dentist|dental|optician|specsavers|puregym|the gym|david lloyd|nuffield|bupa|physio|doctor|nhs)\b/i],
  ['Housing', /\b(mortgage|rent|letting|estate agent|ground rent|service charge)\b/i],
  ['Insurance', /\b(insurance|aviva|direct line|admiral|axa|lv=|legal & general|vitality|churchill|hastings|more ?than)\b/i],
  ['Family', /\b(school|nursery|tuition|childcare|pocket money|club fees)\b/i],
  ['Travel', /\b(easyjet|ryanair|british airways|jet2|tui|booking\.com|airbnb|expedia|premier inn|travelodge|hotel|eurostar|heathrow|gatwick|stansted)\b/i],
  ['Cash', /\b(atm|cash withdrawal|cashpoint|link atm)\b/i],
  ['Fees', /\b(fee|charge|interest|overdraft)\b/i],
]

const MONEY_IN_RULES: readonly Category[] = ['Investments']

/**
 * First matching rule wins. "Director's loan" is never guessed: it is set
 * only when Rob confirms a flag. Money in only checks the investment rules (a withdrawal from Coinbase is not income); anything else
 * coming in is Income.
 */
export function categorise(description: string | null, counterparty: string | null, amount: number): Category {
  const text = `${counterparty ?? ''} ${description ?? ''}`
  for (const [cat, re] of RULES) {
    if (amount > 0 && !MONEY_IN_RULES.includes(cat)) continue
    if (re.test(text)) return cat
  }
  return amount > 0 ? 'Income' : 'Other'
}

// ---------------------------------------------------------------------------
// Transfers between Rob's own accounts
// ---------------------------------------------------------------------------

const dayMs = 86_400_000
const daysApart = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / dayMs

/**
 * Pairs an outgoing and an incoming payment of the same amount on two of
 * Rob's accounts within three days. Both legs are transfers, so neither
 * counts as spending or income. Returns the ids to mark.
 */
export function findTransferPairs(txs: Pick<TransactionRow, 'id' | 'account_id' | 'booked_on' | 'amount' | 'currency'>[]): Set<string> {
  const marked = new Set<string>()
  const ins = txs.filter((t) => t.amount > 0)
  const outs = txs.filter((t) => t.amount < 0).sort((a, b) => a.booked_on.localeCompare(b.booked_on))
  for (const o of outs) {
    const match = ins.find(
      (i) => !marked.has(i.id) && i.account_id !== o.account_id && i.currency === o.currency && round2(i.amount) === round2(-o.amount) && daysApart(i.booked_on, o.booked_on) <= 3
    )
    if (match) {
      marked.add(o.id)
      marked.add(match.id)
    }
  }
  return marked
}

// ---------------------------------------------------------------------------
// Cash flow and spending
// ---------------------------------------------------------------------------

export interface MonthFlow { month: string; moneyIn: number; moneyOut: number; net: number }

/** Money in and out per month, transfers left out. Months with no activity are filled with zeros. */
export function cashFlowByMonth(txs: Pick<TransactionRow, 'booked_on' | 'amount' | 'is_transfer' | 'category'>[], months: number, now = new Date()): MonthFlow[] {
  const keys: string[] = []
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))
    keys.push(d.toISOString().slice(0, 7))
  }
  const map = new Map(keys.map((k) => [k, { month: k, moneyIn: 0, moneyOut: 0, net: 0 }]))
  for (const t of txs) {
    if (t.is_transfer || t.category === 'Transfers') continue
    const m = map.get(t.booked_on.slice(0, 7))
    if (!m) continue
    if (t.amount > 0) m.moneyIn += t.amount
    else m.moneyOut += -t.amount
  }
  return keys.map((k) => {
    const m = map.get(k)!
    return { month: k, moneyIn: round2(m.moneyIn), moneyOut: round2(m.moneyOut), net: round2(m.moneyIn - m.moneyOut) }
  })
}

export interface CategorySpend { category: string; thisMonth: number; lastMonth: number; average: number }

/** Spending by category: this month, last month and the average of the three months before. */
/** A line waiting on (or confirmed by) the director's loan check is company money, not spending. */
const isLoanLine = (t: { dla_status?: TransactionRow['dla_status'] }) => t.dla_status === 'possible' || t.dla_status === 'confirmed'

export function spendingByCategory(txs: (Pick<TransactionRow, 'booked_on' | 'amount' | 'is_transfer' | 'category'> & { dla_status?: TransactionRow['dla_status'] })[], now = new Date()): CategorySpend[] {
  const monthKey = (offset: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1)).toISOString().slice(0, 7)
  const thisM = monthKey(0)
  const lastM = monthKey(1)
  const avgMonths = new Set([monthKey(1), monthKey(2), monthKey(3)])
  const out = new Map<string, CategorySpend>()
  for (const t of txs) {
    if (t.amount >= 0 || t.is_transfer || isLoanLine(t)) continue
    const cat = t.category ?? 'Other'
    if (NOT_SPENDING.includes(cat)) continue
    const row = out.get(cat) ?? { category: cat, thisMonth: 0, lastMonth: 0, average: 0 }
    const m = t.booked_on.slice(0, 7)
    const spend = -t.amount
    if (m === thisM) row.thisMonth += spend
    if (m === lastM) row.lastMonth += spend
    if (avgMonths.has(m)) row.average += spend / 3
    out.set(cat, row)
  }
  return [...out.values()]
    .map((r) => ({ ...r, thisMonth: round2(r.thisMonth), lastMonth: round2(r.lastMonth), average: round2(r.average) }))
    .filter((r) => r.thisMonth > 0 || r.lastMonth > 0 || r.average > 0)
    .sort((a, b) => b.thisMonth - a.thisMonth || b.average - a.average)
}

/** Largest payees by money out over the rows given. */
export function topPayees(txs: (Pick<TransactionRow, 'amount' | 'counterparty' | 'description' | 'is_transfer' | 'category'> & { dla_status?: TransactionRow['dla_status'] })[], limit = 8): { payee: string; total: number; count: number }[] {
  const map = new Map<string, { payee: string; total: number; count: number }>()
  for (const t of txs) {
    if (t.amount >= 0 || t.is_transfer || isLoanLine(t) || NOT_SPENDING.includes(t.category ?? '')) continue
    const payee = (t.counterparty || t.description || 'Unknown').trim().slice(0, 60)
    const key = payee.toLowerCase()
    const row = map.get(key) ?? { payee, total: 0, count: 0 }
    row.total += -t.amount
    row.count += 1
    map.set(key, row)
  }
  return [...map.values()].map((r) => ({ ...r, total: round2(r.total) })).sort((a, b) => b.total - a.total).slice(0, limit)
}

// ---------------------------------------------------------------------------
// Director's loan flags
// ---------------------------------------------------------------------------

export interface BusinessLine {
  id: string
  direction: 'in' | 'out'
  amount: number
  currency: string
  occurred_at: string
  description: string | null
}

export interface DlaFlag { reason: string; businessLineId: string | null }

const TRAILHEAD = /\btrailhead\b/i

/**
 * Should this personal transaction be put to Rob as a possible director's
 * loan movement? Two signals:
 *  - the payee or reference names Trailhead, or
 *  - the company's Revolut Business account shows the mirror movement: same
 *    amount and currency, opposite direction, within three days.
 * Returns null when neither fires. Never decides on its own: Rob confirms.
 */
export function dlaFlag(
  tx: Pick<TransactionRow, 'booked_on' | 'amount' | 'currency' | 'description' | 'counterparty'>,
  businessLines: BusinessLine[]
): DlaFlag | null {
  const named = TRAILHEAD.test(`${tx.counterparty ?? ''} ${tx.description ?? ''}`)
  const wantDirection = tx.amount > 0 ? 'out' : 'in' // money into Rob = money out of the company
  const mirror = businessLines.find(
    (b) => b.direction === wantDirection && b.currency === tx.currency && round2(b.amount) === round2(Math.abs(tx.amount)) && daysApart(b.occurred_at.slice(0, 10), tx.booked_on) <= 3
  )
  if (!named && !mirror) return null
  const amount = Math.abs(tx.amount).toLocaleString('en-GB', { style: 'currency', currency: 'GBP' })
  const on = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  const reason = mirror
    ? tx.amount > 0
      ? `${amount} left Trailhead's Revolut Business on ${on(mirror.occurred_at)}. If it was not salary or a dividend, it is money the company lent you.`
      : `${amount} reached Trailhead's Revolut Business on ${on(mirror.occurred_at)}. If it was not paying an invoice, it is money you lent the company.`
    : tx.amount > 0
      ? 'Paid by Trailhead. Salary, dividend, expense refund or a loan to you?'
      : 'Paid to Trailhead. A loan to the company, or something else?'
  return { reason, businessLineId: mirror?.id ?? null }
}

// ---------------------------------------------------------------------------
// Bank consent
// ---------------------------------------------------------------------------

export type ConsentState = 'ok' | 'renew_soon' | 'expired' | 'none'

/** Banks only give read access for a fixed window (usually 90 to 180 days). Flag two weeks out. */
export function consentState(expiresAt: string | null, now = new Date()): { state: ConsentState; daysLeft: number | null } {
  if (!expiresAt) return { state: 'none', daysLeft: null }
  const daysLeft = Math.floor((Date.parse(expiresAt) - now.getTime()) / dayMs)
  if (daysLeft < 0) return { state: 'expired', daysLeft }
  if (daysLeft <= 14) return { state: 'renew_soon', daysLeft }
  return { state: 'ok', daysLeft }
}

/** How long to ask the bank for: its own maximum (seconds), capped at 180 days, 90 if unknown. */
export function consentValidUntil(maxSeconds: number | null | undefined, now = new Date()): string {
  const cap = 180 * dayMs
  const fallback = 90 * dayMs
  const ms = maxSeconds && maxSeconds > 0 ? Math.min(maxSeconds * 1000, cap) : fallback
  // A minute short of the limit, or some banks reject the request as too long.
  return new Date(now.getTime() + ms - 60_000).toISOString()
}

// ---------------------------------------------------------------------------
// Enable Banking payloads
// ---------------------------------------------------------------------------

export interface EbAccount {
  uid: string
  /** Same across consent renewals, unlike uid. */
  identification_hash?: string | null
  name?: string | null
  details?: string | null
  product?: string | null
  currency?: string | null
  cash_account_type?: string | null
  account_id?: { iban?: string | null; other?: { identification?: string | null } | null } | null
}

/** ISO 20022 cash account type to our kind. CARD is a credit card; SVGS savings; the rest current. */
export function kindFromCashAccountType(t: string | null | undefined): AccountKind {
  switch ((t ?? '').toUpperCase()) {
    case 'CARD': return 'credit_card'
    case 'SVGS': case 'MOMA': case 'LLSV': case 'ONDP': return 'savings'
    case 'LOAN': return 'loan'
    case 'MGLD': return 'mortgage'
    default: return 'current'
  }
}

/** The id we key a bank account on, so a renewed consent keeps its history. */
export const ebStableId = (a: EbAccount) => a.identification_hash || a.uid

export function ebAccountName(a: EbAccount, bankName: string): string {
  const iban = a.account_id?.iban ?? a.account_id?.other?.identification ?? ''
  const tail = iban ? ` ${iban.replace(/\s/g, '').slice(-4)}` : ''
  const base = a.name || a.product || a.details || bankName
  return `${base}${tail}`.trim()
}

export interface EbBalance { balance_amount?: { amount?: string | number; currency?: string } | null; balance_type?: string | null }

/** Prefer the booked closing balance, then interim available, then whatever came first. */
export function pickBalance(balances: EbBalance[]): { amount: number; currency: string } | null {
  if (!balances.length) return null
  const order = ['CLBD', 'ITBD', 'XPCD', 'ITAV', 'CLAV', 'OPBD']
  const sorted = [...balances].sort((a, b) => {
    const ia = order.indexOf((a.balance_type ?? '').toUpperCase())
    const ib = order.indexOf((b.balance_type ?? '').toUpperCase())
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)
  })
  const b = sorted[0]
  if (!b.balance_amount) return null
  return { amount: num(b.balance_amount.amount), currency: b.balance_amount.currency ?? 'GBP' }
}

export interface EbTransaction {
  entry_reference?: string | null
  transaction_id?: string | null
  transaction_amount?: { amount?: string | number; currency?: string } | null
  credit_debit_indicator?: string | null
  status?: string | null
  booking_date?: string | null
  value_date?: string | null
  transaction_date?: string | null
  remittance_information?: string[] | string | null
  creditor?: { name?: string | null } | null
  debtor?: { name?: string | null } | null
  bank_transaction_code?: { description?: string | null } | null
  note?: string | null
}

export interface ParsedTransaction {
  external_id: string
  booked_on: string
  amount: number
  currency: string
  description: string | null
  counterparty: string | null
  pending: boolean
}

/** One Enable Banking transaction to a row. Amounts come unsigned; the indicator gives the sign. */
export function parseEbTransaction(t: EbTransaction): ParsedTransaction | null {
  const date = t.booking_date || t.value_date || t.transaction_date
  if (!date || !t.transaction_amount) return null
  const raw = Math.abs(num(t.transaction_amount.amount))
  const credit = (t.credit_debit_indicator ?? '').toUpperCase() === 'CRDT'
  const amount = round2(credit ? raw : -raw)
  const remittance = Array.isArray(t.remittance_information) ? t.remittance_information.join(' ') : (t.remittance_information ?? '')
  const description = [remittance, t.note, t.bank_transaction_code?.description].map((s) => (s ?? '').trim()).find(Boolean) ?? null
  const counterparty = (credit ? t.debtor?.name : t.creditor?.name)?.trim() || null
  const pending = (t.status ?? 'BOOK').toUpperCase() !== 'BOOK'
  const id = t.entry_reference || t.transaction_id || `${date}|${amount}|${counterparty ?? ''}|${description ?? ''}`.slice(0, 200)
  return { external_id: id, booked_on: date.slice(0, 10), amount, currency: t.transaction_amount.currency ?? 'GBP', description, counterparty, pending }
}

// ---------------------------------------------------------------------------
// Crypto
// ---------------------------------------------------------------------------

/** Kraken asset codes to tickers: XXBT -> BTC, ZGBP -> GBP, ETH.F (earn) -> ETH. */
export function normaliseKrakenAsset(code: string): string {
  const base = code.split('.')[0].toUpperCase()
  const special: Record<string, string> = { XXBT: 'BTC', XBT: 'BTC', XXDG: 'DOGE', XDG: 'DOGE', XETH: 'ETH', XXRP: 'XRP', XLTC: 'LTC', XXLM: 'XLM', XETC: 'ETC', XZEC: 'ZEC', XXMR: 'XMR', ZGBP: 'GBP', ZUSD: 'USD', ZEUR: 'EUR', ZCAD: 'CAD', ZJPY: 'JPY' }
  if (special[base]) return special[base]
  return base
}

const FIAT = new Set(['GBP', 'USD', 'EUR', 'CAD', 'JPY', 'CHF', 'AUD'])
export const isFiat = (asset: string) => FIAT.has(asset.toUpperCase())

/**
 * GBP price per unit from Coinbase's exchange-rates feed (rates are units per
 * 1 GBP). Stablecoins and fiat use the same feed. Null when unknown.
 */
export function gbpPrice(asset: string, ratesPerGbp: Record<string, string | number>): number | null {
  const a = asset.toUpperCase()
  if (a === 'GBP') return 1
  const r = num(ratesPerGbp[a])
  return r > 0 ? 1 / r : null
}

/** Merge balances of the same asset (Kraken keeps spot and earn apart, Binance free and locked). */
export function mergeBalances(rows: { asset: string; quantity: number }[]): { asset: string; quantity: number }[] {
  const map = new Map<string, number>()
  for (const r of rows) {
    if (!Number.isFinite(r.quantity) || r.quantity === 0) continue
    map.set(r.asset, (map.get(r.asset) ?? 0) + r.quantity)
  }
  return [...map.entries()].map(([asset, quantity]) => ({ asset, quantity })).filter((r) => Math.abs(r.quantity) > 1e-12)
}

export type WalletChain = 'BTC' | 'ETH' | 'SOL'

/** Loose shape checks so a typo is caught before the first sync. */
export function validWalletAddress(chain: WalletChain, address: string): boolean {
  const a = address.trim()
  if (chain === 'BTC') return /^(bc1[02-9ac-hj-np-z]{11,87}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/.test(a)
  if (chain === 'ETH') return /^0x[0-9a-fA-F]{40}$/.test(a)
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)
}

export const maskAddress = (a: string) => (a.length > 14 ? `${a.slice(0, 6)}...${a.slice(-4)}` : a)

// ---------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------

export type ExchangeProvider = 'coinbase' | 'kraken' | 'binance'
export const EXCHANGE_LABEL: Record<ExchangeProvider, string> = { coinbase: 'Coinbase', kraken: 'Kraken', binance: 'Binance' }

export function parseExchangeForm(input: { provider?: string | null; key?: string | null; secret?: string | null; label?: string | null }):
  | { ok: true; provider: ExchangeProvider; key: string; secret: string; label: string }
  | { ok: false; message: string } {
  const provider = (input.provider ?? '') as ExchangeProvider
  if (!(provider in EXCHANGE_LABEL)) return { ok: false, message: 'Pick an exchange.' }
  const key = (input.key ?? '').trim()
  // Coinbase private keys are multi-line PEM; keep newlines, accept literal \n from a paste.
  const secret = (input.secret ?? '').trim().replace(/\\n/g, '\n')
  if (!key || !secret) return { ok: false, message: 'Paste both the key and the secret.' }
  if (provider === 'coinbase' && !secret.includes('PRIVATE KEY')) {
    return { ok: false, message: 'For Coinbase, paste the private key including the BEGIN and END lines. Create the key with the ECDSA signature algorithm.' }
  }
  const label = (input.label ?? '').trim() || EXCHANGE_LABEL[provider]
  return { ok: true, provider, key, secret, label: label.slice(0, 60) }
}

export function parseManualForm(input: { name?: string | null; kind?: string | null; value?: string | null; notes?: string | null }):
  | { ok: true; name: string; kind: AccountKind; value: number; notes: string | null }
  | { ok: false; message: string } {
  const name = (input.name ?? '').trim()
  if (!name) return { ok: false, message: 'Give it a name.' }
  if (!isAccountKind(input.kind)) return { ok: false, message: 'Pick a type.' }
  const value = Number((input.value ?? '').replace(/[£,\s]/g, ''))
  if (!Number.isFinite(value)) return { ok: false, message: 'Enter the value in pounds.' }
  return { ok: true, name: name.slice(0, 80), kind: input.kind, value: round2(Math.abs(value)), notes: (input.notes ?? '').trim() || null }
}

// ---------------------------------------------------------------------------
// Statement upload (UK banks have no free live feed)
// ---------------------------------------------------------------------------

export interface StatementLineIn { date: string; details: string; direction: 'in' | 'out'; amount: number }

/**
 * Statement lines to transactions. A CSV has no ids that survive a second
 * download, so each line is keyed on date, signed amount and its position
 * among identical lines that day: uploading an overlapping statement adds
 * only the lines that are new.
 */
export function statementTransactions(lines: StatementLineIn[]): ParsedTransaction[] {
  const seen = new Map<string, number>()
  return [...lines]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((l) => {
      const amount = round2(l.direction === 'in' ? Math.abs(l.amount) : -Math.abs(l.amount))
      const base = `${l.date}|${amount.toFixed(2)}`
      const n = (seen.get(base) ?? 0) + 1
      seen.set(base, n)
      const parts = l.details.split(' | ').map((s) => s.trim()).filter(Boolean)
      return {
        external_id: `stmt:${base}|${n}`,
        booked_on: l.date,
        amount,
        currency: 'GBP',
        description: parts.slice(1).join(' ') || null,
        counterparty: parts[0] || null,
        pending: false,
      }
    })
}
