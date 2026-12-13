import Link from 'next/link'
import { redirect } from 'next/navigation'
import SectionHeading from '@/components/os/settings/SectionHeading'
import SettingsCard, { SettingsPill } from '@/components/os/settings/SettingsCard'
import SettingsForm from '@/components/os/settings/SettingsForm'
import BrandsEditor from '@/components/os/settings/BrandsEditor'
import { CancelBookingButton, CopyLink, DeleteTypeButton, ShareLink } from '@/components/os/settings/BookingButtons'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { questionsToText } from '@/lib/booking/forms'
import {
  DEFAULT_BRANDS,
  LOCATION_LABEL,
  brandBookingUrl,
  brandName,
  type BrandRow,
  normaliseQuestions,
  type Booking,
  type BookingPage,
  type BookingType,
} from '@/lib/booking/service'
import { formatCallWhen } from '@/lib/calls/invite'
import { appOrigin } from '@/lib/site'
import { createClient } from '@/lib/supabase/server'
import { saveBookingPage, saveBookingType } from './actions'

export const metadata = { title: 'Booking page' }
export const dynamic = 'force-dynamic'

function Field({ label, hint, children, wide }: { label: string; hint?: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <label className={`grid min-w-0 gap-1 ${wide ? 'sm:col-span-2' : ''}`}>
      <span className="os-label">{label}</span>
      {children}
      {hint ? <span className="text-xs text-[var(--text-3)]">{hint}</span> : null}
    </label>
  )
}

function Toggle({ name, checked, label, hint }: { name: string; checked: boolean; label: string; hint: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input type="checkbox" name={name} defaultChecked={checked} className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent-strong)]" />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-[var(--text)]">{label}</span>
        <span className="block text-xs text-[var(--text-3)]">{hint}</span>
      </span>
    </label>
  )
}

const input = 'os-input w-full min-w-0'

