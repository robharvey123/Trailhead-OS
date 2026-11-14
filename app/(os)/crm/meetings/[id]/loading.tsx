import { CardSectionSkeleton, HeaderSkeleton, SkeletonBar, SkeletonPage } from '@/components/os/skeletons'

/**
 * One meeting: a narrow column with the back link, title and date, then the
 * attendees, the linked accounts and contacts, and the summary. Without this
 * file the note would wait behind the meetings list skeleton.
 */
export default function MeetingDetailLoading() {
  return (
    <SkeletonPage className="os-narrow space-y-6">
      <HeaderSkeleton back description />
      <div className="os-card space-y-3 p-6">
        <SkeletonBar className="h-3 w-24" />
        <div className="flex flex-wrap gap-2">
          {Array.from({ length: 4 }).map((_, index) => (
            <SkeletonBar key={index} className="h-6 w-28" />
          ))}
        </div>
      </div>
      <CardSectionSkeleton lines={2} />
      <CardSectionSkeleton lines={8} />
    </SkeletonPage>
  )
}
