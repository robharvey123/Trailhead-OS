import { HeaderSkeleton, SkeletonBar, SkeletonPage } from '@/components/os/skeletons'

/**
 * Calendar integrations: a narrow column with the header and one card per
 * provider. Without this file the page would wait behind the month grid that
 * `calendar/loading.tsx` draws.
 */
export default function CalendarIntegrationsLoading() {
  return (
    <SkeletonPage className="os-narrow space-y-8">
      <HeaderSkeleton eyebrow description />
      {Array.from({ length: 4 }).map((_, index) => (
        <section key={index} className="os-card space-y-3 p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <SkeletonBar className="h-5 w-44 rounded-control" />
            <SkeletonBar className="h-9 w-32" />
          </div>
          <SkeletonBar className="h-4 w-3/4" />
          <SkeletonBar className="h-14 w-full rounded-card" />
        </section>
      ))}
    </SkeletonPage>
  )
}