/** The fields of one meeting type, blank for a new one. */
function TypeFields({ t, brands }: { t: BookingType | null; brands: BrandRow[] }) {
  return (
    <div className="grid gap-5">
      {t ? <input type="hidden" name="id" value={t.id} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name"><input name="name" required maxLength={120} defaultValue={t?.name ?? ''} placeholder="Engineer OS demo" className={input} /></Field>
        <Field label="Link name" hint={t ? undefined : 'Left blank, made from the name'}>
          <input name="slug" maxLength={40} pattern="[a-z0-9][a-z0-9\-]{1,39}" defaultValue={t?.slug ?? ''} placeholder="demo" className={input} />
        </Field>
        <Field label="What it is" wide hint="Shown on the page under the name">
          <textarea name="description" rows={2} maxLength={1000} defaultValue={t?.description ?? ''} className="os-textarea w-full" />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Field label="Length" hint="Minutes"><input type="number" name="minutes" min={10} max={240} step={5} defaultValue={t?.minutes ?? 30} className={input} required /></Field>
        <Field label="Where">
          <select name="location" defaultValue={t?.location ?? 'google_meet'} className="os-select w-full">
            {Object.entries(LOCATION_LABEL).map(([v, l]) => <option key={v} value={v}>{v === 'trailhead_call' ? 'Trailhead video call' : l}</option>)}
          </select>
        </Field>
        <Field label="Brand">
          <select name="brand" defaultValue={t?.brand ?? brands[0]?.key} className="os-select w-full">
            {brands.map((b) => <option key={b.key} value={b.key}>{b.name}</option>)}
          </select>
        </Field>
        <Field label="Address" hint="In person only"><input name="location_detail" maxLength={300} defaultValue={t?.location_detail ?? ''} className={input} /></Field>
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Field label="Gap around meetings" hint="Minutes"><input type="number" name="buffer_minutes" min={0} max={120} step={5} defaultValue={t?.buffer_minutes ?? 10} className={input} /></Field>
        <Field label="Notice" hint="Hours before it starts"><input type="number" name="notice_hours" min={0} max={336} defaultValue={t ? Math.round(t.notice_minutes / 60) : 4} className={input} /></Field>
        <Field label="Book ahead" hint="Days"><input type="number" name="horizon_days" min={1} max={120} defaultValue={t?.horizon_days ?? 21} className={input} /></Field>
      </div>
      <Field label="Questions" hint="One per line. End with * to make it required.">
        <textarea name="questions" rows={3} defaultValue={t ? questionsToText(t.questions) : 'What would you like to cover? *'} className="os-textarea w-full" />
      </Field>
      <div className="grid gap-3">
        <Toggle name="use_sales_block" checked={t?.use_sales_block ?? true} label="Can go in the sales block" hint="Turn on for sales calls and demos. Off keeps the sales block for your own calls and follow-ups." />
        <Toggle name="active" checked={t?.active ?? true} label="Open for booking" hint="Off hides it from the page. Existing bookings stay." />
      </div>
    </div>
  )
}

export default async function BookingSettingsPage() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile) redirect('/login')
  if (!roleIsAdmin(profile.role)) redirect('/settings')

  const [pageRes, typesRes, bookingsRes, brandsRes] = await Promise.all([
    supabase.from('booking_pages').select('*').eq('user_id', profile.id).maybeSingle(),
    supabase.from('booking_types').select('*').eq('user_id', profile.id).order('sort_order').order('created_at'),
    supabase
      .from('bookings')
      .select('*')
      .eq('user_id', profile.id)
      .eq('status', 'confirmed')
      .gt('end_at', new Date().toISOString())
      .order('start_at')
      .limit(50),
    supabase.from('booking_brands').select('id, key, link, name, site_url, sort_order').eq('user_id', profile.id).order('sort_order').order('created_at'),
  ])
  const brandsMissing = Boolean(brandsRes.error && /does not exist|schema cache/.test(brandsRes.error.message))
  const brands = (brandsRes.data?.length ? brandsRes.data : DEFAULT_BRANDS) as BrandRow[]
  const missingSql = [pageRes.error, typesRes.error, bookingsRes.error].some((e) => e && /does not exist|schema cache/.test(e.message))
  const page = pageRes.data as BookingPage | null
  const types = ((typesRes.data ?? []) as BookingType[]).map((t) => ({ ...t, questions: normaliseQuestions(t.questions) }))
  const bookings = (bookingsRes.data ?? []) as Booking[]
  const url = page ? `${appOrigin()}/book/${page.slug}` : null
  const liveBrands = brands.filter((b) => types.some((t) => t.active && t.brand === b.key))
  const usage = Object.fromEntries(brands.map((b) => [b.key, types.filter((t) => t.brand === b.key).length]))

  return (
    <div className="space-y-5">
      <SectionHeading slug="booking" />
      {missingSql ? (
        <div className="os-card border-[var(--amber)] p-4 text-sm text-[var(--amber-strong)]">
          Run <code>20261214100000_bookings.sql</code> in the Supabase SQL editor to turn the booking page on.
        </div>
      ) : null}

      <SettingsCard
        title="Your booking page"
        description="One public link people use to book time with you. Free times come from your calendar and the working day in Day planner."
        status={page ? <SettingsPill tone={page.active ? 'green' : 'grey'}>{page.active ? 'Live' : 'Off'}</SettingsPill> : <SettingsPill tone="grey">Not set up</SettingsPill>}
        actions={url && page?.active ? (
          <div className="flex gap-2">
            <CopyLink url={url} />
            <Link href={`/book/${page.slug}`} target="_blank" className="btn btn-ghost btn-sm no-underline">Open</Link>
          </div>
        ) : null}
      >
        <SettingsForm save={saveBookingPage}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Link name" hint={`${appOrigin().replace(/^https?:\/\//, '')}/book/…`}>
              <input name="slug" required maxLength={40} pattern="[a-z0-9][a-z0-9\-]{1,39}" defaultValue={page?.slug ?? 'rob'} className={input} />
            </Field>
            <Field label="Name on the page"><input name="display_name" maxLength={120} defaultValue={page?.display_name ?? profile.display_name ?? ''} className={input} /></Field>
            <Field label="Line under the name" wide><input name="headline" maxLength={300} defaultValue={page?.headline ?? ''} placeholder="Pick a time that suits you." className={input} /></Field>
            <div className="sm:col-span-2">
              <Toggle name="active" checked={page?.active ?? true} label="Page is live" hint="Off shows a not found page to anyone with the link." />
            </div>
          </div>
        </SettingsForm>
      </SettingsCard>

      <SettingsCard
        title="Brands"
        description="Each brand gets its own link (…/book/your-page?for=link-name) that shows only its calls, and its name on the booking page. Put the link on that brand’s website as a button, or embed the page."
      >
        {brandsMissing ? (
          <p className="m-0 text-sm text-[var(--amber-strong)]">Run <code>20261214110000_booking_brands.sql</code> in Supabase to add your own brands.</p>
        ) : (
          <BrandsEditor brands={brands} usage={usage} />
        )}
      </SettingsCard>

      {page ? (
        <SettingsCard
          title="Links to send"
          description={page.active ? 'Paste these into emails, WhatsApp, LinkedIn or a website button. Brand links show only that brand’s calls and keep working if you rename a call.' : 'Turn the page on above before sending these.'}
        >
          <div className="grid gap-4">
            <ShareLink label="All calls" hint="Everything you offer" url={url!} />
            {liveBrands.map((b) => (
              <ShareLink key={b.key} label={b.name} hint="Just this brand’s calls" url={brandBookingUrl(appOrigin(), page.slug, b.link)} />
            ))}
            {types.filter((t) => t.active).map((t) => (
              <ShareLink key={t.id} label={t.name} hint={`${t.minutes} min, straight to the times`} url={`${url}/${t.slug}`} />
            ))}
          </div>
        </SettingsCard>
      ) : null}

      <SettingsCard
        title="Coming up"
        description="Calls people have booked. Each one is in your calendar and on their CRM record."
        flush
      >
        {bookings.length === 0 ? (
          <p className="m-0 px-5 py-4 text-sm text-[var(--text-3)] sm:px-6">Nothing booked yet.</p>
        ) : (
          <ul className="m-0 list-none divide-y divide-[var(--border)] p-0">
            {bookings.map((b) => (
              <li key={b.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3 sm:px-6">
                <div className="grid min-w-0 gap-0.5">
                  <span className="text-sm font-semibold text-[var(--text)]">
                    {b.contact_id ? <Link href={`/crm/contacts/${b.contact_id}`} className="text-[var(--text)] hover:underline">{b.guest_name}</Link> : b.guest_name}
                    {b.guest_company ? <span className="font-normal text-[var(--text-2)]">, {b.guest_company}</span> : null}
                  </span>
                  <span className="text-xs text-[var(--text-2)]">{b.type_name} · {formatCallWhen(new Date(b.start_at), new Date(b.end_at))} · {LOCATION_LABEL[b.location]}</span>
                  {b.answers?.length ? (
                    <span className="text-xs text-[var(--text-3)]">{b.answers.map((a) => `${a.label} ${a.answer}`).join(' · ').slice(0, 240)}</span>
                  ) : null}
                </div>
                <CancelBookingButton id={b.id} />
              </li>
            ))}
          </ul>
        )}
      </SettingsCard>

      {types.map((t) => (
        <SettingsCard
          key={t.id}
          id={`type-${t.slug}`}
          title={t.name}
          description={`${t.minutes} min · ${LOCATION_LABEL[t.location]} · ${brandName(brands, t.brand)}${page ? ` · /book/${page.slug}/${t.slug}` : ''}`}
          status={<SettingsPill tone={t.active ? 'green' : 'grey'}>{t.active ? 'Open' : 'Hidden'}</SettingsPill>}
          actions={<DeleteTypeButton id={t.id} />}
        >
          <SettingsForm save={saveBookingType}>
            <TypeFields t={t} brands={brands} />
          </SettingsForm>
        </SettingsCard>
      ))}

      <SettingsCard
        title={types.length ? 'Add another kind of call' : 'Add your first kind of call'}
        description="For example a 20 minute intro, a 30 minute Engineer OS demo, or a 45 minute MVP Cricket club call."
      >
        <SettingsForm key={types.length} save={saveBookingType} saveLabel="Add">
          <input type="hidden" name="sort_order" value={types.length} />
          <TypeFields t={null} brands={brands} />
        </SettingsForm>
      </SettingsCard>

    </div>
  )
}
