import Link from 'next/link'
import { headers } from 'next/headers'
import type { Metadata } from 'next'
import PlanIcon from '@/components/marketing/PlanIcon'
import PlateSlot from '@/components/marketing/PlateSlot'
import Reveal from '@/components/marketing/Reveal'
import RelatedPosts, { postsForTrack } from '@/components/marketing/RelatedPosts'
import { getPublishedBlogPosts } from '@/lib/db/blog-posts'
import { createClient } from '@/lib/supabase/server'
import {
  BreadcrumbJsonLd,
  FaqPageJsonLd,
  ProfessionalServiceJsonLd,
} from '@/components/JsonLd'
import { buildMarketingHref, isLocalDevelopmentHost } from '@/lib/site'
import { absoluteUrl, buildMetadata } from '@/lib/seo'
import {
  AI_AUTOMATION_PATH,
  AI_OFFER,
  AI_REVIEW_CONTACT_PATH,
  CUSTOM_PLATFORM_FROM,
  offerPrice,
  pounds,
} from '@/lib/marketing/ai-automation-offer'

export const metadata: Metadata = buildMetadata({
  title: 'Bespoke Business Software & App Development UK',
  description:
    'Trailhead Studio builds bespoke business software and apps for UK small businesses. Written scope, fixed price, live in week one, you own the code.',
  path: '/studio',
  // This page owns the software keyword pool; /consulting owns the consulting
  // pool and the homepage carries brand terms only.
  keywords: [
    'Trailhead Studio',
    'bespoke software development',
    'bespoke software development UK',
    'bespoke business software',
    'bespoke software solutions',
    'bespoke app development',
    'custom software development UK',
    'bespoke software development Essex',
    'internal tools development UK',
    'offline field service app',
    'PWA development UK',
    'Brentwood web design',
  ],
})

const capabilities = [
  {
    code: 'CAP-01',
    title: 'AI automation',
    description:
      'We find the repetitive jobs in your business and automate them: quotes, invoice chasing, job reports, inbox sorting. Connected to the tools you already pay for.',
    points: [
      'Fixed price',
      'First one live in two weeks',
      'Works with Xero, QuickBooks and Gmail',
      'Your team approves',
    ],
  },
  {
    code: 'CAP-02',
    title: 'Marketing websites',
    description:
      'Fast, accessible, search-ready sites that load in under a second and read well on a phone. Built on modern frameworks rather than a page builder, so the site stays quick and the content stays yours.',
    points: [
      'Next.js or static build',
      'SEO and schema built in',
      'CMS where you need one',
      'Analytics and conversion tracking',
    ],
  },
  {
    code: 'CAP-03',
    title: 'Web apps and internal tools',
    description:
      'The system your business actually runs on. Job tracking, client portals, dashboards, approval flows, anything that currently lives across a spreadsheet, an inbox and a WhatsApp group.',
    points: ['Role-based access', 'Real-time data', 'Reporting and exports', 'Audit trails'],
  },
  {
    code: 'CAP-04',
    title: 'Mobile-first PWAs',
    description:
      'Installable apps that work on a bad 4G signal and sync when the van is back in range. No app store review cycle, no separate iOS and Android codebase to maintain.',
    points: [
      'Offline-first architecture',
      'Installs to the home screen',
      'Camera and signature capture',
      'Push notifications',
    ],
  },
  {
    code: 'CAP-05',
    title: 'SaaS products',
    description:
      'End to end: positioning, pricing model, onboarding, billing, and the product itself. We have taken our own products from blank page to paying customers, so this is not theory.',
    points: [
      'Multi-tenant from day one',
      'Stripe billing and trials',
      'Self-serve onboarding',
      'Usage analytics',
    ],
  },
  {
    code: 'CAP-06',
    title: 'Design systems and UI',
    description:
      'A consistent visual language across every screen, defined in code rather than a static file. New features look like they belong without a designer redrawing them each time.',
    points: ['Component library', 'Design tokens', 'Light and dark themes', 'Accessible by default'],
  },
]

