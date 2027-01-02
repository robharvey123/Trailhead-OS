import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { isLocalDevelopmentHost } from '@/lib/site'
import { safeEqual } from '@/lib/auth/safe-equal'
import { SALES_HOME, adminAreaAllowed, isApiKeyPath, isPublicPath, isSeatRoleName, seatRouteDecision } from '@/lib/auth/route-access'

const PUBLIC_ASSET_PATTERN = /\.[^/]+$/

// The client information request link: /rfi/<43-char base64url token>. The OS
// owns /rfi, /rfi/new and /rfi/<uuid>, so the public page lives at
// /rfi-link/<token> and this rewrite keeps the short URL. A UUID (36 chars
// with hyphens in fixed places) or 'new' never matches 43 characters.
const RFI_PUBLIC_LINK = /^\/rfi\/([A-Za-z0-9_-]{43})\/?$/
const RFI_PUBLIC_HEADERS: Record<string, string> = {
  'X-Robots-Tag': 'noindex, nofollow',
  'Cache-Control': 'private, no-store, max-age=0',
  'Referrer-Policy': 'no-referrer',
}

// Next's generated metadata images (app/opengraph-image.tsx and friends) are
// served at extensionless paths, so PUBLIC_ASSET_PATTERN above does not match
// them and they were being auth-gated, so a social crawler following og:image got
// a 307 to /login instead of the picture. Crawlers are never authenticated, so
// these must be public.
const METADATA_IMAGE_PATTERN =
  /^\/(opengraph-image|twitter-image|icon|apple-icon)(\/|$)/

// Retired marketing paths. These pages had indexed history and backlinks, and
// the fallback below answers any unknown path with a 404, which tells Google the
// old page is gone and drops its ranking. Each retiree therefore gets an
// explicit 301 to its successor.
const marketingPermanentRedirects: Record<string, string> = {
  '/web-app-design': '/studio',
  '/products': '/labs',
  // Short address for calls, cards and social.
  '/ai-automation': '/studio/ai-automation',
  // Products with their own live marketing domains no longer get a second
  // page here: duplicate content splits whatever authority they earn.
  '/engineer-os': 'https://engineeros.uk',
  '/mvp-cricket': 'https://mvpcricket.app',
  // BrightFire is client work, not a product: its case study lives on /studio.
  '/bright-fire': '/studio',
  // MVP Predictor was dropped before launch. Its page had been indexed, so
  // it 301s to the portfolio rather than falling through to a 404.
  '/labs/mvp-predictor': '/labs',
  // A second "about the company" page competed with /about for brand searches
  // (192 impressions at position 5.8, no clicks, Search Console Sep to Dec
  // 2026). Consolidated into /about; the post is unpublished in the database.
  '/blog/trailhead-holdings-about': '/about',
}

function getMarketingRewritePath(pathname: string) {
  if (pathname === '/') {
    return '/marketing'
  }

  if (pathname === '/privacy' || pathname === '/terms' || pathname === '/contact') {
    return pathname
  }

  // Every public marketing route lives here. A path missing from this list gets
  // a 404 from the caller, so adding a page means adding it here too.
  const marketingRoots = [
    '/about',
    '/blog',
    '/consulting',
    '/studio',
    '/labs',
  ]

  if (
    marketingRoots.some(
      (root) => pathname === root || pathname.startsWith(`${root}/`)
    )
  ) {
    return `/marketing${pathname}`
  }

  return null
}

function getOsRewritePath(pathname: string) {
  if (
    pathname === '/blog' ||
    pathname === '/blog/new' ||
    /^\/blog\/[^/]+\/edit$/.test(pathname)
  ) {
    return `/os${pathname}`
  }

  return null
}

