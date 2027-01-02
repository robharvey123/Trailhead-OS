import Link from 'next/link'
import { headers } from 'next/headers'
import type { Metadata } from 'next'
import PlanIcon from '@/components/marketing/PlanIcon'
import Reveal from '@/components/marketing/Reveal'
import {
  BreadcrumbJsonLd,
  FaqPageJsonLd,
  ProfessionalServiceJsonLd,
} from '@/components/JsonLd'
import {
  AI_AUTOMATION_PATH,
  AI_BOOK_CALL_URL,
  AI_OFFER,
  AI_OFFER_TIERS,
  AI_REVIEW_CONTACT_PATH,
  CUSTOM_PLATFORM_FROM,
  EXTRA_PROCESS_PRICE,
  offerPrice,
  pounds,
  workedExample,
} from '@/lib/marketing/ai-automation-offer'
import { buildMarketingHref, isLocalDevelopmentHost } from '@/lib/site'
import { absoluteUrl, buildMetadata } from '@/lib/seo'

const { review, firstAutomation, businessApp } = AI_OFFER

export const metadata: Metadata = buildMetadata({
  title: 'AI Automation for Small Business UK, Fixed Price',
  description: `We come into your business, find the jobs eating your week and automate them with AI. Fixed prices from ${pounds(firstAutomation.price)}, first one live in two weeks.`,
  path: AI_AUTOMATION_PATH,
  // This page owns the automation keyword pool. /studio keeps bespoke software.
  keywords: [
    'ai automation for small business',
    'ai automation services UK',
    'business process automation for small business',
    'ai consultant for small business',
    'ai automation cost UK',
  ],
})

const problems = [
  'Enquiries sit in an inbox until someone has time to quote',
  'Job sheets come back on paper and get typed up again',
  'Invoices go out late, and nobody likes chasing them',
  'One person knows how it all works, and they’re on holiday',
]

const jobs = [
  {
    title: 'Enquiries to quotes',
    body: 'New enquiries are read, logged and turned into a draft quote from your price list. You check it and send.',
  },
  {
    title: 'Invoice chasing',
    body: 'Polite reminders go out on time and stop when the customer pays. You only step in on the awkward ones.',
  },
  {
    title: 'Job sheets to reports',
    body: 'Notes and photos from site become a finished report in your format, ready to check.',
  },
  {
    title: 'Inbox sorting',
    body: 'Emails are sorted by what they need, with replies drafted for the routine ones.',
  },
  {
    title: 'Calls to actions',
    body: 'Calls and meetings become notes, tasks and follow-ups against the right customer.',
  },
  {
    title: 'Bills and receipts',
    body: 'Supplier, date and amount are read from a photo or PDF and prepared for your accounts.',
  },
  {
    title: 'Renewals and reminders',
    body: 'Services, certificates and contracts are flagged before they run out, with the customer message drafted.',
  },
  {
    title: 'Weekly numbers',
    body: 'Sales, jobs and cash pulled into one short report every Monday.',
  },
]

const steps = [
  {
    step: '01',
    title: 'Free call',
    body: 'Twenty minutes. Tell us what’s eating your week. If we can’t help, we’ll say so.',
  },
  {
    step: '02',
    title: 'AI process review',
    body: `${pounds(review.price)}. Half a day with you and your team, watching how the work really gets done. Within five working days you get a ranked list of what to automate, with the hours and pounds each one could save.`,
  },
  {
    step: '03',
    title: 'Build',
    body: 'Two weeks for the first one. We automate the top job, test it on your real work and show your team how to use it. Nothing reaches your customers without your approval.',
  },
  {
    step: '04',
    title: 'Look after it',
    body: 'We host it, watch it, fix it and improve it every month.',
  },
]

