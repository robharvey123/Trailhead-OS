import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { EXPENSE_CATEGORIES, bulkReview, saveBankRule } from '@/lib/bank/bulk'
import { isVatCode } from '@/lib/books/books'
import { checkExplainAccount } from '@/lib/books/explain'
import { requireBankAdmin } from '@/lib/revolut/admin-route'
import type { ExpenseCategory } from '@/lib/types'

export const runtime = 'nodejs'
export const maxDuration = 60

const MAX_IDS = 1000

/**
 * Review many bank lines at once. Admin only.
 *   { ids, action: 'expense', category, vat_code?, billable?, rules?: [{ key, direction }] }
 *   { ids, action: 'ignore', rules?: [...] }
 *   { ids, action: 'explain', ledger_account_code, rules?: [...] }
 * Each entry in rules is saved so future lines with that key are coded the same way.
 */
export async function POST(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>

  const ids = Array.isArray(body.ids) ? body.ids.filter((id): id is string => typeof id === 'string' && id.length > 0) : []
  if (ids.length === 0) return NextResponse.json({ error: 'Choose at least one line.' }, { status: 400 })
  if (ids.length > MAX_IDS) return NextResponse.json({ error: `Choose ${MAX_IDS} lines or fewer at a time.` }, { status: 400 })

  const action = body.action === 'expense' || body.action === 'ignore' || body.action === 'explain' ? body.action : null
  if (!action) return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  const supabase = auth.supabase as unknown as SupabaseClient

  let ledgerCode: string | null = null
  if (action === 'explain') {
    ledgerCode = typeof body.ledger_account_code === 'string' ? body.ledger_account_code : null
    const check = await checkExplainAccount(supabase, ledgerCode)
    if (check) return NextResponse.json({ error: check }, { status: 400 })
  }

  const category = typeof body.category === 'string' ? (body.category as ExpenseCategory) : undefined
  if (action === 'expense' && (!category || !EXPENSE_CATEGORIES.includes(category))) {
    return NextResponse.json({ error: 'Choose a category.' }, { status: 400 })
  }
  const vatCode = isVatCode(body.vat_code) ? body.vat_code : null
  const billable = Boolean(body.billable)

  try {
    const result = await bulkReview(supabase, auth.user.id, { ids, action, category, vatCode, billable, ledgerCode })

    const rules = Array.isArray(body.rules) ? body.rules.slice(0, 200) : []
    let rulesSaved = 0
    let ruleError: string | null = null
    for (const entry of rules) {
      const rule = entry as { key?: unknown; direction?: unknown }
      const key = typeof rule.key === 'string' ? rule.key.trim().slice(0, 200) : ''
      const direction = rule.direction === 'in' ? 'in' : 'out'
      if (!key || (action === 'expense' && direction !== 'out')) continue
      try {
        await saveBankRule(supabase, auth.user.id, {
          match_key: key,
          direction,
          action,
          category: action === 'expense' ? category ?? null : null,
          vat_code: action === 'expense' ? vatCode : null,
          billable: action === 'expense' ? billable : false,
          ...(action === 'explain' ? { ledger_account_code: ledgerCode } : {}),
        })
        rulesSaved += 1
      } catch (err) {
        ruleError = err instanceof Error ? err.message : 'The rule could not be saved.'
        break
      }
    }
    return NextResponse.json({ ok: true, ...result, rulesSaved, ruleError })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to update the lines' }, { status: 500 })
  }
}