export async function middleware(request: NextRequest) {
  const hostname = request.headers.get('host') || ''
  const isAppSubdomain = hostname.startsWith('app.')
  // Vercel preview deployments (*.vercel.app) behave like localhost: the OS by
  // default, the marketing site with ?site=marketing. Without this a preview
  // only ever served marketing, so OS changes could not be checked before merge.
  const isLocalhost = isLocalDevelopmentHost(hostname) || process.env.VERCEL_ENV === 'preview'
  const siteParam = request.nextUrl.searchParams.get('site')
  const isMarketingSite = isLocalhost
    ? siteParam === 'marketing'
    : !isAppSubdomain
  const pathname = request.nextUrl.pathname
  const isApiRequest = pathname.startsWith('/api/')
  const isPublicAsset =
    PUBLIC_ASSET_PATTERN.test(pathname) || METADATA_IMAGE_PATTERN.test(pathname)

  if (isPublicAsset) {
    return NextResponse.next()
  }

  // Public RFI link: no session, no marketing rewrite. App host (or local and
  // preview) only, like proposal pages.
  const rfiLink = RFI_PUBLIC_LINK.exec(pathname)
  if ((rfiLink || pathname.startsWith('/rfi-link/')) && !isMarketingSite) {
    const url = request.nextUrl.clone()
    if (rfiLink) url.pathname = `/rfi-link/${rfiLink[1]}`
    const rfiResponse = rfiLink ? NextResponse.rewrite(url) : NextResponse.next()
    for (const [key, value] of Object.entries(RFI_PUBLIC_HEADERS)) rfiResponse.headers.set(key, value)
    return rfiResponse
  }

  if (isMarketingSite && !isApiRequest) {
    const permanentTarget = marketingPermanentRedirects[pathname]
    if (permanentTarget) {
      if (permanentTarget.startsWith('http')) {
        // Carry the query across the hop. new URL() starts empty, so without
        // this a campaign link to /engineer-os?utm_source=... arrives at the
        // product domain stripped of its attribution, and the send that
        // generated the click looks like it produced nothing.
        const externalUrl = new URL(permanentTarget)
        request.nextUrl.searchParams.forEach((value, key) => {
          // 'site' is the localhost-only marketing-host switch and means
          // nothing off this origin.
          if (key !== 'site') {
            externalUrl.searchParams.set(key, value)
          }
        })
        return NextResponse.redirect(externalUrl, 301)
      }
      // Clone keeps the query string, so localhost's ?site=marketing survives.
      const redirectUrl = request.nextUrl.clone()
      redirectUrl.pathname = permanentTarget
      return NextResponse.redirect(redirectUrl, 301)
    }

    const marketingRewritePath = getMarketingRewritePath(pathname)

    if (!marketingRewritePath) {
      // Unknown path: let the marketing catch-all (app/(marketing)/marketing/
      // [...path]) answer with the marketing 404 and a real 404 status. This
      // used to 307 to '/', which search engines treat as a soft 404 and which
      // hid genuinely dead links.
      const notFoundUrl = request.nextUrl.clone()
      notFoundUrl.pathname = `/marketing${pathname}`
      return NextResponse.rewrite(notFoundUrl)
    }

    if (marketingRewritePath === pathname) {
      return NextResponse.next()
    }

    const marketingUrl = request.nextUrl.clone()
    marketingUrl.pathname = marketingRewritePath
    return NextResponse.rewrite(marketingUrl)
  }

  const osRewritePath = isMarketingSite ? null : getOsRewritePath(pathname)
  const rewriteUrl = osRewritePath
    ? (() => {
        const url = request.nextUrl.clone()
        url.pathname = osRewritePath
        return url
      })()
    : null
  // x-api-key-verified is only ever set by this middleware (below). Drop any
  // copy the client sent so it can never reach getApiKeyAuth() forged.
  const sanitisedHeaders = new Headers(request.headers)
  sanitisedHeaders.delete('x-api-key-verified')
  const response = rewriteUrl
    ? NextResponse.rewrite(rewriteUrl, { request: { headers: sanitisedHeaders } })
    : NextResponse.next({ request: { headers: sanitisedHeaders } })

  // API key bypass for programmatic access (e.g. cowork agent)
  // Early return before Supabase session check, signal downstream via header
  const isApiKeyRoute = isApiKeyPath(pathname)
  if (isApiRequest && isApiKeyRoute) {
    const apiKey = request.headers.get('Authorization')?.replace('Bearer ', '')
    if (safeEqual(apiKey, process.env.COWORK_API_KEY)) {
      const requestHeaders = new Headers(request.headers)
      requestHeaders.set('x-api-key-verified', 'true')
      return NextResponse.next({ request: { headers: requestHeaders } })
    }
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const {
    data: { user },
  } = await supabase.auth.getUser()

  const isPublic = isPublicPath(pathname)

  if (!user && !isPublic) {
    const redirectUrl = new URL('/login', request.url)
    redirectUrl.searchParams.set('next', pathname)
    return NextResponse.redirect(redirectUrl)
  }

  const role = user
    ? ((await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle()).data?.role as string | undefined)
    : undefined

  if (user && isSeatRoleName(role)) {
    const decision = seatRouteDecision(pathname)
    if (decision === 'forbidden') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    if (decision === 'redirect-home') return NextResponse.redirect(new URL(SALES_HOME, request.url))
    return response
  }

  if (user && pathname === '/login') {
    return NextResponse.redirect(new URL('/dashboard', request.url))
  }

  // Admin-only area: only owner/admin profiles may enter /admin/*.
  if (user && !adminAreaAllowed(pathname, role)) {
    return NextResponse.redirect(new URL('/', request.url))
  }

  return response
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|sw.js|api/webhooks/stripe).*)'],
}