const faqs = [
  {
    q: 'How much does AI automation cost for a small business?',
    a: `Our first automation is ${offerPrice(firstAutomation)}. A business app with up to three automated processes is ${offerPrice(businessApp)}. A half-day review to find out what’s worth doing is ${pounds(review.price)}, credited if you go ahead.`,
  },
  {
    q: 'How long does it take?',
    a: 'The first automation is live within two weeks of us getting access to the systems it needs. Business apps and full rollouts go live in stages, and your written scope has the dates.',
  },
  {
    q: 'What can AI automate in a small business?',
    a: 'Repetitive work that follows a pattern: drafting quotes, chasing invoices, turning job notes into reports, sorting email, logging enquiries and pulling weekly numbers together.',
  },
  {
    q: 'Will it work with the software we already use?',
    a: 'Usually. We connect to common tools such as Gmail, Google Calendar, Xero, QuickBooks and Stripe. We check yours during the review, before you commit to a build.',
  },
  {
    q: 'What happens if the AI gets something wrong?',
    a: 'Anything that goes to a customer or touches money waits for a person to approve it. You can relax that later for the jobs you trust.',
  },
  {
    q: 'Is our data safe?',
    a: 'You’ll get a written list of what data is used, where it goes and who can see it before we build. We only connect what the job needs.',
  },
  {
    q: 'Do we need to be technical?',
    a: 'No. If your team can use email and a phone, they can use this. Training is included.',
  },
  {
    q: 'Do we own it?',
    a: 'Yes. You own the code, and we hand it over with the documentation if you leave after your 12 months.',
  },
  {
    q: 'Do you come to us?',
    a: 'Yes, if you’re within about an hour of Brentwood, Essex. Further away, we do the same review by video for the same price.',
  },
  {
    q: 'Can’t I build this myself with an AI app builder?',
    a: 'You can build a rough version. The hard parts are choosing the right job, connecting it to your systems, moving your data and fixing it when it breaks. That’s what you’re paying us for.',
  },
]

