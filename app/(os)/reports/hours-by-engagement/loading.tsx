import { HeaderSkeleton, SkeletonPage, TableSkeleton } from '@/components/os/skeletons'

/** Hours by engagement: title with the date range and "Apply" on the right, then a panel with a 4-column table. */
export default function HoursByEngagementLoading() {
  return (
    <SkeletonPage>
      <HeaderSkeleton actions={3} />
      <div className="panel overflow-hidden">
        <TableSkeleton columns={4} rows={8} />
      </div>
    </SkeletonPage>
  )
}
