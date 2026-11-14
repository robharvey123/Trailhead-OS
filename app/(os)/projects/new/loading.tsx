import { FormFieldsSkeleton, HeaderSkeleton, SkeletonBar, SkeletonPage } from '@/components/os/skeletons'

/**
 * The project form (new and edit): a narrow column with one card of fields.
 * Without this file the form would wait behind the project list's skeleton,
 * because a `loading.tsx` covers every route beneath it.
 */
export default function ProjectFormLoading() {
  return (
    <SkeletonPage className="os-narrow">
      <HeaderSkeleton eyebrow />
      <div className="os-card space-y-6 p-6">
        <FormFieldsSkeleton fields={9} />
        <div className="flex justify-end gap-3">
          <SkeletonBar className="h-10 w-24" />
          <SkeletonBar className="h-10 w-32" />
        </div>
      </div>
    </SkeletonPage>
  )
}
