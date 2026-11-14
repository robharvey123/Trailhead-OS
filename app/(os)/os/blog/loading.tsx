import { CardTableSkeleton, HeaderSkeleton, SkeletonPage } from '@/components/os/skeletons'

/** Blog: header with "New post", then one card holding the 5-column post table. */
export default function BlogLoading() {
  return (
    <SkeletonPage className="space-y-6">
      <HeaderSkeleton eyebrow actions={1} />
      <CardTableSkeleton columns={5} rows={6} />
    </SkeletonPage>
  )
}
