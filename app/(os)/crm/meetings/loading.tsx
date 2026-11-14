import { CardListSkeleton, HeaderSkeleton, SkeletonPage } from '@/components/os/skeletons'

/** Meetings: title, description and "Sync now", then one row per meeting with its account and attendee chips. */
export default function MeetingsLoading() {
  return (
    <SkeletonPage className="space-y-6">
      <HeaderSkeleton description actions={1} />
      <CardListSkeleton rows={8} lines={2} trailing={2} className="space-y-2" />
    </SkeletonPage>
  )
}
