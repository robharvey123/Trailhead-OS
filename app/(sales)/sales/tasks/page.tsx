import PageHeader from '@/components/ui/PageHeader'
import { AddSeatTask, SeatTaskList } from '@/components/sales/SeatTaskList'
import { requireModule } from '@/lib/auth/seat-guard'
import { canUse } from '@/lib/auth/access'
import { getCurrentProfile } from '@/lib/auth/roles'
import { listMyTasks, listSeatProjects } from '@/lib/sales/team-data'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'My tasks' }
export const dynamic = 'force-dynamic'

export default async function SeatTasksPage() {
  const access = await requireModule('tasks')
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  const canEdit = canUse(access.modules, 'tasks', 'edit')
  const [{ open, done }, projects] = await Promise.all([
    listMyTasks(supabase, profile?.person_id ?? null),
    canUse(access.modules, 'projects') ? listSeatProjects(supabase).catch(() => []) : Promise.resolve([]),
  ])

  return (
    <div className="space-y-5">
      <PageHeader title="My tasks" description={`${open.length} open. Tasks Rob gives you show up here too.`} />
      {canEdit ? (
        <section className="os-card px-5 py-4">
          <AddSeatTask projects={projects.map((p) => ({ id: p.id, name: p.name }))} />
        </section>
      ) : null}
      <section className="os-card px-5 py-2">
        <SeatTaskList tasks={open} canEdit={canEdit} empty="Nothing on your list. Add a task above, or Rob can give you one." />
      </section>
      {done.length ? (
        <section className="os-card px-5 py-2">
          <p className="os-label pt-3">Done in the last 2 weeks</p>
          <SeatTaskList tasks={done} canEdit={canEdit} empty="" />
        </section>
      ) : null}
    </div>
  )
}
