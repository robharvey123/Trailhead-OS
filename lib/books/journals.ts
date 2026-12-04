// Manual journals: validation, and reading a trial balance exported from
// FreeAgent (or Xero, or a spreadsheet) into opening balance lines. Pure.

import { roundMoney } from '@/lib/types'
import type { LedgerAccount } from './ledger'

export interface JournalLineInput {
  accountCode: string
  debit: number
  credit: number
  description: string | null
}

export interface JournalInput {
  date: string
  kind: 'manual' | 'opening' | 'dividend' | 'salary' | 'tax'
  reference: string | null
  description: string
  lines: JournalLineInput[]
}

const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) ? roundMoney(n) : NaN
}

export function parseJournal(body: Record<string, unknown>, accounts: LedgerAccount[]): { ok: true; value: JournalInput } | { ok: false; error: string } {
  const date = typeof body.date === 'string' ? body.date : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: 'Pick a date' }
  const kind = body.kind === 'opening' ? 'opening' : 'manual'
  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 200) : ''
  if (!description) return { ok: false, error: 'Add a description' }
  const reference = typeof body.reference === 'string' && body.reference.trim() ? body.reference.trim().slice(0, 60) : null
  const raw = Array.isArray(body.lines) ? (body.lines as Array<Record<string, unknown>>) : []
  const codes = new Set(accounts.map((a) => a.code))
  const lines: JournalLineInput[] = []
  for (const [i, l] of raw.entries()) {
    const accountCode = typeof l.accountCode === 'string' ? l.accountCode : ''
    const debit = num(l.debit ?? 0)
    const credit = num(l.credit ?? 0)
    if (Number.isNaN(debit) || Number.isNaN(credit) || debit < 0 || credit < 0) return { ok: false, error: `Line ${i + 1}: amounts must be positive numbers` }
    if (debit === 0 && credit === 0) continue
    if (!codes.has(accountCode)) return { ok: false, error: `Line ${i + 1}: pick an account` }
    // A line with both sides is netted to one.
    const net = roundMoney(debit - credit)
    lines.push({
      accountCode,
      debit: net > 0 ? net : 0,
      credit: net < 0 ? -net : 0,
      description: typeof l.description === 'string' && l.description.trim() ? l.description.trim().slice(0, 200) : null,
    })
  }
  if (lines.length < 2) return { ok: false, error: 'A journal needs at least two lines' }
  const out = journalTotals(lines)
  if (out.difference !== 0) return { ok: false, error: `Debits and credits differ by ${out.difference.toFixed(2)}` }
  return { ok: true, value: { date, kind, reference, description, lines } }
}

export function journalTotals(lines: Array<{ debit: number; credit: number }>) {
  const debits = roundMoney(lines.reduce((s, l) => s + (Number(l.debit) || 0), 0))
  const credits = roundMoney(lines.reduce((s, l) => s + (Number(l.credit) || 0), 0))
  return { debits, credits, difference: roundMoney(debits - credits) }
}

// ── Trial balance import ─────────────────────────────────

/** Splits one CSV line, honouring double quotes. */
export function splitCsvLine(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"'
        i++
      } else if (ch === '"') quoted = false
      else cur += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',' || ch === '\t') {
      out.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  out.push(cur.trim())
  return out
}

/** "£1,234.56" → 1234.56, "(12.00)" → -12, "" → 0. NaN when it is not a number. */
export function parseAmount(value: string | undefined): number {
  const v = (value ?? '').trim()
  if (v === '' || v === '-') return 0
  const negative = /^\(.*\)$/.test(v) || v.startsWith('-')
  const n = Number(v.replace(/[()£$€,\s-]/g, ''))
  if (!Number.isFinite(n)) return NaN
  return roundMoney(negative ? -n : n)
}

export interface ImportedRow {
  /** The account name and code as they appear in the file. */
  label: string
  /** Positive is a debit balance. */
  balance: number
  /** Suggested account. Null when nothing fits, and the row needs a pick. */
  accountCode: string | null
}

