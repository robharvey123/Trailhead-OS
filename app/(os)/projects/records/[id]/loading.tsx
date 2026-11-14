import { HeaderSkeleton, SkeletonBar, SkeletonPage, TableSkeleton } from '@/components/os/skeletons'

/**
 * Project record: header with "Edit project", the owner and timeline strip,
 * the status panel, the time ledger and the task board.
 */
export default function ProjectRecordLoading() {
  return (
    <SkeletonPage className="space-y-4">
      <div>
        <HeaderSkeleton eyebrow description actions={1} />
        <div className="panel flex flex-wrap gap-7 p-5">
          {Array.from({ length: 2 }).map((_, index) => (
            <div key={index} className="space-y-2">
              <SkeletonBar className="h-3 w-16" />
              <SkeletonBar className="h-4 w-32" />
            </div>
          ))}
        </div>
      </div>
      <div className="panel flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="space-y-2">
          <SkeletonBar className="h-3 w-16" />
          <SkeletonBar className="h-6 w-28" />
        </div>
        <SkeletonBar className="h-9 w-40 rounded-control" />
      </div>
      <div className="panel overflow-hidden">
        <div className="px-5 pt-4">
          <SkeletonBar className="h-3 w-16" />
        </div>
        <TableSkeleton columns={5} rows={4} />
      </div>
      <div className="panel space-y-4 p-5">
        <SkeletonBar className="h-3 w-16" />
        <div className="flex gap-3 overflow-hidden">
          {Array.from({ length: 4 }).map((_, index) => (
            <SkeletonBar key={index} className="h-48 min-w-[240px] flex-1 rounded-card" />
          ))}
        </div>
      </div>
    </SkeletonPage>
  )
}
