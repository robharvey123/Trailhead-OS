import { HeaderSkeleton, SkeletonBar, SkeletonPage } from '@/components/os/skeletons'

/**
 * The blog post editor (new and edit): header with the preview toggle, then
 * the details card beside the body card. Without this file the editor would
 * wait behind the post list's skeleton, because a `loading.tsx` covers every
 * route beneath it.
 */
export default function BlogEditorLoading() {
  return (
    <SkeletonPage className="space-y-6">
      <HeaderSkeleton eyebrow actions={1} />
      <div className="grid gap-6 xl:grid-cols-[0.95fr_1.05fr]">
        <div className="os-card space-y-6 p-6">
          {Array.from({ length: 5 }).map((_, index) => (
            <div key={index} className="space-y-2">
              <SkeletonBar className="h-3 w-24" />
              <SkeletonBar className="h-10 w-full rounded-control" />
            </div>
          ))}
        </div>
        <div className="os-card space-y-4 p-6">
          <SkeletonBar className="h-3 w-24" />
          <SkeletonBar className="h-96 w-full rounded-card" />
        </div>
      </div>
      <div className="flex justify-end gap-3">
        <SkeletonBar className="h-10 w-28" />
        <SkeletonBar className="h-10 w-32" />
      </div>
    </SkeletonPage>
  )
}
