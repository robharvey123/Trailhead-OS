// Same frame as the loaded page (DailyBriefClient): header, then one column
// that becomes two once the page is 600px wide, so nothing jumps on load.
function Block({ rows, tall = false }: { rows: number; tall?: boolean }) {
  return (
    <div className="rounded-card border border-[color:var(--border)] bg-[var(--bg)] p-4 sm:p-5">
      <div className="h-4 w-24 animate-pulse rounded-pill bg-[var(--surface-2)]" />
      <div className="mt-3 h-6 w-48 max-w-full animate-pulse rounded-card bg-[var(--surface-2)]" />
      <div className="mt-4 space-y-2 sm:space-y-3">
        {Array.from({ length: rows }).map((_, index) => (
          <div key={index} className={`${tall ? 'h-20' : 'h-12'} animate-pulse rounded-card bg-[var(--surface-2)]`} />
        ))}
      </div>
    </div>
  )
}

export default function DashboardLoading() {
  return (
    <div className="@container space-y-4 sm:space-y-6">
      <div>
        <div className="h-4 w-28 animate-pulse rounded-pill bg-[var(--surface-2)]" />
        <div className="mt-3 h-8 w-64 max-w-full animate-pulse rounded-card bg-[var(--surface-2)]" />
        <div className="mt-3 h-4 w-full max-w-[420px] animate-pulse rounded-pill bg-[var(--surface-2)]" />
      </div>

      <div className="grid grid-cols-1 items-start gap-4 sm:gap-6 @min-[600px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4 sm:space-y-6">
          <Block rows={1} />
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="h-[4.5rem] animate-pulse rounded-card border border-[color:var(--border)] bg-[var(--surface-2)]" />
            ))}
          </div>
          <Block rows={4} tall />
          <Block rows={5} />
        </div>
        <div className="min-w-0 space-y-4 sm:space-y-6">
          <div className="h-[4.5rem] animate-pulse rounded-card bg-[var(--surface-2)]" />
          <Block rows={4} tall />
          <Block rows={4} />
        </div>
      </div>
    </div>
  )
}
