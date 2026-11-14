import { HeaderSkeleton, SkeletonBarOnCard, SkeletonPage, TableSkeleton } from '@/components/os/skeletons'

/** Invites: title, then one panel holding the "Send an invite" form and the 5-column invite table. */
export default function InvitesLoading() {
  return (
    <SkeletonPage>
      <HeaderSkeleton />
      <div className="panel overflow-hidden">
        <div className="grid gap-5 p-4 sm:p-6">
          <div className="card space-y-3">
            <SkeletonBarOnCard className="h-3 w-28" />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[2fr_1fr]">
              <SkeletonBarOnCard className="h-10 w-full" />
              <SkeletonBarOnCard className="h-10 w-full" />
            </div>
            <SkeletonBarOnCard className="h-10 w-full" />
            <div className="flex justify-end">
              <SkeletonBarOnCard className="h-8 w-28" />
            </div>
          </div>
          <TableSkeleton columns={5} rows={5} />
        </div>
      </div>
    </SkeletonPage>
  )
}
