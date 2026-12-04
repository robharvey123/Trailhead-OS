// What still needs attention before the ledger can be trusted. Pure.

import { roundMoney } from '@/lib/types'
import { CODES, ledgerImbalance, trialBalance, type Ledger, type LedgerAccount, type LedgerBankAccount, type YearEnd } from './ledger'

export interface LedgerCheck {
  key: string
  ok: boolean
  title: string
  detail: string
  href?: string
}

export interface BankCheck {
  code: string
  name: string
  currency: string
  /** In pounds, from the ledger. */
  ledger: number
  /** In the account's own currency, as the bank last reported it. */
  bank: number
}

export function bankChecks(ledger: Ledger, accounts: LedgerAccount[], bankAccounts: LedgerBankAccount[], asAt: string, ye: YearEnd): BankCheck[] {
  const tb = new Map(trialBalance(ledger, accounts, asAt, ye).map((b) => [b.account.code, b.balance]))
  return accounts
    .filter((a) => a.bankAccountId)
    .map((a) => {
      const bank = bankAccounts.find((b) => b.id === a.bankAccountId)
      return { code: a.code, name: a.name, currency: bank?.currency ?? 'GBP', ledger: tb.get(a.code) ?? 0, bank: bank?.balance ?? 0 }
    })
}

const lines = (n: number) => `${n} line${n === 1 ? '' : 's'}`
const money = (n: number) => `£${Math.abs(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function ledgerChecks(ledger: Ledger, accounts: LedgerAccount[], asAt: string, ye: YearEnd): LedgerCheck[] {
  const tb = new Map(trialBalance(ledger, accounts, asAt, ye).map((b) => [b.account.code, b.balance]))
  const count = (kind: string) => ledger.issues.filter((i) => i.kind === kind).length
  const suspenseLines = new Set(ledger.postings.filter((p) => p.code === CODES.suspense && p.source.kind === 'bank' && p.date <= asAt).map((p) => p.source.id)).size
  const suspense = tb.get(CODES.suspense) ?? 0
  const notInFeed = tb.get(CODES.notInFeed) ?? 0
  const transfers = tb.get(CODES.transfers) ?? 0
  const imbalance = ledgerImbalance(ledger)
  const unconverted = count('unconverted') + count('expense_unconverted')
  const estimated = count('estimated_rate')
  const mismatched = count('expense_mismatch')
  const unknown = count('unknown_bank') + count('unknown_account')

  return [
    {
      key: 'suspense',
      ok: roundMoney(suspense) === 0,
      title: suspense === 0 ? 'Every bank line is explained' : `${suspenseLines} bank ${lines(suspenseLines).replace(/^\d+ /, '')} not explained`,
      detail:
        suspense === 0
          ? 'Nothing is sitting in suspense.'
          : `${money(suspense)} net is in suspense. Match each line to an invoice, add it as an expense, or explain it to an account such as the director’s loan.`,
      href: '/expenses/bank',
    },
    {
      key: 'not_in_feed',
      ok: roundMoney(notInFeed) === 0,
      title: notInFeed === 0 ? 'Every invoice payment is in the bank' : 'Invoice payments not matched to a bank line',
      detail:
        notInFeed === 0
          ? 'Each payment recorded on an invoice is matched to its bank line.'
          : `${money(notInFeed)} of payments recorded on invoices have no bank line. Match them in the bank feed so the bank balance is right.`,
      href: '/books/accounts/1250',
    },
    {
      key: 'transfers',
      ok: roundMoney(transfers) === 0,
      title: transfers === 0 ? 'Transfers between your accounts net to nil' : 'Transfers between your accounts do not net to nil',
      detail:
        transfers === 0
          ? 'Every exchange and own-account transfer has both sides.'
          : `${money(transfers)} is left in transfers. One side of a transfer is missing, usually a statement that has not been imported.`,
      href: '/books/accounts/1290',
    },
    {
      key: 'currency',
      ok: unconverted === 0,
      title: unconverted === 0 ? 'Every foreign currency line has a pound value' : `${unconverted} foreign currency ${lines(unconverted).replace(/^\d+ /, '')} left out`,
      detail:
        unconverted === 0
          ? estimated > 0
            ? `${lines(estimated)} valued at the rate of the nearest currency exchange. Check ${estimated === 1 ? 'it' : 'them'} on the account.`
            : 'Nothing is left out.'
          : 'These have no pound value yet and are not in the books. Match them to an invoice or exchange them in Revolut.',
    },
    {
      key: 'mismatch',
      ok: mismatched === 0 && unknown === 0,
      title: mismatched + unknown === 0 ? 'Expenses agree with the bank' : `${lines(mismatched + unknown)} ${mismatched + unknown === 1 ? 'needs' : 'need'} a look`,
      detail:
        mismatched + unknown === 0
          ? 'Every expense paid from the bank matches its bank line.'
          : 'Some expenses differ from their bank line, or point at an account or bank that does not exist. The difference is in suspense.',
      href: '/books/accounts/9999',
    },
    {
      key: 'balanced',
      ok: imbalance === 0,
      title: imbalance === 0 ? 'Debits equal credits' : 'The ledger does not balance',
      detail: imbalance === 0 ? 'Every entry balances.' : `Out by ${money(imbalance)}. A journal is unbalanced.`,
      href: '/books/journals',
    },
  ]
}
