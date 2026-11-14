import { CardTableSkeleton, HeaderSkeleton, SkeletonPage } from '@/components/os/skeletons'

/** Engagement reports: back link, title and the generate controls, then one card with a 6-column table. */
export default function EngagementReportsLoading() {
  return (
    <SkeletonPage className="space-y-6">
      <HeaderSkeleton back actions={2} />
      <CardTableSkeleton columns={6} rows={5} />
    </SkeletonPage>
  )
}
