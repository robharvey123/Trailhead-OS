export default function OsLoading() {
  return (
    <div className="min-h-screen text-[color:var(--text)]">
      <div className="hidden md:fixed md:inset-y-0 md:left-0 md:block md:w-72 md:border-r md:border-[color:var(--border)] md:bg-[var(--surface)]" />
      <main className="md:pl-72">
        <div className="w-full px-4 pb-8 pt-20 md:px-6 md:pt-8 lg:px-8">
          <div className="h-10 w-48 animate-pulse rounded-card bg-[var(--surface-3)]" />
          <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="rounded-card border border-[color:var(--border)] bg-[var(--bg)] p-5">
                <div className="h-6 w-32 animate-pulse rounded-card bg-[var(--surface-3)]" />
                <div className="mt-4 space-y-3">
                  {Array.from({ length: 4 }).map((__, lineIndex) => (
                    <div key={lineIndex} className="h-16 animate-pulse rounded-card bg-[var(--surface-2)]" />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  )
}