export default async function AiAutomationPage() {
  const host = (await headers()).get('host') || ''
  const isLocalhost = isLocalDevelopmentHost(host)
  const contactHref = buildMarketingHref(AI_REVIEW_CONTACT_PATH, isLocalhost)
  const sums = workedExample()

  return (
    <div>
      <BreadcrumbJsonLd
        items={[
          { name: 'Trailhead Studio', path: '/studio' },
          { name: 'AI automation', path: AI_AUTOMATION_PATH },
        ]}
      />
      <FaqPageJsonLd items={faqs} />
      <ProfessionalServiceJsonLd
        name="Trailhead Studio: AI automation"
        description="AI automation for UK small businesses: a process review, then quotes, invoice chasing, job reports and other admin automated for a fixed price."
        url={absoluteUrl(AI_AUTOMATION_PATH)}
        serviceTypes={[
          'AI automation',
          'AI process review',
          'Business process automation',
          'Business app development',
        ]}
      />

      {/* ---- Hero ---- */}
      <section className="th-hero pt-10 pb-12 md:pt-16 md:pb-16">
        <div className="bay">
          <div className="min-w-0">
            <h1 className="plan-display rack max-w-[20ch]">
              <span className="plan-data mb-4 block text-[var(--ink-3)]">
                AI automation for small business
              </span>
              We come into your business and automate the admin eating your week.
            </h1>
            <p className="plan-lede mt-7">
              Quotes, invoice chasing, job reports, inbox sorting. We find the
              jobs costing you the most time, automate them with AI and keep
              them running. Fixed price, first one live in two weeks.
            </p>
            <div className="mt-9 flex flex-col gap-3 sm:flex-row">
              <a href={AI_BOOK_CALL_URL} className="flash justify-center">
                Book a free 20-minute call
                <PlanIcon name="right" />
              </a>
              <Link href="#prices" className="flash-ghost justify-center">
                See prices
              </Link>
            </div>
            <p className="plan-data mt-9 text-[var(--ink-3)]">
              FIXED PRICES · YOU OWN THE CODE · BUILT AND SUPPORTED BY ROB HARVEY
            </p>
          </div>
        </div>
      </section>

      {/* ---- The problem ---- */}
      <Reveal className="rail">
        <div className="bay py-12 md:py-16">
          <div className="min-w-0">
            <h2 className="plan-h2 rack-target">
              You don&rsquo;t need more software. You need fewer jobs.
            </h2>
            <p className="plan-body mt-4">
              Most small firms run on good people doing the same admin over and
              over.
            </p>
            <ul className="mt-8 border-t border-[var(--ink)]">
              {problems.map((problem) => (
                <li
                  key={problem}
                  className="plan-body border-b border-[var(--hair)] py-4"
                >
                  {problem}
                </li>
              ))}
            </ul>
            <p className="plan-body mt-6">
              Each job looks small. Together they can take a day or more out of
              every week.
            </p>
          </div>
        </div>
      </Reveal>

      {/* ---- What we automate ---- */}
      <Reveal id="jobs" className="rail scroll-mt-24 bg-[var(--plan-recess)]">
        <div className="bay py-12 md:py-16">
          <div className="min-w-0">
            <h2 className="plan-h2 rack-target">Jobs we can take off your desk</h2>
            <div className="facings mt-8 sm:grid-cols-2 lg:grid-cols-4">
              {jobs.map((job) => (
                <article key={job.title} className="facing">
                  <h3 className="plan-h3">{job.title}</h3>
                  <p className="plan-body mt-3 plan-body-sm">{job.body}</p>
                </article>
              ))}
            </div>
            <p className="plan-body mt-8">
              Got something else in mind? If it&rsquo;s repetitive and follows a
              pattern,{' '}
              <Link href={contactHref} className="text-[var(--blue-ink)] underline">
                ask us
              </Link>
              .
            </p>
          </div>
        </div>
      </Reveal>

      {/* ---- How it works ---- */}
      <Reveal id="how-it-works" className="rail scroll-mt-24">
        <div className="bay py-12 md:py-16">
          <div className="min-w-0">
            <h2 className="plan-h2 rack-target">
              From first call to live in four steps
            </h2>
            <ol className="mt-8 border-t border-[var(--ink)]">
              {steps.map((item) => (
                <li
                  key={item.step}
                  className="grid gap-x-8 gap-y-2 border-b border-[var(--hair)] py-5 md:grid-cols-[4rem_12rem_minmax(0,1fr)] md:items-baseline"
                >
                  <span className="plan-data text-[var(--key-deep)]">{item.step}</span>
                  <h3 className="plan-h3">{item.title}</h3>
                  <p className="plan-body plan-body-sm">{item.body}</p>
                </li>
              ))}
            </ol>
            <p className="plan-body mt-6">
              The list is yours to keep, whoever builds it. Go ahead with us and
              the {pounds(review.price)} comes off the price.
            </p>
          </div>
        </div>
      </Reveal>

      {/* ---- Prices ---- */}
      <Reveal id="prices" className="rail scroll-mt-24 bg-[var(--plan-recess)]">
        <div className="bay py-12 md:py-16">
          <div className="min-w-0">
            <h2 className="plan-h2 rack-target">Fixed prices, on the page</h2>
            <div className="facings mt-8 sm:grid-cols-2 lg:grid-cols-4">
              {AI_OFFER_TIERS.map((tier) => (
                <article key={tier.name} className="facing flex flex-col">
                  <h3 className="plan-h3">{tier.name}</h3>
                  <p className="plan-figure mt-4">{pounds(tier.price)}</p>
                  <p className="plan-body mt-1 plan-body-sm">
                    {tier.monthly === null
                      ? 'Credited if you go ahead'
                      : `plus ${pounds(tier.monthly)} a month`}
                  </p>
                  <p className="plan-label mt-5 text-[var(--ink)]">{tier.bestFor}</p>
                  <ul className="mt-4 flex-1 border-t border-[var(--hair)] pt-2">
                    {tier.points.map((point) => (
                      <li key={point} className="plan-body py-1.5 plan-body-sm">
                        {point}
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>

            <div className="mt-8 grid gap-x-10 gap-y-5 md:grid-cols-2">
              <p className="plan-body plan-body-sm">
                <strong>The monthly fee covers</strong> hosting, monitoring,
                fixes, normal AI usage and your allowance for changes. Extra
                processes are {pounds(EXTRA_PROCESS_PRICE)} each.
              </p>
              <p className="plan-body plan-body-sm">
                <strong>Payment:</strong> half to start, half when it&rsquo;s
                live. The monthly runs for 12 months, then carries on month to
                month.
              </p>
              <p className="plan-body plan-body-sm">
                <strong>Need something bigger?</strong> Custom platforms start
                from {pounds(CUSTOM_PLATFORM_FROM)}, with a written scope and a
                fixed price for each phase.
              </p>
            </div>

            <a href={AI_BOOK_CALL_URL} className="flash mt-8">
              Book a free 20-minute call
              <PlanIcon name="right" />
            </a>
          </div>
        </div>
      </Reveal>

      {/* ---- The sums ---- */}
      <Reveal className="rail">
        <div className="bay py-12 md:py-16">
          <div className="min-w-0">
            <h2 className="plan-h2 rack-target">Do the sums before you spend</h2>
            <p className="plan-body mt-4">
              Say a business app saves a team of 15 a total of{' '}
              {sums.hoursPerWeek} hours a week, and that time costs you{' '}
              {pounds(sums.hourlyCost)} an hour.
            </p>
            <dl className="mt-8 max-w-3xl border-t border-[var(--ink)]">
              {[
                [
                  `Time saved over ${sums.weeks} working weeks`,
                  `${sums.hoursPerYear} hours, worth ${pounds(sums.valuePerYear)}`,
                ],
                ['Year one cost', pounds(sums.yearOneCost)],
                ['Every year after', pounds(sums.laterYearCost)],
              ].map(([label, value]) => (
                <div
                  key={label}
                  className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b border-[var(--hair)] py-4"
                >
                  <dt className="plan-body">{label}</dt>
                  <dd className="plan-h3">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="plan-body mt-6">
              At those figures it breaks even at about 15 hours a week in year
              one, and under seven after that. This is an example, not a
              promise. Your review uses your own hours and wages, and if the
              sums don&rsquo;t work we&rsquo;ll tell you not to do it.
            </p>
          </div>
        </div>
      </Reveal>

      {/* ---- Proof ---- */}
      <Reveal className="rail bg-[var(--plan-recess)]">
        <div className="bay py-12 md:py-16">
          <div className="min-w-0">
            <h2 className="plan-h2 rack-target">Built by people who run on it</h2>
            <div className="facings mt-8 lg:grid-cols-3">
              <article className="facing">
                <h3 className="plan-h3">We use it ourselves</h3>
                <p className="plan-body mt-3 plan-body-sm">
                  Trailhead runs on a system we built. It turns calls into notes
                  and tasks, spots new enquiries in the inbox, chases overdue
                  invoices and drafts client reports.
                </p>
              </article>
              <article className="facing">
                <h3 className="plan-h3">We build for real trades</h3>
                <p className="plan-body mt-3 plan-body-sm">
                  Bright Fire Services, a fire and security contractor in
                  Harlow, was tracking jobs across a WhatsApp group, a Word
                  template and a shared drive. We replaced that with one app
                  their engineers use on site, even with no signal. It worked
                  well enough that we turned it into a product,{' '}
                  <a
                    href="https://engineeros.uk"
                    className="text-[var(--blue-ink)] underline"
                  >
                    Engineer OS
                  </a>
                  .
                </p>
              </article>
              <article className="facing">
                <h3 className="plan-h3">One person, start to finish</h3>
                <p className="plan-body mt-3 plan-body-sm">
                  Rob Harvey does your review, builds your automation and
                  answers when you call. Rob has spent 13 years in commercial
                  roles and built a company from a £1,500 start, so the first
                  question is always what it&rsquo;s worth to the business, then
                  how to build it.
                </p>
              </article>
            </div>
            <Link
              href={buildMarketingHref('/studio#work', isLocalhost)}
              className="flash-ghost mt-8"
            >
              See the work
            </Link>
          </div>
        </div>
      </Reveal>

      {/* ---- FAQ ---- */}
      <Reveal className="rail">
        <div className="bay py-12 md:py-16">
          <div className="min-w-0">
            <h2 className="plan-h2 rack-target">The things people ask first</h2>
            <div className="mt-8 border-t border-[var(--ink)]">
              {faqs.map((faq) => (
                <details key={faq.q} className="group border-b border-[var(--hair)]">
                  <summary className="plan-h3 flex max-w-3xl cursor-pointer list-none items-center justify-between gap-4 py-4 marker:content-none">
                    {faq.q}
                    <PlanIcon
                      name="cross"
                      size={15}
                      className="text-[var(--ink-2)] transition-transform group-open:rotate-45"
                    />
                  </summary>
                  <p className="plan-body pb-5 plan-body-sm">{faq.a}</p>
                </details>
              ))}
            </div>
          </div>
        </div>
      </Reveal>

      {/* ---- Close ---- */}
      <Reveal className="rail brand-block">
        <div className="bay py-14 md:py-20">
          <div className="min-w-0">
            <h2
              className="plan-h2 rack-target max-w-[20ch]"
              style={{ color: 'var(--key-ink)' }}
            >
              What&rsquo;s the job you&rsquo;d hand over tomorrow?
            </h2>
            <p className="plan-lede mt-6">
              Tell us on a free 20-minute call. We&rsquo;ll tell you whether it
              can be automated and what it would cost.
            </p>
            <div className="mt-9 flex flex-col gap-3 sm:flex-row">
              <a href={AI_BOOK_CALL_URL} className="flash justify-center">
                Book a free 20-minute call
                <PlanIcon name="right" />
              </a>
              <Link href={contactHref} className="flash-ghost justify-center">
                Send a message
              </Link>
              <a href="tel:+447346808412" className="flash-ghost justify-center">
                Call 07346 808412
              </a>
            </div>
          </div>
        </div>
      </Reveal>
    </div>
  )
}
