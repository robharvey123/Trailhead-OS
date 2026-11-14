import { HeaderSkeleton, SkeletonBar, SkeletonPage, TabsSkeleton } from '@/components/os/skeletons'

/** Projects: header with "New project", the search card, 5 status tabs, then project cards two across. */
export default function ProjectsLoading() {
  return (
    <SkeletonPage className="space-y-6">
      <HeaderSkeleton eyebrow actions={1} />
      <div className="os-card grid gap-3 p-4 md:grid-cols-[minmax(0,1fr)_auto]">
        <SkeletonBar className="h-11 w-full rounded-control" />
        <SkeletonBar className="h-11 w-24" />
      </div>
      <TabsSkeleton count={5} />
      <div className="grid gap-4 xl:grid-cols-2">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="os-card space-y-3 p-5">
            <div className="flex items-start justify-between gap-4">
              <SkeletonBar className="h-5 w-48 max-w-full rounded-control" />
              <SkeletonBar className="h-5 w-20" />
            </div>
            <SkeletonBar className="h-4 w-full" />
            <div className="grid gap-3 pt-2 sm:grid-cols-4">
              {Array.from({ length: 4 }).map((__, cellIndex) => (
                <SkeletonBar key={cellIndex} className="h-4 w-full" />
              ))}
            </div>
          </div>
        ))}
      </div>
    </SkeletonPage>
  )
}
