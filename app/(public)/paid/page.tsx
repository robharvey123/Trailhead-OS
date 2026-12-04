export const metadata = {
  title: 'Payment received',
  robots: { index: false, follow: false },
}

export default function PaidPage() {
  return (
    <main className="flex min-h-screen items-center justify-center px-6">
      <div className="max-w-md text-center">
        <h1 className="text-2xl font-semibold text-slate-900">Thank you</h1>
        <p className="mt-3 text-slate-600">
          Your payment to Trailhead Holdings Ltd is being processed. A receipt is on its way to your inbox. Any questions, contact{' '}
          <a href="mailto:rob@trailheadholdings.uk" className="text-sky-600 underline">rob@trailheadholdings.uk</a>.
        </p>
      </div>
    </main>
  )
}
