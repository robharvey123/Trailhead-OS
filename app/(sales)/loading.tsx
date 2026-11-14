import { HeaderSkeleton, SkeletonPage, TableSkeleton } from '@/components/os/skeletons'

/**
 * Fallback for every sales page. It renders inside the sales layout, so the
 * header is already on screen. Each page is a header with one line under it
 * and a panel of rows, so that is what this draws.
 */
export default function SalesLoading() {
  return (
    <SkeletonPage className="space-y-4">
      <HeaderSkeleton description />
      <div className="panel overflow-hidden">
        <TableSkeleton columns={4} rows={6} />
      </div>
    </SkeletonPage>
  )
}
