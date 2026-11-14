import { HeaderSkeleton, SkeletonBar, SkeletonBarOnCard, SkeletonPage } from '@/components/os/skeletons'

/**
 * Engagement tasks: back link and title, then a panel holding the board's
 * toolbar and its columns. Without this file the board would wait behind the
 * engagement overview skeleton.
 */
export default function EngagementTasksLoading() {
  return (
    <SkeletonPage>
      <HeaderSkeleton back />
      <div className="panel overflow-hidden">
        <div className="space-y-4 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SkeletonBar className="h-8 w-56 rounded-control" />
            <SkeletonBar className="h-8 w-28" />
          </div>
          <div className="flex items-start gap-3 overflow-hidden">
            {Array.from({ length: 4 }).map((_, columnIndex) => (
              <div
                key={columnIndex}
                className="min-w-[240px] flex-1 space-y-2.5 rounded-card border border-[var(--border)] bg-[var(--surface)] p-2.5"
              >
                <SkeletonBarOnCard className="h-3 w-24" />
                {Array.from({ length: 3 - (columnIndex % 2) }).map((__, cardIndex) => (
                  <SkeletonBarOnCard key={cardIndex} className="h-16 w-full" />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </SkeletonPage>
  )
}
