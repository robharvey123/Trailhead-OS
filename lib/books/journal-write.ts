// Writes a balanced journal and its lines. Server only.

import type { SupabaseClient } from '@supabase/supabase-js'
import { journalTotals, type JournalInput } from './journals'

export async function insertJournal(supabase: SupabaseClient, userId: string | null, j: JournalInput): Promise<string> {
  if (journalTotals(j.lines).difference !== 0) throw new Error('Debits and credits must be equal')
  const { data: journal, error } = await supabase
    .from('journals')
    .insert({ date: j.date, kind: j.kind, reference: j.reference, description: j.description, created_by: userId })
    .select('id')
    .single<{ id: string }>()
  if (error) throw new Error(error.message)
  const { error: linesErr } = await supabase.from('journal_lines').insert(
    j.lines.map((l, i) => ({
      journal_id: journal.id,
      account_code: l.accountCode,
      debit: l.debit,
      credit: l.credit,
      description: l.description,
      sort_order: i,
    }))
  )
  if (linesErr) {
    await supabase.from('journals').delete().eq('id', journal.id)
    throw new Error(linesErr.message)
  }
  return journal.id
}
