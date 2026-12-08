'use client'

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import SettingsCard from '@/components/os/settings/SettingsCard'
import {
  FIXED_AREAS,
  MODULES,
  ROLE_PRESETS,
  isCustomised,
  presetModuleMap,
  type ModuleMap,
  type ModuleSetting,
  type SeatRole,
  type TeamProduct,
} from '@/lib/auth/access'
import { inviteTeamMember, saveTeamAccess } from '@/app/(os)/settings/team/actions'

const LEVELS: { value: ModuleSetting; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'view', label: 'View' },
  { value: 'edit', label: 'Edit' },
]

type Props =
  | {
      mode: 'invite'
      products: TeamProduct[]
      productCounts: Record<string, number>
    }
  | {
      mode: 'edit'
      userId: string
      firstName: string
      initialRole: SeatRole
      initialModules: ModuleMap
      initialProducts: string[]
      products: TeamProduct[]
      productCounts: Record<string, number>
    }

/**
 * Role, module switches and products for one seat. Picking a role resets the
 * switches to that role's preset; any change after that shows as custom.
 */
export default function TeamAccessForm(props: Props) {
  const router = useRouter()
  const startRole: SeatRole = props.mode === 'edit' ? props.initialRole : 'sales'
  const startModules = props.mode === 'edit' ? props.initialModules : presetModuleMap('sales')
  const startProducts = props.mode === 'edit' ? props.initialProducts : props.products.slice(0, 2).map((p) => p.slug)

  const [role, setRole] = useState<SeatRole>(startRole)
  const [modules, setModules] = useState<ModuleMap>(startModules)
  const [products, setProducts] = useState<string[]>(startProducts)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [link, setLink] = useState<{ url: string; emailed: boolean } | null>(null)
  const [pending, startTransition] = useTransition()

  const who = props.mode === 'edit' ? props.firstName : 'They'
  const custom = isCustomised(role, modules)
  const dirty = useMemo(() => {
    if (props.mode === 'invite') return true
    if (role !== startRole) return true
    if (MODULES.some((m) => modules[m.key] !== startModules[m.key])) return true
    const a = [...products].sort().join(',')
    const b = [...startProducts].sort().join(',')
    return a !== b
  }, [props.mode, role, modules, products, startRole, startModules, startProducts])

  function pickRole(next: SeatRole) {
    setRole(next)
    setModules(presetModuleMap(next))
    setSaved(false)
  }

  function setModule(key: keyof ModuleMap, value: ModuleSetting) {
    setModules((m) => ({ ...m, [key]: value }))
    setSaved(false)
  }

  function toggleProduct(slug: string) {
    setProducts((list) => (list.includes(slug) ? list.filter((s) => s !== slug) : [...list, slug]))
    setSaved(false)
  }

  function submit() {
    setError(null)
    startTransition(async () => {
      if (props.mode === 'invite') {
        const res = await inviteTeamMember({ name, email, role, modules, products })
        if (!res.ok) return setError(res.error)
        setLink(res.link ? { url: res.link, emailed: Boolean(res.emailed) } : null)
        if (res.userId) router.push(`/settings/team/${res.userId}?invited=${res.emailed ? 'emailed' : 'link'}`)
        return
      }
      const res = await saveTeamAccess({ userId: props.userId, role, modules, products })
      if (!res.ok) return setError(res.error)
      setSaved(true)
      router.refresh()
    })
  }

  return (
    <div className="space-y-5">
      {props.mode === 'invite' ? (
        <SettingsCard title="Who" description="They get an email with a one-time sign-in link, then choose a password.">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <label className="block">
              <span className="field-label">Full name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} className="os-input mt-1.5 w-full" placeholder="Francesca Harvey" required />
            </label>
            <label className="block">
              <span className="field-label">Email</span>
              <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" className="os-input mt-1.5 w-full" placeholder="name@trailheadholdings.uk" required />
            </label>
          </div>
        </SettingsCard>
      ) : null}

      <SettingsCard title="Role" description="A starting point. Switch any area on or off below.">
        <div role="radiogroup" aria-label="Role" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {(Object.keys(ROLE_PRESETS) as SeatRole[]).map((r) => {
            const preset = ROLE_PRESETS[r]
            const on = role === r
            return (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => pickRole(r)}
                className={`rounded-card border px-4 py-3 text-left transition ${
                  on ? 'border-[color:var(--accent-strong)] bg-[var(--accent-dim)]' : 'border-[color:var(--border)] bg-[var(--bg)] hover:bg-[var(--surface)]'
                }`}
              >
                <span className="block font-semibold text-[color:var(--text)]">{preset.label}</span>
                <span className="mt-0.5 block text-sm text-[color:var(--text-2)]">{preset.summary}</span>
              </button>
            )
          })}
        </div>
      </SettingsCard>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <SettingsCard
          title={props.mode === 'edit' ? `What ${props.firstName} can use` : 'What they can use'}
          description="Set by the role. Change any line and it shows as custom."
          status={custom ? <span className="status-badge no-dot status-amber">Custom</span> : null}
          flush
        >
          <ul className="divide-y divide-[color:var(--border)] border-t border-[color:var(--border)]">
            {FIXED_AREAS.map((a) => (
              <li key={a.label} className="flex items-center justify-between gap-4 px-5 py-3 sm:px-6">
                <div className="min-w-0">
                  <p className="font-semibold text-[color:var(--text)]">{a.label}</p>
                  <p className="text-sm text-[color:var(--text-3)]">{a.description}</p>
                </div>
                <span className="status-badge no-dot status-grey whitespace-nowrap">Always on</span>
              </li>
            ))}
            {MODULES.map((m) => (
              <li key={m.key} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-6">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-[color:var(--text)]">
                    {m.label}
                    {!m.available ? <span className="ml-2 text-xs font-medium text-[color:var(--text-3)]">Coming next</span> : null}
                  </p>
                  <p className="text-sm text-[color:var(--text-3)]">{m.description}</p>
                </div>
                <div className="seg-toggle" role="radiogroup" aria-label={m.label}>
                  {LEVELS.filter((l) => l.value === 'off' || m.levels.includes(l.value as 'view' | 'edit')).map((l) => (
                    <button
                      key={l.value}
                      type="button"
                      role="radio"
                      aria-checked={modules[m.key] === l.value}
                      className={modules[m.key] === l.value ? 'active' : ''}
                      onClick={() => setModule(m.key, l.value)}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </SettingsCard>

        <SettingsCard title="Products" description={`${who} only see${props.mode === 'edit' ? 's' : ''} contacts, campaigns and projects for the products ticked here.`}>
          <ul className="divide-y divide-[color:var(--border)]">
            {props.products.map((p) => (
              <li key={p.slug}>
                <label className="flex cursor-pointer items-center gap-3 py-2.5">
                  <input type="checkbox" checked={products.includes(p.slug)} onChange={() => toggleProduct(p.slug)} className="h-4 w-4" />
                  <span aria-hidden="true" className="h-2 w-2 rounded-pill" style={{ background: p.colour ?? 'var(--grey)' }} />
                  <span className="flex-1 text-[color:var(--text)]">{p.label}</span>
                  <span className="text-sm text-[color:var(--text-3)]">{props.productCounts[p.slug] ?? 0} contacts</span>
                </label>
              </li>
            ))}
          </ul>
        </SettingsCard>
      </div>

      <div className="os-card flex flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-6">
        <p className="text-sm" role="status" aria-live="polite">
          {error ? (
            <span className="text-[color:var(--red-strong)]">{error}</span>
          ) : link ? (
            <span className="text-[color:var(--green-strong)]">{link.emailed ? 'Invite sent.' : 'Login created. Email failed, copy the link from the next page.'}</span>
          ) : saved ? (
            <span className="text-[color:var(--green-strong)]">Saved</span>
          ) : dirty && props.mode === 'edit' ? (
            <span className="text-[color:var(--amber-strong)]">Unsaved changes</span>
          ) : props.mode === 'invite' ? (
            <span className="text-[color:var(--text-3)]">Access applies as soon as they sign in.</span>
          ) : (
            <span className="text-[color:var(--text-3)]">All changes saved</span>
          )}
        </p>
        <button type="button" className="btn btn-primary btn-sm" onClick={submit} disabled={pending || (props.mode === 'edit' && !dirty)}>
          {pending ? 'Saving…' : props.mode === 'invite' ? 'Save and send invite' : 'Save'}
        </button>
      </div>
    </div>
  )
}
