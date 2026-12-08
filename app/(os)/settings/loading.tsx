import { SkeletonBar } from '@/components/os/skeletons'

/** A settings section: its title, then stacked cards. The nav stays put in the layout. */
export default function SettingsLoading() {
  return (
    <div className="space-y-5" aria-hidden>
      <div className="space-y-2">
        <SkeletonBar className="h-6 w-48 rounded-control" />
        <SkeletonBar className="h-4 w-80" />
      </div>
      {Array.from({ length: 3 }).map((_, index) => (
        <section key={index} className="os-card space-y-4 p-6">
          <SkeletonBar className="h-5 w-40 rounded-control" />
          <SkeletonBar className="h-3 w-3/4" />
          <div className="grid grid-cols-1 gap-4 pt-2 md:grid-cols-2">
            <SkeletonBar className="h-10 w-full rounded-control" />
            <SkeletonBar className="h-10 w-full rounded-control" />
          </div>
        </section>
      ))}
    </div>
  )
}