const process = [
  {
    step: '01',
    title: 'Discovery',
    description:
      `A free call to understand what’s sticking. If you already know what you want built, you get a written scope and a fixed price. If you don’t, a ${pounds(AI_OFFER.review.price)} half-day review finds the jobs worth fixing and what each one could save you.`,
  },
  {
    step: '02',
    title: 'Design',
    description:
      'Screens and flows before code. You see and react to the real thing early, when changes are cheap, rather than signing off a wireframe and hoping.',
  },
  {
    step: '03',
    title: 'Build',
    description:
      'Shipped in working slices, not one big reveal at the end. You get a live URL from the first week and watch it fill in, so nothing is a surprise at handover.',
  },
  {
    step: '04',
    title: 'Launch',
    description:
      'Deployment, domains, email, analytics, and your data migrated in. We do the setup rather than handing you a checklist.',
  },
  {
    step: '05',
    title: 'Iterate',
    description:
      'Software is never finished. Ongoing support and a steady release rhythm, or a clean handover with documentation if you would rather take it in-house.',
  },
]

type Project = {
  code: string
  name: string
  sector: string
  status: 'Live' | 'In build'
  headline: string
  problem: string
  built: string[]
  stack: string[]
  outcome: string
  /** Real build screenshot. See .impeccable/ASSETS.md; omitted until supplied. */
  screenshot?: string
  screenshotAlt?: string
  screenshotWidth?: number
  screenshotHeight?: number
  /** Printed under the plate where the capture needs a fact stating about it. */
  screenshotNote?: string
  href?: string
  hrefLabel?: string
  internal?: boolean
}

