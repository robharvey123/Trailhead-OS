/** Created, sent, viewed, settled: the record's lifecycle as four dots. Shared by invoices and quotes. */
export default function ProgressStrip({ steps }: { steps: Array<{ label: string; at: string | null; done: boolean; tone?: 'red' }> }) {
  return (
    <ol className="os-card grid grid-cols-4 gap-2 px-4 py-4 sm:px-6">
      {steps.map((step, i) => (
        <li key={step.label} className="relative flex flex-col items-start">
          {i > 0 ? (
            <span
              aria-hidden
              className={`absolute right-[calc(100%-6px)] top-[5px] h-0.5 w-[calc(100%-4px)] ${step.done ? 'bg-[var(--accent)]' : 'bg-[var(--border)]'}`}
            />
          ) : null}
          <span
            className={`relative z-10 h-3 w-3 rounded-full border-2 ${
              step.done
                ? step.tone === 'red'
                  ? 'border-[color:var(--red)] bg-[var(--red)]'
                  : 'border-[color:var(--accent)] bg-[var(--accent)]'
                : 'border-[color:var(--border-light)] bg-[var(--bg)]'
            }`}
          />
          <span className={`mt-2 text-xs font-semibold ${step.done ? 'text-[color:var(--text)]' : 'text-[color:var(--text-3)]'}`}>{step.label}</span>
          <span className={`text-xs ${step.tone === 'red' ? 'text-[color:var(--red-strong)]' : 'text-[color:var(--text-3)]'}`}>{step.at ?? ' '}</span>
        </li>
      ))}
    </ol>
  )
}
