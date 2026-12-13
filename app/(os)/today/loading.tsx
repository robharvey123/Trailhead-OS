export default function TodayLoading() {
  return (
    <div className="space-y-4">
      <div className="h-14 w-72 animate-pulse rounded-card bg-[var(--surface-2)]" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="os-card space-y-3 rounded-card p-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-14 animate-pulse rounded-card bg-[var(--surface-2)]" />
          ))}
        </div>
        <div className="h-48 animate-pulse rounded-card bg-[var(--surface-2)]" />
      </div>
    </div>
  )
}