// Client work only. The in-house products used to pad this list, which made
// them read as side projects and made the portfolio read as borrowed proof.
// They live at /labs now. Thinner and honest converts better than padded.
const projects: Project[] = [
  {
    code: 'JOB-01',
    name: 'BrightFire',
    sector: 'Fire & security contractor',
    status: 'Live',
    headline: 'The bespoke build that became a product.',
    problem:
      'Bright Fire Services, a fire and security contractor in Harlow, was tracking jobs across a WhatsApp group, a Word template and a shared drive. Certificates were retyped in the office from paper brought back off site. When a client’s insurer asked them to prove every alarm on a site had been serviced on time, assembling the evidence took most of a day.',
    built: [
      'Job scheduling and dispatch from a calendar view, with live schedule updates pushed to engineers through the day',
      'Digital job sheets replacing paper forms, completed on a phone at the panel with photos and signature attached',
      'Offline-first sync so records survive a basement with no signal',
      'Full customer and site history, accessible in the field rather than from a filing cabinet',
    ],
    stack: ['PWA', 'Next.js', 'TypeScript', 'Supabase', 'Offline sync'],
    outcome:
      'Paperwork now lands in the office before the engineer has left the car park. The build worked well enough that Trailhead Labs productised it into Engineer OS and took it to market. That is the clearest proof we know how to design software for a trade rather than for a demo.',
    href: 'https://engineeros.uk',
    hrefLabel: 'Now sold as Engineer OS',
    screenshot: '/work/brightfire.webp',
    screenshotAlt:
      'The Engineer OS admin dashboard: job counts, outstanding invoices, certificate expiry and a recent jobs table',
    screenshotWidth: 1800,
    screenshotHeight: 923,
    screenshotNote: 'ENGINEER OS · DEMO DATA',
  },
  {
    code: 'JOB-02',
    name: "Wild 'n' Fresh",
    sector: 'Fine food supply',
    status: 'Live',
    headline: 'A trade supplier that reads like a market list, not a catalogue.',
    problem:
      "An independent, family-run fine food supplier selling into London kitchens: restaurants, hotels, private chefs, yachts and members' clubs. The buyers are chefs, they order against a cut-off, and they judge a supplier on whether the produce is right rather than on how a website looks. The site had to carry a daily-changing range and open a trade account without putting a form wall in front of a chef at 11am.",
    built: [
      'Five routes built around how a chef actually decides: produce, sourcing, delivery, who you are, and how to open an account',
      'A produce list that reads as a market list, named item by item, rather than a generic category grid',
      'The order cut-off and delivery window stated in the chrome on every page, because it is the fact that governs whether they can buy today',
      'Trade account enquiry routed straight to the office, with no account-manager layer in between',
    ],
    stack: ['Next.js', 'TypeScript', 'Vercel'],
    outcome:
      'Live at wildnfreshltd.com, carrying the full range and taking trade account enquiries.',
    href: 'https://www.wildnfreshltd.com',
    hrefLabel: 'Visit wildnfreshltd.com',
    screenshot: '/work/wild-n-fresh.webp',
    screenshotAlt:
      "The Wild 'n' Fresh homepage: a chef's hands slicing on the pass, over the line We buy the way we cooked",
    screenshotWidth: 1712,
    screenshotHeight: 1293,
  },
  {
    code: 'JOB-03',
    name: 'Brookweald Cricket Club',
    sector: 'Sports club',
    status: 'Live',
    headline: 'One site, four audiences, and volunteers who update it themselves.',
    problem:
      'A village club in Brentwood, three teams, on the same ground since 1949, with a clubhouse it lets out for weddings, wakes and functions. Four audiences with almost nothing in common: members checking a Saturday result on a phone at the ground, prospective players judging the standard, hire enquirers who do not care about cricket at all, and sponsors deciding whether to renew. Nobody on the committee is a developer, so any site that needed one to change a fixture or a photo would go stale by August.',
    built: [
      'Every piece of homepage content editable by committee volunteers behind a magic-link login, with built-in defaults so the site never renders empty if the content store is unreachable',
      'Clubhouse hire given equal billing with the cricket, and its own enquiry route, because it is what the club is actually selling the rest of the week',
      'A live MVP leaderboard pulled from the Trailhead Labs cricket platform over its public API, degrading to the rest of the page if that service is down',
      'Enquiries delivered by email through Resend, with an optional webhook and an optional forward into the club platform',
    ],
    stack: ['Next.js', 'TypeScript', 'Supabase', 'Resend', 'Vercel'],
    outcome:
      'Live at brookwealdcc.co.uk and maintained by the club rather than by us. The club is also where MVP Cricket was proven before it was sold to anyone: a full season of fixtures, selections, published team sheets and match-fee collection ran on it there, across 40+ members and £7,000+ in match fees collected. The site consumes that same platform\u2019s public leaderboard endpoint, so the build and the product meet on one page. Disclosure: Trailhead\u2019s operator sits on the club committee, so this is club work rather than an arm\u2019s-length commission.',
    href: 'https://brookwealdcc.co.uk',
    hrefLabel: 'Visit brookwealdcc.co.uk',
    screenshot: '/work/brookweald.webp',
    screenshotAlt:
      'The Brookweald CC homepage: the club badge beside the line Three teams. One badge, and the cricket and clubhouse split below',
    screenshotWidth: 1376,
    screenshotHeight: 1343,
  },
  {
    code: 'JOB-04',
    name: 'Add Shutters',
    sector: 'Home improvement',
    status: 'Live',
    headline: 'A local fitter that ranks in the towns it actually covers.',
    problem:
      'A family-run firm that makes and fits plantation shutters, electric blinds and fly screens across Essex, Kent and London. Almost all of its work comes from people searching for shutters in their own town, and a homeowner wants to see the finished job and trust the fitter before they book anyone into their house. The site had to win those local searches and turn them into free home measure requests.',
    built: [
      'Area pages for more than thirty towns across Essex, Kent and London, so each place the business covers has a page that can rank for it',
      'Service pages for plantation shutters, electric blinds and fly screens, including bay window and bifold door shutters',
      'A captioned gallery of recent installs and real customer reviews, because the finished job is what sells the next one',
      'Free home measure requests from every page, with click-to-call for people who would rather ring',
    ],
    stack: ['Next.js', 'TypeScript', 'Supabase', 'Resend', 'Vercel'],
    outcome:
      'Live at addshutters.co.uk. Built SEO-first, with every town page set up to compete in local search from launch.',
    href: 'https://www.addshutters.co.uk',
    hrefLabel: 'Visit addshutters.co.uk',
  },
  {
    code: 'JOB-05',
    name: 'Yasin & Co Solicitors',
    sector: 'Legal services',
    status: 'In build',
    headline: 'A full rebuild for a London law firm.',
    problem:
      'A ten-practice-area solicitors firm in Forest Gate running on an ageing WordPress build. The site looked reasonable on the surface but the code underneath was slow, hard to change and holding back search performance. Every content update meant a developer.',
    built: [
      'Full technical and content audit delivered as a written report before any commercial conversation',
      'Rebuild on a modern framework for speed, Core Web Vitals and structured data across all ten practice areas',
      'Service pages restructured around what clients actually search for, with enquiry capture on every one',
      'A second site aimed at overseas clients scoped as an optional phase',
    ],
    stack: ['Next.js', 'TypeScript', 'Tailwind', 'CMS', 'Vercel'],
    outcome:
      'Audit delivered and scope agreed across three costed options. Currently in build, and we will publish the before-and-after numbers when it ships.',
  },
]

