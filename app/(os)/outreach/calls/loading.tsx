import { CardListSkeleton, HeaderSkeleton, SkeletonPage } from '@/components/os/skeletons'

/** Call queue: back link, title and description, then one card per prospect with the outcome controls on the right. */
export default function CallQueueLoading() {
  return (
    <SkeletonPage className="space-y-6">
      <HeaderSkeleton back description />
      <CardListSkeleton rows={5} lines={3} trailing={3} />
    </SkeletonPage>
  )
}
