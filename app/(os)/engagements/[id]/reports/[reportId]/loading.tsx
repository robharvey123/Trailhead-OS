import { CardSectionSkeleton, HeaderSkeleton, SkeletonBar, SkeletonPage } from '@/components/os/skeletons'

/**
 * One report: header with the period and the save buttons, then the PDF
 * preview beside the editable sections. Without this file the review screen
 * would wait behind the report list's skeleton.
 */
export default function ReportReviewLoading() {
  return (
    <SkeletonPage className="space-y-5">
      <HeaderSkeleton eyebrow description actions={2} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="os-card p-2">
          <SkeletonBar className="h-[760px] w-full rounded-card" />
        </div>
        <div className="space-y-4">
          <CardSectionSkeleton lines={5} />
          <CardSectionSkeleton lines={4} />
          <CardSectionSkeleton lines={4} />
        </div>
      </div>
    </SkeletonPage>
  )
}
