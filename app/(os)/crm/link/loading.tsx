import { HeaderSkeleton, SkeletonBar, SkeletonBarOnCard, SkeletonPage } from '@/components/os/skeletons'

/** Linking backlog: back link, title and description, 4 tabs, then a card of suggestion rows. */
export default function CrmLinkLoading() {
  return (
    <SkeletonPage className="space-y-4">
      <HeaderSkeleton back description />
      <div className="flex flex-wrap gap-6 border-b border-[var(--border)] pb-3">
        {Array.from({ length: 4 }).map((_, index) => (
          <SkeletonBar key={index} className="h-4 w-36" />
        ))}
      </div>
      <div className="os-card space-y-3 p-4">
        <div className="flex items-center justify-between gap-4">
          <SkeletonBar className="h-4 w-24" />
          <SkeletonBar className="h-8 w-40 rounded-control" />
        </div>
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="card flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-2">
                <SkeletonBarOnCard className="h-4 w-40" />
                <SkeletonBarOnCard className="h-3 w-56 max-w-full" />
              </div>
              <div className="flex flex-wrap gap-2">
                <SkeletonBarOnCard className="h-8 w-32" />
                <SkeletonBarOnCard className="h-8 w-20" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </SkeletonPage>
  )
}
