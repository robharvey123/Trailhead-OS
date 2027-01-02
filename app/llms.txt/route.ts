// app/llms.txt/route.ts
// Served at /llms.txt as plain text. Standard for LLM-crawler discoverability.

import { SITE_URL } from '@/lib/seo'
import {
  AI_AUTOMATION_PATH,
  AI_OFFER,
  CUSTOM_PLATFORM_FROM,
  EXTRA_PROCESS_PRICE,
  offerPrice,
  pounds,
} from '@/lib/marketing/ai-automation-offer'

export const dynamic = 'force-static'

export async function GET() {
  const body = `# Trailhead Holdings

> Trailhead Holdings Ltd is the UK parent of three tracks run by one operator, Rob Harvey: Trailhead Commercial (NGP and FMCG consulting), Trailhead Studio (bespoke software), and Trailhead Labs (its own SaaS products). Commercial and Studio are separate specialist businesses with separate buyers, not one blended agency.

## Trailhead Commercial: consulting
NGP and FMCG commercial strategy: market entry (UK, EU, DACH, Sweden), distributor and channel strategy, pricing architecture, interim commercial leadership. Thirteen years operating in nicotine and reduced-risk, six markets, one founder exit.
Currently engaged: Qola, UK and EU commercial for a nicotine pouch brand entering both markets, from August 2026.
- ${SITE_URL}/consulting

## Trailhead Studio: bespoke software
Internal tools, client portals, offline-capable field apps, marketing sites and full web app builds for UK businesses. Built in-house by the person who scoped them.
- ${SITE_URL}/studio

### AI automation for UK small businesses
Rob Harvey comes into the business, finds the repetitive admin and automates it with AI: quotes, invoice chasing, job reports, inbox sorting. Fixed prices, first automation live in two weeks.
- AI process review: ${offerPrice(AI_OFFER.review)}, half a day, credited if the client goes ahead
- First automation: ${offerPrice(AI_OFFER.firstAutomation)}, one process
- Business app: ${offerPrice(AI_OFFER.businessApp)}, up to three automated processes
- Full rollout: ${offerPrice(AI_OFFER.fullRollout)}, up to eight automated processes
- Extra process: ${pounds(EXTRA_PROCESS_PRICE)}. Custom platforms from ${pounds(CUSTOM_PLATFORM_FROM)}
- ${SITE_URL}${AI_AUTOMATION_PATH}

## Trailhead Labs: products
- Engineer OS (job management for UK field service teams, from £15 per engineer/month): https://engineeros.uk
- MVP Cricket (grassroots cricket club management SaaS; free leaderboard plan, paid plans from £9.99/month or £99/year): https://mvpcricket.app
- MVP Golf (golf society management: society website, memberships and event payments, the draw, offline scoring, leaderboards and Order of Merit; early access by invite, free to use with 1% on card payments): https://mvpgolf.app
- Portfolio: ${SITE_URL}/labs

## Other pages
- Home: ${SITE_URL}/
- About (company and founder): ${SITE_URL}/about
- Contact: ${SITE_URL}/contact
- Blog: ${SITE_URL}/blog
- Privacy: ${SITE_URL}/privacy
- Terms: ${SITE_URL}/terms

## Founder
- Rob Harvey, Brentwood, Essex, UK
- LinkedIn: https://www.linkedin.com/in/rob-harvey-a80977165/

## Optional
- Sitemap: ${SITE_URL}/sitemap.xml
`

  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control':
        'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800',
    },
  })
}