const RULES: Array<[RegExp, string]> = [
  [/director.?s? ?(current|loan)|\bdla\b/i, '2500'],
  [/share capital|ordinary shares?/i, '3000'],
  [/retained (earnings|profit)|profit and loss (account|reserve)|p ?& ?l reserve/i, '3100'],
  [/dividend/i, '3200'],
  [/trade debtors|debtors control|accounts receivable/i, '1100'],
  [/trade creditors|creditors control|accounts payable/i, '2100'],
  [/prepayment/i, '1150'],
  [/accrual/i, '2300'],
  [/deferred income/i, '2310'],
  [/corporation tax/i, '2220'],
  [/paye|national insurance|\bni\b/i, '2210'],
  [/\bvat\b/i, '2200'],
  [/computer.*depreciation|depreciation.*computer/i, '0031'],
  [/office.*depreciation|depreciation.*office/i, '0041'],
  [/computer equipment/i, '0030'],
  [/office equipment|furniture/i, '0040'],
  [/suspense/i, '9999'],
]

/** The ledger account a trial balance row most likely belongs to. */
export function suggestAccount(label: string, accounts: LedgerAccount[]): string | null {
  const live = accounts.filter((a) => !a.archived)
  const code = label.match(/\b(\d{3,4})\b/)?.[1]
  const clean = label.replace(/\b\d{3,4}\b/, '').replace(/[^a-z0-9 ]/gi, ' ').replace(/\s+/g, ' ').trim().toLowerCase()
  const exact = live.find((a) => a.name.toLowerCase() === clean)
  if (exact) return exact.code
  const banks = live.filter((a) => a.subtype === 'bank' && a.bankAccountId)
  if (/tide/i.test(label)) return banks.find((a) => /tide/i.test(a.name))?.code ?? null
  if (/revolut/i.test(label)) return banks.find((a) => /revolut/i.test(a.name) && /gbp/i.test(a.name))?.code ?? null
  for (const [re, target] of RULES) if (re.test(label) && live.some((a) => a.code === target)) return target
  if (code && code.length === 4 && live.some((a) => a.code === code)) return code
  return null
}

/**
 * Reads a trial balance. Wants a header row naming the account column and
 * either Debit and Credit columns or one Balance column (positive a debit).
 */
export function parseTrialBalance(text: string, accounts: LedgerAccount[]): { rows: ImportedRow[]; error?: string } {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const headerIndex = lines.findIndex((l) => /debit|credit|balance|amount/i.test(l) && splitCsvLine(l).filter(Boolean).length >= 2)
  if (headerIndex < 0) return { rows: [], error: 'Could not find a header row with Debit and Credit, or Balance, columns' }
  const header = splitCsvLine(lines[headerIndex]).map((h) => h.toLowerCase())
  const find = (re: RegExp) => header.findIndex((h) => re.test(h))
  const debitCol = find(/debit/)
  const creditCol = find(/credit/)
  const balanceCol = find(/balance|amount|total/)
  const codeCol = find(/code|nominal/)
  let nameCol = find(/name|account|category|description/)
  if (nameCol === codeCol) nameCol = header.findIndex((h, i) => i !== codeCol && /name|account|category|description/.test(h))
  if (nameCol < 0) nameCol = header.findIndex((_, i) => i !== debitCol && i !== creditCol && i !== balanceCol && i !== codeCol)
  if (debitCol < 0 && balanceCol < 0) return { rows: [], error: 'Could not find Debit and Credit, or Balance, columns' }

  const rows: ImportedRow[] = []
  for (const line of lines.slice(headerIndex + 1)) {
    const cells = splitCsvLine(line)
    const name = cells[nameCol] ?? ''
    if (!name || /^total/i.test(name)) continue
    const balance =
      debitCol >= 0 ? roundMoney(parseAmount(cells[debitCol]) - (creditCol >= 0 ? parseAmount(cells[creditCol]) : 0)) : parseAmount(cells[balanceCol])
    if (Number.isNaN(balance) || balance === 0) continue
    const label = codeCol >= 0 && cells[codeCol] ? `${cells[codeCol]} ${name}` : name
    rows.push({ label, balance, accountCode: suggestAccount(label, accounts) })
  }
  return { rows }
}
