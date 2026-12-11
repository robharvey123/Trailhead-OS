import type { SupabaseClient } from '@supabase/supabase-js'
import type { UserRole } from '@/lib/types'

/**
 * Team access: what a seat (Sales Lead or Team member) may use, and which
 * products it works on. The database enforces both (user_modules,
 * user_products, seat_can(), tags_in_sales_scope()); this file is the
 * catalogue and the readers the UI uses. Owner and admin ignore all of it.
 */

export type ModuleKey = 'call_queue' | 'pipeline' | 'contacts' | 'outreach' | 'tasks' | 'projects' | 'enquiries'
export type ModuleLevel = 'view' | 'edit'
export type ModuleSetting = ModuleLevel | 'off'
export type SeatRole = Extract<UserRole, 'sales' | 'team'>

export type ModuleDef = {
  key: ModuleKey
  label: string
  description: string
  /** False when the module's pages for seats are not built yet: it can be set, and shows as coming soon. */
  available: boolean
  /** Levels offered. Read-only areas have no Edit. */
  levels: ModuleLevel[]
}

export const MODULES: ModuleDef[] = [
  { key: 'call_queue', label: 'Call queue', description: 'Who to ring today, log the outcome in one tap.', available: true, levels: ['view', 'edit'] },
  { key: 'pipeline', label: 'Pipeline', description: 'Leads by stage, drag to move.', available: true, levels: ['view', 'edit'] },
  { key: 'contacts', label: 'Contacts', description: 'Contacts in their products only.', available: true, levels: ['view', 'edit'] },
  { key: 'tasks', label: 'Tasks', description: 'Their own tasks. Edit lets them add tasks and tick them off.', available: true, levels: ['view', 'edit'] },
  { key: 'projects', label: 'Projects', description: 'Projects in their products: the plan, milestones and tasks.', available: true, levels: ['view'] },
  { key: 'outreach', label: 'Outreach', description: 'Campaigns for their products: progress, opens and replies.', available: true, levels: ['view'] },
  { key: 'enquiries', label: 'Enquiries', description: 'Website and Engineer OS sign-up enquiries.', available: false, levels: ['view', 'edit'] },
]

/** Always on for every seat, and always their own: shown on the access page as fixed lines. */
export const FIXED_AREAS = [
  { label: 'Today', description: 'Home screen with their calls, tasks and what is due.' },
  { label: 'Inbox', description: 'Their own Gmail. Emails with contacts log to the CRM.' },
  { label: 'Calendar', description: 'Their own Google Calendar and bookings.' },
]

/** Owner only, whatever the role or switches. */
export const NEVER_SHARED = [
  'Books and VAT',
  'Banking and Revolut',
  'Payroll and directors',
  'Invoices, quotes, retainers',
  'Expenses and timesheets',
  'Your own mailbox',
  'Engagements and fees',
  'Company settings',
]

export type RolePreset = {
  role: SeatRole
  label: string
  summary: string
  modules: Partial<Record<ModuleKey, ModuleLevel>>
}

export const ROLE_PRESETS: Record<SeatRole, RolePreset> = {
  sales: {
    role: 'sales',
    label: 'Sales Lead',
    summary: 'Phone sales. Calls, pipeline, contacts.',
    modules: { call_queue: 'edit', pipeline: 'edit', contacts: 'edit', tasks: 'edit' },
  },
  team: {
    role: 'team',
    label: 'Team member',
    summary: 'Outreach, tasks and project work.',
    modules: { contacts: 'edit', outreach: 'view', tasks: 'edit', projects: 'view', pipeline: 'view' },
  },
}

export const isSeatRole = (role: string | null | undefined): role is SeatRole => role === 'sales' || role === 'team'

export type ModuleMap = Record<ModuleKey, ModuleSetting>

export function emptyModuleMap(): ModuleMap {
  return Object.fromEntries(MODULES.map((m) => [m.key, 'off'])) as ModuleMap
}

export function presetModuleMap(role: SeatRole): ModuleMap {
  return { ...emptyModuleMap(), ...ROLE_PRESETS[role].modules }
}

/** True when the module map differs from the role's preset. */
export function isCustomised(role: SeatRole, modules: ModuleMap): boolean {
  const preset = presetModuleMap(role)
  return MODULES.some((m) => preset[m.key] !== modules[m.key])
}

export function canUse(modules: ModuleMap, key: ModuleKey, level: ModuleLevel = 'view'): boolean {
  const v = modules[key]
  return level === 'view' ? v === 'view' || v === 'edit' : v === 'edit'
}

/** Rows from user_modules into a full map (missing = off). */
export function toModuleMap(rows: { module: string; level: string }[]): ModuleMap {
  const map = emptyModuleMap()
  for (const r of rows) {
    if (MODULES.some((m) => m.key === r.module) && (r.level === 'view' || r.level === 'edit')) {
      map[r.module as ModuleKey] = r.level
    }
  }
  return map
}

export type TeamProduct = { slug: string; label: string; tag_prefix: string; colour: string | null; sort_order: number }

export async function listTeamProducts(supabase: SupabaseClient): Promise<TeamProduct[]> {
  const { data } = await supabase.from('team_products').select('slug, label, tag_prefix, colour, sort_order').order('sort_order')
  return (data ?? []) as TeamProduct[]
}

export type SeatAccess = {
  /** False for owner/admin/employee: they see everything and the maps below are full. */
  isSeat: boolean
  modules: ModuleMap
  products: TeamProduct[]
}

const FULL_MODULES = Object.fromEntries(MODULES.map((m) => [m.key, 'edit'])) as ModuleMap

/**
 * What the signed-in user may use. For a seat: its switches and products.
 * For anyone else: everything. RLS lets a seat read only its own rows.
 */
export async function getAccessFor(
  supabase: SupabaseClient,
  userId: string,
  role: UserRole | null | undefined
): Promise<SeatAccess> {
  const products = await listTeamProducts(supabase)
  if (!isSeatRole(role)) return { isSeat: false, modules: FULL_MODULES, products }
  const [{ data: moduleRows }, { data: productRows }] = await Promise.all([
    supabase.from('user_modules').select('module, level').eq('user_id', userId),
    supabase.from('user_products').select('product_slug').eq('user_id', userId),
  ])
  const mine = new Set((productRows ?? []).map((r) => String(r.product_slug)))
  return {
    isSeat: true,
    modules: toModuleMap((moduleRows ?? []) as { module: string; level: string }[]),
    products: products.filter((p) => mine.has(p.slug)),
  }
}

/** Tag prefixes a user's contacts must carry (the seat's products, or every product). */
export function scopePrefixes(access: SeatAccess): string[] {
  return access.products.map((p) => p.tag_prefix)
}

/** The /sales pages and the module each needs. Dashboard and Settings are always there. */
export const SALES_PAGE_MODULES: Record<string, ModuleKey | null> = {
  '/sales/dashboard': null,
  '/sales/inbox': null,
  '/sales/calendar': null,
  '/sales/queue': 'call_queue',
  '/sales/pipeline': 'pipeline',
  '/sales/contacts': 'contacts',
  '/sales/leads': 'enquiries',
  '/sales/tasks': 'tasks',
  '/sales/outreach': 'outreach',
  '/sales/projects': 'projects',
  '/sales/settings': null,
}
