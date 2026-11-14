import { HeaderSkeleton, SkeletonBar, SkeletonPage } from '@/components/os/skeletons'

/** Analytics: header, then a 2fr/1fr pair of cards (the workspace list and the create form). */
export default function AnalyticsLoading() {
  return (
    <SkeletonPage className="space-y-8">
      <HeaderSkeleton eyebrow />
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="os-card space-y-3 p-6">
          <SkeletonBar className="h-5 w-40 rounded-control" />
          <SkeletonBar className="h-4 w-72 max-w-full" />
          <div className="space-y-3 pt-3">
            {Array.from({ length: 3 }).map((_, index) => (
              <SkeletonBar key={index} className="h-11 w-full rounded-control" />
            ))}
          </div>
        </div>
        <div className="os-card space-y-3 p-6">
          <SkeletonBar className="h-5 w-40 rounded-control" />
          <SkeletonBar className="h-4 w-56 max-w-full" />
          <div className="space-y-3 pt-3">
            <SkeletonBar className="h-10 w-full rounded-control" />
            <SkeletonBar className="h-10 w-32" />
          </div>
        </div>
      </div>
    </SkeletonPage>
  )
}
