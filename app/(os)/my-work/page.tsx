import { redirect } from 'next/navigation'

export const metadata = { title: 'Tasks' }

// The engagement_tasks views are canonical at /tasks (brief 16). Task detail
// still lives at /my-work/[id]. The query string is carried across, so an old
// link or a Back link to /my-work?tab=reported lands on the same filtered view.
export default async function MyWorkPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === 'string') params.set(key, value)
    else if (Array.isArray(value) && value.length > 0) params.set(key, value[0])
  }
  redirect(params.size ? `/tasks?${params}` : '/tasks')
}