const concepts = [
  {
    code: 'CON-01',
    name: 'Dental practice',
    description:
      'Private practice site built around one job: getting a nervous first-time patient to book. Treatment pages priced openly, finance options up front, and a booking flow that never asks for more than a name and a number.',
    features: ['Online booking', 'Transparent pricing', 'Before-and-after gallery', 'Finance calculator'],
  },
  {
    code: 'CON-02',
    name: 'Independent restaurant',
    description:
      'Menu-led design where the food does the selling. Reservations, a live-editable menu the owner updates from their phone, and a private-hire enquiry form that captures covers and date in one step.',
    features: ['Table reservations', 'Self-managed menu', 'Private hire enquiries', 'Google reviews feed'],
  },
  {
    code: 'CON-03',
    name: 'Landscaping and grounds',
    description:
      'A trades site that qualifies before it converts. Project gallery by job type, a quote request that asks the three questions worth asking, and service-area pages that rank for the towns the business actually covers.',
    features: ['Project gallery', 'Qualified quote form', 'Service-area pages', 'Seasonal offers'],
  },
]

const faqs = [
  {
    q: 'What does a project cost?',
    a: `A first AI automation is ${offerPrice(AI_OFFER.firstAutomation)}. A business app with up to three automated processes is ${offerPrice(AI_OFFER.businessApp)}. A full rollout that replaces your main software is ${offerPrice(AI_OFFER.fullRollout)}. Custom platforms start from ${pounds(CUSTOM_PLATFORM_FROM)}. Every price is fixed and in writing before you commit.`,
  },
  {
    q: 'How long does it take?',
    a: 'A first automation is live in two weeks. Business apps go live in stages, starting with the job that costs you the most time. A website typically takes a few weeks. Larger custom platforms take a few months, and you get a live link in the first week so you can watch it fill in.',
  },
  {
    q: 'Who actually does the work?',
    a: 'We do. There is no agency layer, no account manager between you and the person writing the code, and nothing is sent offshore. That is why the project list is short and the work is deep.',
  },
  {
    q: 'Do we own the code?',
    a: 'Yes. On bespoke builds you own the codebase outright and we hand over the repository, the infrastructure and the documentation. You are never locked in to us to keep the thing running.',
  },
  {
    q: 'Can you work with our existing site or system?',
    a: 'Often the right answer is to fix rather than replace, and we will say so if it is. Our first step is usually an audit of what you have, delivered in writing, so the decision is made on evidence rather than a sales pitch.',
  },
  {
    q: 'What happens after launch?',
    a: 'Automations, business apps and full rollouts come with 12 months of hosting, fixes and changes in the monthly fee. After that, carry on month to month or take a clean handover with documentation. On custom builds and websites, ongoing support is your choice from the start.',
  },
]

/**
 * The job docket.
 *
 * This replaces the browser-chrome mockup the hero used to carry — three fake
 * traffic-light dots and a div pretending to be a screenshot. It is drawn in
 * this site's own grammar rather than imitating an interface, and it is keyed
 * ILLUSTRATIVE, because the job types are real Bright Fire work but the docket
 * itself is a drawing. A real Engineer OS screenshot replaces it when one is
 * supplied; nothing here pretends to be that screenshot in the meantime.
 */
