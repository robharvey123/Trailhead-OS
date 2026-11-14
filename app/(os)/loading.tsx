import { PageHeaderSkeleton, SkeletonBar, SkeletonPage } from '@/components/os/skeletons'

/**
 * Fallback for every OS route that has no `loading.tsx` of its own.
 *
 * It renders inside the OS layout, so the real sidebar and top bar are already
 * on screen. This draws the content area only: a page header and a grid of
 * cards, neutral enough to stand in for a list, a form or a detail page.
 */
export default function OsLoading() {
  return (
    <SkeletonPage className="space-y-6">
      <PageHeaderSkeleton />
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 3 }).map((_, index) => (
          <div key={index} className="os-card space-y-4 p-5">
            <SkeletonBar className="h-5 w-32 rounded-control" />
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((__, lineIndex) => (
                <SkeletonBar key={lineIndex} className="h-12 w-full rounded-card" />
              ))}
            </div>
          </div>
        ))}
      </div>
    </SkeletonPage>
  )
}
