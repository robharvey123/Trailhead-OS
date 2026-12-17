// Which paths need a session, which accept the Cowork API key, and where a
// seat (Sales Lead or Team member) may go. Pure, so middleware.ts stays thin
// and every rule here is unit tested (route-access.test.ts). Edge-safe: no
// Node imports.

export const publicRoutes = [
  '/',
  '/login',
  '/auth/callback',
  '/discovery',
  '/privacy',
  '/terms',
  '/contact',
  '/unsubscribe',
  '/unsubscribed',
  '/paid',
]
// Matched by whole segment (=== prefix or prefix + '/'), so '/proposal' opens
// '/proposal/<token>' but never '/proposals' or anything under '/quotes'.
export const publicRoutePrefixes = ['/book', '/report', '/proposal', '/contract', '/pay', '/direct-debit', '/auth/claim', '/auth/confirm', '/auth/accept', '/auth/forgot']

// Seats (profiles.role = 'sales' Sales Lead, or 'team' Team member) are deny-by-default: it may reach
// only these prefixes (plus the public routes above). Everything else redirects
// to its dashboard, or 403s for /api. RLS is the real control; this keeps the
// seat off the 30-odd service-role API routes and every finance page.
// /api/gmail and /api/inbox run in the seat's own mailbox (withMailbox) under RLS;
// /api/auth/google lets a seat connect their own Google account.
// /api/push stores the seat's own browser subscription (RLS: user_id = auth.uid()).
export const SALES_ALLOWED_PREFIXES = ['/sales', '/api/sales', '/auth', '/logout', '/api/gmail', '/api/inbox', '/api/auth/google', '/api/push']
export const SALES_HOME = '/sales/dashboard'
// /api/cron/* is invoked by Vercel Cron with no session cookie, so the middleware
// must not redirect it to /login (that 307 silently blocked every cron since the
// middleware shipped). Each cron route enforces its own CRON_SECRET check.
// /api/mcp is the MCP server, bearer-token authed in the route (same COWORK_API_KEY
// as /api/cowork). It must be public to middleware or the 307-to-login breaks every
// MCP call, exactly like the cron regression noted above.
// /api/webhooks/engineer-os is HMAC-verified in the route (ENGINEER_OS_LEAD_WEBHOOK_SECRET).
// /api/webhooks/product-enquiry is HMAC-verified in the route (PRODUCT_ENQUIRY_SECRET_<PRODUCT>).
// /api/webhooks/revolut is HMAC-verified in the route (Revolut-Signature).
// /api/webhooks/gocardless is HMAC-verified in the route (Webhook-Signature).
// /api/webhooks/waha is HMAC-verified in the route (X-Webhook-Hmac, WAHA_WEBHOOK_SECRET).
// /api/webhooks/linkedin checks the bridge token (sha256 on messaging_accounts) in the route.
// /api/webhooks/paypal is verified with PayPal's verify-webhook-signature API in the route.
// /api/webhooks/github is HMAC-verified in the route (X-Hub-Signature-256, GITHUB_WEBHOOK_SECRET).
// /api/direct-debit/* is the client Direct Debit setup page's API, gated by the retainer token.
// /api/webhooks/resend is Svix-signature-verified in the route (RESEND_WEBHOOK_SECRET);
// /api/outreach/unsubscribe is public by design (List-Unsubscribe one-click). Both
// must be public to middleware or the 307-to-login makes Resend record every event
// as failed, the same regression the cron/MCP comment above describes.
// /api/proposal/* is the client proposal page's API (accept, decline, question,
// pdf). Each handler re-checks the 256-bit token itself; nothing under
// /api/quotes is public.
// /api/pay/* is the client invoice page's API (card checkout, pdf). Each handler
// looks the 256-bit token up before touching anything; /api/invoices is OS-only.
// /api/rfi-link/* is the client information request page's API. Each handler
// hashes the token and checks it before touching anything; /api/rfi is OS-only.
// /api/t/o/<token> is the email open pixel, fetched by recipients' mail clients.
// It always answers the same GIF and only records against a matching token.
export const publicApiPrefixes = ['/api/proposal', '/api/contract', '/api/pay', '/api/rfi-link', '/api/enquiries', '/api/contact', '/api/calendar/ical', '/api/cowork', '/api/cron', '/api/mcp', '/api/webhooks/resend', '/api/webhooks/engineer-os', '/api/webhooks/product-enquiry', '/api/webhooks/revolut', '/api/webhooks/gocardless', '/api/webhooks/paypal', '/api/webhooks/waha', '/api/webhooks/linkedin', '/api/webhooks/github', '/api/direct-debit', '/api/outreach/unsubscribe', '/api/t']
// The COWORK_API_KEY bearer bypass is honoured only under these prefixes (matched
// by whole segment). It used to apply to every /api route, and getApiKeyAuth()
// hands back the service-role client, so one leaked key opened every route with
// RLS bypassed. These are the routes Cowork, the MCP server and the repo's
// acceptance scripts actually call with the key.
export const API_KEY_PREFIXES = [
  '/api/cowork',
  '/api/mcp',
  '/api/invoices',
  '/api/contacts',
  '/api/os/tasks',
  '/api/tasks/reorder',
  '/api/enquiries',
  '/api/calendar',
]
/** Whole-segment prefix match: '/pay' matches '/pay' and '/pay/x', never '/payroll'. */
export function matchesPrefix(pathname: string, prefixes: readonly string[]): boolean {
  return prefixes.some((route) => pathname === route || pathname.startsWith(`${route}/`))
}

/** Reachable without a session. */
export function isPublicPath(pathname: string): boolean {
  return publicRoutes.includes(pathname) || matchesPrefix(pathname, publicRoutePrefixes) || matchesPrefix(pathname, publicApiPrefixes)
}

/** Routes where a valid COWORK_API_KEY bearer stands in for a session. */
export function isApiKeyPath(pathname: string): boolean {
  return pathname.startsWith('/api/') && matchesPrefix(pathname, API_KEY_PREFIXES)
}

export type SeatDecision = 'allow' | 'redirect-home' | 'forbidden'

/**
 * Seats are deny-by-default. '/' and '/login' are public but send a seat to
 * its dashboard; anything outside the allowed prefixes and the public routes
 * redirects (pages) or 403s (API).
 */
export function seatRouteDecision(pathname: string): SeatDecision {
  const allowed = matchesPrefix(pathname, SALES_ALLOWED_PREFIXES)
  if (pathname === '/' || pathname === '/login' || (!allowed && !isPublicPath(pathname))) {
    return pathname.startsWith('/api/') ? 'forbidden' : 'redirect-home'
  }
  return 'allow'
}

export const isSeatRoleName = (role: string | null | undefined) => role === 'sales' || role === 'team'

/** /admin is owner and admin only. */
export function adminAreaAllowed(pathname: string, role: string | null | undefined): boolean {
  if (pathname !== '/admin' && !pathname.startsWith('/admin/')) return true
  return role === 'owner' || role === 'admin'
}
