import { HeaderSkeleton, SkeletonBar, SkeletonPage } from '@/components/os/skeletons'

/**
 * Push notifications: a narrow column with the title and one small panel (the
 * status line, the enable button, then the list of toggles). Without this file
 * the page would wait behind the much longer Settings skeleton.
 */
export default function NotificationSettingsLoading() {
  return (
    <SkeletonPage className="os-narrow">
      <HeaderSkeleton />
      <div className="panel grid max-w-[520px] gap-4 p-5">
        <div className="flex items-center gap-2.5">
          <SkeletonBar className="h-6 w-20" />
          <SkeletonBar className="h-4 w-40" />
        </div>
        <SkeletonBar className="h-4 w-full" />
        <SkeletonBar className="h-8 w-40" />
        <div className="grid gap-2.5 border-t border-[var(--border)] pt-3.5">
          <SkeletonBar className="h-3 w-28" />
          {Array.from({ length: 5 }).map((_, index) => (
            <div key={index} className="flex items-center justify-between gap-3">
              <SkeletonBar className="h-4 w-48 max-w-full" />
              <SkeletonBar className="h-5 w-9" />
            </div>
          ))}
        </div>
      </div>
    </SkeletonPage>
  )
}
