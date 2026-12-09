import Link from 'next/link'
import { notFound } from 'next/navigation'
import PageHeader from '@/components/ui/PageHeader'
import { SeatTaskList } from '@/components/sales/SeatTaskList'
import { requireModule } from '@/lib/auth/seat-guard'
import { canUse } from '@/lib/auth/access'
import { getSeatProject } from '@/lib/sales/team-data'
import { createClient } from '@/lib/supabase/server'
import { driveConfigured } from '@/lib/google/drive'
import DriveFilesPanel from '@/components/os/DriveFilesPanel'

export const metadata = { title: 'Project' }
export const dynamic = 'force-dynamic'

function fmt(d: string | null) {
  return d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null
}

export default async function SeatProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const access = await requireModule('projects')
  const supabase = await createClient()
  const project = await getSeatProject(supabase, id)
  if (!project) notFound()
  const canEdit = canUse(access.modules, 'tasks', 'edit')
  const open = project.tasks.filter((t) => t.status !== 'done')
  const done = project.tasks.filter((t) => t.status === 'done')

  return (
    <div className="space-y-5">
      <Link href="/sales/projects" className="text-sm font-medium text-[color:var(--accent-strong)]">← Projects</Link>
      <PageHeader title={project.name} description={project.description ?? undefined} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section className="os-card px-5 py-2">
          <p className="os-label pt-3">Open tasks · {open.length}</p>
          <SeatTaskList tasks={open} canEdit={canEdit} showProject={false} empty="No open tasks." />
          {done.length ? (
            <details className="border-t border-[color:var(--border)] py-3">
              <summary className="cursor-pointer text-sm text-[color:var(--text-2)]">{done.length} done</summary>
              <SeatTaskList tasks={done} canEdit={canEdit} showProject={false} empty="" />
            </details>
          ) : null}
        </section>
        <div className="space-y-5">
          {driveConfigured() ? <DriveFilesPanel target="project" id={project.id} title="Files" description="This project's folder in the Trailhead Shared Drive." /> : null}
          <section className="os-card px-5 py-4">
            <h2 className="text-base font-semibold text-[color:var(--text)]">Milestones</h2>
            {project.milestones.length === 0 ? (
              <p className="mt-2 text-sm text-[color:var(--text-3)]">None set.</p>
            ) : (
              <ul className="mt-2 divide-y divide-[color:var(--border)]">
                {project.milestones.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <span className={m.completed ? 'text-[color:var(--text-3)] line-through' : 'text-[color:var(--text)]'}>{m.name}</span>
                    <span className="text-[color:var(--text-3)]">{m.completed ? 'Done' : fmt(m.due_date) ?? ''}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {project.phases.length ? (
            <section className="os-card px-5 py-4">
              <h2 className="text-base font-semibold text-[color:var(--text)]">Phases</h2>
              <ul className="mt-2 divide-y divide-[color:var(--border)]">
                {project.phases.map((ph) => (
                  <li key={ph.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <span className="text-[color:var(--text)]">{ph.name}</span>
                    <span className="text-[color:var(--text-3)]">{[fmt(ph.start_date), fmt(ph.end_date)].filter(Boolean).join(' to ')}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  )
}
