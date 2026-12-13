import { BRAND_LABEL, type BookingBrand } from '@/lib/booking/types'

/** Name and brand at the top of every public booking page. */
export default function BookHeader({ name, brand, headline }: { name: string; brand: BookingBrand; headline?: string | null }) {
  return (
    <header className="grid gap-1">
      <span className="text-xs font-semibold uppercase tracking-[0.09em] text-[var(--text-3)]">{BRAND_LABEL[brand]}</span>
      <h1 className="m-0 font-[family-name:var(--serif)] text-2xl font-normal text-[var(--text)] sm:text-3xl">{name}</h1>
      {headline ? <p className="m-0 text-sm text-[var(--text-2)]">{headline}</p> : null}
    </header>
  )
}
