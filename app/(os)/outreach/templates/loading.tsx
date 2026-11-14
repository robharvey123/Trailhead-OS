import { CardListSkeleton, HeaderSkeleton, SkeletonPage } from '@/components/os/skeletons'

/** Templates: back link, title and the merge-tag line, then one card per template (name, subject, preview). */
export default function TemplatesLoading() {
  return (
    <SkeletonPage className="space-y-6">
      <HeaderSkeleton back description />
      <CardListSkeleton rows={4} lines={3} />
    </SkeletonPage>
  )
}
