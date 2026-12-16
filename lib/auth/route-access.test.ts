import { describe, expect, it } from 'vitest'
import { adminAreaAllowed, isApiKeyPath, isPublicPath, matchesPrefix, seatRouteDecision } from './route-access'

describe('matchesPrefix', () => {
  it('matches whole segments only', () => {
    expect(matchesPrefix('/pay', ['/pay'])).toBe(true)
    expect(matchesPrefix('/pay/abc', ['/pay'])).toBe(true)
    expect(matchesPrefix('/payroll', ['/pay'])).toBe(false)
    expect(matchesPrefix('/proposals', ['/proposal'])).toBe(false)
    expect(matchesPrefix('/contracts', ['/contract'])).toBe(false)
  })
})

describe('isPublicPath', () => {
  it('opens client token pages and their APIs', () => {
    for (const p of ['/pay/tok', '/proposal/tok', '/contract/tok', '/api/contract/tok/sign', '/direct-debit/tok', '/api/pay/tok/checkout', '/api/proposal/tok/accept', '/api/rfi-link/tok']) {
      expect(isPublicPath(p), p).toBe(true)
    }
  })

  it('keeps crons, MCP and signed webhooks reachable without a session', () => {
    // A 307 to /login here once silently stopped every cron and MCP call.
    for (const p of ['/api/cron/revolut-sync', '/api/cron/health', '/api/mcp', '/api/webhooks/revolut', '/api/webhooks/gocardless', '/api/webhooks/paypal', '/api/webhooks/resend', '/api/webhooks/waha', '/api/webhooks/linkedin', '/api/webhooks/github', '/api/webhooks/product-enquiry']) {
      expect(isPublicPath(p), p).toBe(true)
    }
  })

  it('never opens money pages or OS-only APIs', () => {
    for (const p of ['/books', '/invoices', '/invoices/123', '/api/invoices', '/api/quotes/1', '/api/books/journals', '/api/bank/rules', '/settings/team', '/payroll', '/proposals', '/contracts', '/contracts/123', '/api/contracts/123', '/api/rfi', '/api/webhooks/other']) {
      expect(isPublicPath(p), p).toBe(false)
    }
  })
})

describe('isApiKeyPath', () => {
  it('honours the Cowork key only on the routes Cowork calls', () => {
    expect(isApiKeyPath('/api/cowork/tasks')).toBe(true)
    expect(isApiKeyPath('/api/mcp')).toBe(true)
    expect(isApiKeyPath('/api/invoices/123')).toBe(true)
  })

  it('does not open Books, banking, team or settings to the key', () => {
    for (const p of ['/api/books/journals', '/api/bank/rules', '/api/expenses', '/api/settings', '/api/people', '/api/invoicesx', '/invoices']) {
      expect(isApiKeyPath(p), p).toBe(false)
    }
  })
})

describe('seatRouteDecision (Sales Lead and Team member)', () => {
  it('lets a seat use its own pages, mailbox and Google connection', () => {
    for (const p of ['/sales/dashboard', '/sales/queue', '/api/sales/calls', '/api/gmail/send', '/api/inbox/threads', '/api/auth/google', '/api/push/subscribe', '/logout']) {
      expect(seatRouteDecision(p), p).toBe('allow')
    }
  })

  it('sends a seat home from / and /login', () => {
    expect(seatRouteDecision('/')).toBe('redirect-home')
    expect(seatRouteDecision('/login')).toBe('redirect-home')
  })

  it('keeps a seat out of every finance and owner page', () => {
    for (const p of ['/books', '/books/vat', '/invoices', '/quotes', '/expenses', '/bank', '/payroll', '/settings/team', '/settings/health', '/build', '/personal', '/personal/accounts', '/personal/transactions', '/engagements', '/dashboard', '/admin']) {
      expect(seatRouteDecision(p), p).toBe('redirect-home')
    }
  })

  it('403s a seat on OS APIs instead of redirecting', () => {
    for (const p of ['/api/invoices', '/api/books/journals', '/api/bank/rules', '/api/expenses', '/api/contacts', '/api/people', '/api/retainers/1', '/api/personal/banks/callback']) {
      expect(seatRouteDecision(p), p).toBe('forbidden')
    }
  })

  it('still lets a seat open public client pages', () => {
    expect(seatRouteDecision('/pay/tok')).toBe('allow')
    expect(seatRouteDecision('/privacy')).toBe('allow')
  })
})

describe('adminAreaAllowed', () => {
  it('limits /admin to owner and admin', () => {
    expect(adminAreaAllowed('/admin/users', 'owner')).toBe(true)
    expect(adminAreaAllowed('/admin', 'admin')).toBe(true)
    expect(adminAreaAllowed('/admin', 'employee')).toBe(false)
    expect(adminAreaAllowed('/admin/x', 'sales')).toBe(false)
    expect(adminAreaAllowed('/admin', undefined)).toBe(false)
    expect(adminAreaAllowed('/administer', 'employee')).toBe(true)
    expect(adminAreaAllowed('/books', 'employee')).toBe(true)
  })
})
