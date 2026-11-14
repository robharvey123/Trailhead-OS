import { HeaderSkeleton, SkeletonPage, TableSkeleton } from '@/components/os/skeletons'

/** Audiences: back link, title and description, then a panel with a 3-column table. */
export default function AudiencesLoading() {
  return (
    <SkeletonPage className="space-y-6">
      <HeaderSkeleton back description />
      <div className="panel overflow-hidden">
        <TableSkeleton columns={3} rows={6} />
      </div>
    </SkeletonPage>
  )
}