function JobDocket() {
  const rows = [
    ['FA-4471', 'Fire alarm service', 'Harlow', 'COMPLETE'],
    ['EI-0912', 'EICR, unit 4', 'Basildon', 'ON SITE'],
    ['FG-2205', 'F-Gas check', 'Brentwood', 'SCHEDULED'],
  ]

  return (
    <figure className="ticket">
      <div className="flex items-baseline justify-between gap-3">
        <figcaption className="plan-label text-[var(--ink)]">
          Bright Fire Services · job board
        </figcaption>
        <span className="key-state key-illustrative">Illustrative</span>
      </div>

      {/* The docket is a data table, so at narrow widths it scrolls inside its
          own frame rather than forcing the page to scroll sideways. */}
      <div className="ticket-rule -mx-1 overflow-x-auto px-1">
        <table className="w-full min-w-[19rem] border-collapse">
          <caption className="sr-only">
            An illustrative field-service job board, showing job reference,
            work type, town and status.
          </caption>
          <thead>
            <tr className="border-b border-[var(--hair)]">
              {['REF', 'WORK', 'TOWN', 'STATUS'].map((heading) => (
                <th
                  key={heading}
                  scope="col"
                  className="plan-data py-2 text-left font-normal text-[var(--ink-3)]"
                >
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([ref, work, town, status]) => (
              <tr key={ref} className="border-b border-[var(--hair)] last:border-b-0">
                <td className="plan-data py-3 pr-3 whitespace-nowrap text-[var(--ink-3)]">
                  {ref}
                </td>
                <td className="py-3 pr-3 plan-body-xs font-medium whitespace-nowrap text-[var(--ink)]">
                  {work}
                </td>
                <td className="py-3 pr-3 plan-body-xs whitespace-nowrap text-[var(--ink-2)]">
                  {town}
                </td>
                <td className="plan-data py-3 text-right whitespace-nowrap text-[var(--ink)]">
                  {status}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="plan-data mt-3 border-t border-[var(--hair)] pt-2.5 text-[var(--ink-3)]">
        SYNCS OFFLINE · SIGNATURE + PHOTO AT THE PANEL
      </p>
    </figure>
  )
}

export default async function StudioPage() {
  const host = (await headers()).get('host') || ''
  const isLocalhost = isLocalDevelopmentHost(host)
  const contactHref = buildMarketingHref('/contact?track=studio', isLocalhost)
  const supabase = await createClient()
  const guides = postsForTrack(
    await getPublishedBlogPosts({}, supabase).catch(() => []),
    'studio'
  )

  return (
    <div>
      <BreadcrumbJsonLd items={[{ name: 'Trailhead Studio', path: '/studio' }]} />
      <FaqPageJsonLd items={faqs} />
      <ProfessionalServiceJsonLd
        name="Trailhead Studio"
        description="Bespoke software for UK businesses: internal tools, offline-capable field apps, client portals, marketing sites and full web app builds, designed and built in-house."
        url={absoluteUrl('/studio')}
        serviceTypes={[
          'Bespoke software development',
          'Bespoke web application development',
          'Internal tools development',
          'Offline-first field app development',
          'Marketing website design and build',
        ]}
      />

      {/* ---- Hero: the claim, and the artifact that proves it, together ---- */}
      <section className="th-hero pt-10 pb-12 md:pt-16 md:pb-16">
        <div className="bay">
          <div className="bay-code hidden lg:block">
            <p className="plan-data text-[var(--ink-3)]">BAY 02</p>
            <p className="plan-note mt-1 text-[var(--ink-3)]">Studio</p>
          </div>
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:items-start">
            <div className="min-w-0">
              {/* The eyebrow sits inside the H1 so the heading carries the
                  page's core search term without changing the display line. */}
              <h1 className="plan-display rack">
                <span className="plan-data mb-4 block text-[var(--ink-3)]">
                  Bespoke business software and app development
                </span>
                Websites and apps designed to do a job, not just look good.
              </h1>
              <p className="plan-lede mt-7">
                Trailhead Studio designs and builds digital products for small
                businesses that have outgrown off-the-shelf software, so the
                software fits how you already work. Marketing sites, internal
                tools, client portals, mobile-first apps, and full web
                platforms. Every one of them built in-house, from the first
                discovery conversation through to deployment and beyond.
              </p>
              <div className="mt-9 flex flex-col gap-3 sm:flex-row">
                <Link href={contactHref} className="flash justify-center">
                  Scope a build
                </Link>
                <Link href="#work" className="flash-ghost justify-center">
                  See the work
                </Link>
              </div>
            </div>

            <div className="lg:pt-2">
              <JobDocket />

              {/* What the docket is actually built on. Real stack, set as data,
                  so the right column carries fact rather than empty stock. */}
              <dl className="mt-5 border-t border-[var(--ink)]">
                {[
                  ['RUNS ON', 'Next.js · TypeScript · Supabase'],
                  ['DELIVERY', 'PWA, installs to the home screen'],
                  ['OFFLINE', 'Syncs when the van is back in range'],
                  ['OWNERSHIP', 'Client owns the repository'],
                ].map(([label, value]) => (
                  <div
                    key={label}
                    className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-[var(--hair)] py-2.5"
                  >
                    <dt className="plan-data text-[var(--ink-3)]">{label}</dt>
                    <dd className="plan-body-xs text-[var(--ink-2)]">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </div>
      </section>

      {/* ---- The lead offer ---- */}
      <Reveal className="rail">
        <div className="bay py-12 md:py-16">
          <div className="min-w-0">
            <h2 className="plan-h2 rack-target">
              Losing hours to admin? Start there.
            </h2>
            <p className="plan-body mt-4">
              We come into your business, find the jobs eating your week and
              automate them with AI. Fixed prices from{' '}
              {pounds(AI_OFFER.firstAutomation.price)}, first one live in two
              weeks.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link
                href={buildMarketingHref(AI_AUTOMATION_PATH, isLocalhost)}
                className="flash justify-center"
              >
                See AI automation
                <PlanIcon name="right" />
              </Link>
              <Link
                href={buildMarketingHref(AI_REVIEW_CONTACT_PATH, isLocalhost)}
                className="flash-ghost justify-center"
              >
                Book a free call
              </Link>
            </div>
          </div>
        </div>
      </Reveal>

      {/* ---- Capabilities ---- */}
      <Reveal id="services" className="rail scroll-mt-24 bg-[var(--plan-recess)]">
        <div className="bay py-12 md:py-16">
          <div className="bay-code">
            <p className="plan-data text-[var(--ink-3)]">CAP</p>
            <p className="plan-note mt-1 text-[var(--ink-3)]">6 facings</p>
          </div>
          <div className="min-w-0">
            {/* Same pattern as the H1: the eyebrow carries the search term
                inside the heading without changing the display line. */}
            <h2 className="plan-h2 rack-target max-w-[22ch]">
              <span className="plan-data mb-4 block text-[var(--ink-3)]">
                Bespoke software solutions we build
              </span>
              Six things, done properly, rather than everything done thinly.
            </h2>

            <div className="facings mt-8 md:grid-cols-2 xl:grid-cols-3">
              {capabilities.map((item) => (
                <article key={item.title} className="facing flex flex-col bg-[var(--plan)]">
                  <p className="plan-data text-[var(--ink-3)]">{item.code}</p>
                  <h3 className="plan-h3 mt-3">{item.title}</h3>
                  <p className="plan-body mt-3 flex-1 plan-body-sm">
                    {item.description}
                  </p>
                  <ul className="mt-5 border-t border-[var(--hair)] pt-3">
                    {item.points.map((point) => (
                      <li
                        key={point}
                        className="plan-data py-1 text-[var(--ink-2)]"
                      >
                        {point.toUpperCase()}
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </div>
        </div>
      </Reveal>

      {/* ---- Client work ---- */}
      <Reveal id="work" className="rail scroll-mt-24">
        <div className="bay py-12 md:py-16">
          <div className="bay-code">
            <p className="plan-data text-[var(--ink-3)]">JOBS</p>
            <p className="plan-note mt-1 text-[var(--ink-3)]">4 on record</p>
          </div>
          <div className="min-w-0">
            <h2 className="plan-h2 rack-target">A short list, on purpose.</h2>
            <p className="plan-body mt-4">
              The detail below is the whole point. Anyone can show a screenshot,
              so here is the problem each business came with, what we actually
              built, what it runs on, and where it got to. The products we build
              and sell ourselves live at Trailhead Labs.
            </p>

            <div className="mt-8 border-t border-[var(--ink)]">
              {projects.map((project) => (
                <article
                  key={project.name}
                  className="border-b border-[var(--hair)] py-8"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="plan-data text-[var(--ink-3)]">
                        {project.code}
                      </span>
                      <span
                        className={`key-state ${
                          project.status === 'Live' ? 'key-live' : 'key-build'
                        }`}
                      >
                        {project.status}
                      </span>
                    </div>
                    <span className="plan-data text-[var(--ink-3)]">
                      {project.sector.toUpperCase()}
                    </span>
                  </div>

                  <h3
                    className="mt-4 text-[clamp(1.75rem,3vw,2.5rem)] leading-none font-bold"
                    style={{ fontStretch: '80%', letterSpacing: '-0.02em' }}
                  >
                    {project.name}
                  </h3>
                  <p className="plan-label mt-3 text-[var(--key-deep)]">
                    {project.headline}
                  </p>

                  <PlateSlot
                    src={project.screenshot}
                    alt={project.screenshotAlt ?? `${project.name}, the delivered build`}
                    caption={project.screenshotNote}
                    width={project.screenshotWidth ?? 1600}
                    height={project.screenshotHeight ?? 1000}
                    className="mt-7"
                    // The facing column: viewport less the bay padding below
                    // 60rem, less the gutter above it, capped by the 78rem bay.
                    sizes="(min-width: 78rem) 63rem, (min-width: 60rem) calc(100vw - 15rem), calc(100vw - 2.5rem)"
                  />

                  <div className="mt-7 grid gap-8 lg:grid-cols-2">
                    <div>
                      <p className="plan-data text-[var(--ink-3)]">
                        THE PROBLEM
                      </p>
                      <p className="plan-body mt-2.5 plan-body-sm">
                        {project.problem}
                      </p>

                      <p className="plan-data mt-7 text-[var(--ink-3)]">
                        {project.status === 'In build'
                          ? 'WHERE IT IS UP TO'
                          : 'OUTCOME'}
                      </p>
                      <p className="plan-body mt-2.5 plan-body-sm">
                        {project.outcome}
                      </p>
                    </div>

                    <div>
                      <p className="plan-data text-[var(--ink-3)]">
                        {project.status === 'In build'
                          ? 'WHAT WE ARE BUILDING'
                          : 'WHAT WE BUILT'}
                      </p>
                      <ul className="mt-2.5 border-t border-[var(--hair)]">
                        {project.built.map((point) => (
                          <li
                            key={point}
                            className="plan-body border-b border-[var(--hair)] py-2.5 plan-body-sm"
                          >
                            {point}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-3">
                    <ul className="flex flex-wrap gap-2">
                      {project.stack.map((tech) => (
                        <li
                          key={tech}
                          className="plan-data rounded-full border border-[var(--hair)] px-3 py-1.5 text-[var(--ink-2)]"
                        >
                          {tech.toUpperCase()}
                        </li>
                      ))}
                    </ul>
                    {project.href ? (
                      <Link
                        href={
                          project.internal
                            ? buildMarketingHref(project.href, isLocalhost)
                            : project.href
                        }
                        target={project.internal ? undefined : '_blank'}
                        rel={project.internal ? undefined : 'noreferrer'}
                        className="plan-label ml-auto inline-flex items-center gap-2 text-[var(--flash)] hover:underline"
                      >
                        {project.hrefLabel}
                        <PlanIcon name="external" size={13} />
                      </Link>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          </div>
        </div>
      </Reveal>

      {/* ---- Concept builds ---- */}
      <Reveal className="rail bg-[var(--plan-recess)]">
        <div className="bay py-12 md:py-16">
          <div className="bay-code">
            <p className="plan-data text-[var(--ink-3)]">CON</p>
            <p className="plan-note mt-1 text-[var(--ink-3)]">Not commissioned</p>
          </div>
          <div className="min-w-0">
            <h2 className="plan-h2 rack-target">
              What we would build for your sector.
            </h2>
            <p className="plan-body mt-4">
              These are our own concepts rather than client projects, built to
              show how we approach a brief in sectors we work in often. Each one
              starts from the single job the site has to do, then designs
              backwards from it.
            </p>

            <div className="facings mt-8 md:grid-cols-3">
              {concepts.map((concept) => (
                <article key={concept.name} className="facing flex flex-col bg-[var(--plan)]">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="plan-data text-[var(--ink-3)]">
                      {concept.code}
                    </p>
                    <span className="key-state key-illustrative">Concept</span>
                  </div>
                  <h3 className="plan-h3 mt-4">{concept.name}</h3>
                  <p className="plan-body mt-3 flex-1 plan-body-sm">
                    {concept.description}
                  </p>
                  <ul className="mt-5 flex flex-wrap gap-1.5 border-t border-[var(--hair)] pt-4">
                    {concept.features.map((feature) => (
                      <li
                        key={feature}
                        className="plan-data rounded-full border border-[var(--hair)] px-3 py-1.5 text-[var(--ink-2)]"
                      >
                        {feature.toUpperCase()}
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </div>
        </div>
      </Reveal>

      {/* ---- Process: the sequence is the information ---- */}
      <Reveal id="process" className="rail scroll-mt-24">
        <div className="bay py-12 md:py-16">
          <div className="bay-code">
            <p className="plan-data text-[var(--ink-3)]">SEQ</p>
            <p className="plan-note mt-1 text-[var(--ink-3)]">01–05</p>
          </div>
          <div className="min-w-0">
            <h2 className="plan-h2 rack-target">You see it working from week one.</h2>

            <ol className="mt-8 border-t border-[var(--ink)]">
              {process.map((phase) => (
                <li
                  key={phase.step}
                  className="grid gap-x-8 gap-y-2 border-b border-[var(--hair)] py-5 md:grid-cols-[4rem_10rem_minmax(0,1fr)] md:items-baseline"
                >
                  <span className="plan-data text-[var(--key-deep)]">
                    {phase.step}
                  </span>
                  <h3 className="plan-h3">{phase.title}</h3>
                  <p className="plan-body plan-body-sm">
                    {phase.description}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </Reveal>

      {/* ---- FAQ ---- */}
      <RelatedPosts
        posts={guides}
        heading="Guides to bespoke software."
        code="GUIDES"
        note="Read first"
        isLocalhost={isLocalhost}
      />

      <Reveal className="rail bg-[var(--plan-recess)]">
        <div className="bay py-12 md:py-16">
          <div className="bay-code">
            <p className="plan-data text-[var(--ink-3)]">FAQ</p>
            <p className="plan-note mt-1 text-[var(--ink-3)]">Asked first</p>
          </div>
          <div className="min-w-0">
            <h2 className="plan-h2 rack-target">The things people ask first.</h2>
            <p className="plan-body mt-4">
              If yours is not here, ask it directly. You will get a straight
              answer rather than a brochure.
            </p>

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

            <Link href={contactHref} className="flash-ghost mt-8">
              Ask us
            </Link>
          </div>
        </div>
      </Reveal>

      {/* ---- Close ---- */}
      <Reveal className="rail brand-block">
        <div className="bay py-14 md:py-20">
          <div className="bay-code">
            <p className="plan-note opacity-70" style={{ color: 'var(--key-ink)' }}>
              End of bay
            </p>
          </div>
          <div className="min-w-0">
            <h2
              className="plan-h2 rack-target max-w-[18ch]"
              style={{ color: 'var(--key-ink)' }}
            >
              Tell us what is not working.
            </h2>
            <p className="plan-lede mt-6">
              Most projects start with a business that knows something is
              costing them time but cannot yet name the fix. That is the
              conversation we are good at. Tell us about it on a free call, and
              we&rsquo;ll tell you the quickest way to sort it and what it costs.
            </p>
            <div className="ticket mt-9 max-w-md">
              <p className="plan-data text-[var(--ink-3)]">
                WRITTEN SCOPE · FIXED PRICE · NO HOURLY DRIFT
              </p>
              <div className="ticket-rule flex flex-col gap-2">
                <Link href={contactHref} className="flash">
                  Start a project
                  <PlanIcon name="right" />
                </Link>
                <a
                  href="mailto:info@trailheadholdings.uk"
                  className="flash-ghost justify-center"
                >
                  info@trailheadholdings.uk
                </a>
              </div>
            </div>
          </div>
        </div>
      </Reveal>
    </div>
  )
}
