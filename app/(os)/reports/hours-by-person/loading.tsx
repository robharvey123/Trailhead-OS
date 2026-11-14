import { HeaderSkeleton, SkeletonBarOnCard, SkeletonPage } from '@/components/os/skeletons'

/**
 * Hours by person: title with the date range and "Apply" on the right, then a
 * panel of one card per person, each a totals line over a 4-column table.
 */
export default function HoursByPersonLoading() {
  return (
    <SkeletonPage>
      <HeaderSkeleton actions={3} />
      <div className="panel overflow-hidden">
        <div className="grid gap-4 p-6">
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="card">
              <div className="flex items-center justify-between gap-4">
                <SkeletonBarOnCard className="h-4 w-36" />
                <SkeletonBarOnCard className="h-4 w-56 max-w-full" />
              </div>
              <div className="mt-4 space-y-3">
                {Array.from({ length: 4 }).map((__, rowIndex) => (
                  <div key={rowIndex} className="flex gap-4">
                    <SkeletonBarOnCard className="h-4 flex-[2]" />
                    {Array.from({ length: 3 }).map((___, cellIndex) => (
                      <SkeletonBarOnCard key={cellIndex} className="h-4 flex-1" />
                    ))}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </SkeletonPage>
  )
}
