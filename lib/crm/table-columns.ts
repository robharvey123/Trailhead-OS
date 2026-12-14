/**
 * Column picker for the CRM list tables (Contacts, Accounts).
 *
 * Each user's choice is saved in their Supabase auth user_metadata under
 * `crm_columns`, so it follows them across devices with no SQL. It is stored as
 * a map of column id to shown/hidden, so a column added later still falls back
 * to its own default for people who saved a choice before it existed.
 */

export type CrmTable = 'contacts' | 'accounts'

export type ColumnVisibility = Record<string, boolean>

export interface ColumnMeta {
  id: string
  label: string
  /** Shown when the user has made no choice for this column. */
  defaultVisible: boolean
  /** Always shown, cannot be hidden (the record name). */
  locked?: boolean
}

export const CRM_COLUMNS_KEY = 'crm_columns'

/** Keep only known ids with boolean values. Anything else is dropped. */
export function sanitizeVisibility(raw: unknown, columns: ColumnMeta[]): ColumnVisibility {
  const out: ColumnVisibility = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  const known = new Set(columns.map((c) => c.id))
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (known.has(id) && typeof value === 'boolean') out[id] = value
  }
  return out
}

export function isColumnVisible(column: ColumnMeta, visibility: ColumnVisibility): boolean {
  if (column.locked) return true
  return visibility[column.id] ?? column.defaultVisible
}

/** Columns to render, in definition order. */
export function visibleColumns<T extends ColumnMeta>(columns: T[], visibility: ColumnVisibility): T[] {
  return columns.filter((c) => isColumnVisible(c, visibility))
}

/** Read one table's saved choice out of a user's metadata. */
export function visibilityFromMetadata(
  metadata: Record<string, unknown> | null | undefined,
  table: CrmTable,
): Record<string, unknown> | null {
  const all = metadata?.[CRM_COLUMNS_KEY]
  if (!all || typeof all !== 'object' || Array.isArray(all)) return null
  const one = (all as Record<string, unknown>)[table]
  return one && typeof one === 'object' && !Array.isArray(one) ? (one as Record<string, unknown>) : null
}
