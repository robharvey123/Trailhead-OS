import Link from 'next/link'
import PageHeader from '@/components/ui/PageHeader'
import { requireModule } from '@/lib/auth/seat-guard'
import { listSeatProjects } from '@/lib/sales/team-data'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Projects' }
export const dynamic = 'force-dynamic'

export default async function SeatProjectsPage() {
  const access = await requireModule('projects')
  const supabase = await createClient()
  const projects = await listSeatProjects(supabase)
  const label = new Map(access.products.map((p) => [p.slug, p.label]))

  return (
    <div className="space-y-5">
      <PageHeader title="Projects" description="Projects in your products." />
      {projects.length === 0 ? (
        <div className="os-card px-5 py-6 text-sm text-[color:var(--text-3)]">No projects in your products yet.</div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {projects.map((p) => {
            const total = p.open_tasks + p.done_tasks
            const pct = total ? Math.round((p.done_tasks / total) * 100) : 0
            return (
              <Link key={p.id} href={`/sales/projects/${p.id}`} className="os-card block px-5 py-4 no-underline transition hover:shadow-[var(--shadow-lg)]">
                <p className="os-label">{p.product_slug ? label.get(p.product_slug) ?? '' : ''}</p>
                <h2 className="mt-1 text-base font-semibold text-[color:var(--text)]">{p.name}</h2>
                {p.description ? <p className="mt-1 line-clamp-2 text-sm text-[color:var(--text-2)]">{p.description}</p> : null}
                <div className="mt-4 flex items-center gap-3">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-pill bg-[var(--surface-3)]">
                    <div className="h-full bg-[var(--blue)]" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="text-sm text-[color:var(--text-2)]">{p.done_tasks} of {total} tasks done</span>
                </div>
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}
