import { HeaderSkeleton, SkeletonBar, SkeletonPage } from '@/components/os/skeletons'

/** Import roadmap: a narrow column with the back link, title and one panel holding the upload. */
export default function ImportRoadmapLoading() {
  return (
    <SkeletonPage className="os-narrow">
      <HeaderSkeleton back />
      <div className="panel space-y-4 p-6">
        <SkeletonBar className="h-4 w-72 max-w-full" />
        <SkeletonBar className="h-28 w-full rounded-card" />
        <SkeletonBar className="h-9 w-32" />
      </div>
    </SkeletonPage>
  )
}
