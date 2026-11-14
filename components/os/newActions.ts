/**
 * The eight things that can be created from anywhere in the OS. The top bar's
 * "New" menu and the command palette both read this list, so the two cannot
 * drift apart.
 *
 * Seven are links to the existing create form or route. Task and Deal are
 * modals on their list pages, so they link there with `?new=1` and the page
 * opens its form. Time entry has no route at all: it opens the log-time form
 * in place, on whatever page you are on.
 */
export interface NewAction {
  /** The thing being made, as the menu names it: "Invoice". */
  label: string
  /** Where the create form lives. Absent for the one that opens in place. */
  href?: string
  /** A word of context for the command palette's second line. */
  area: string
}

export const NEW_ACTIONS: NewAction[] = [
  { label: 'Task', href: '/tasks?new=1', area: 'Tasks' },
  { label: 'Time entry', area: 'Opens here' },
  { label: 'Contact', href: '/crm/contacts/new', area: 'Clients' },
  { label: 'Account', href: '/crm/accounts/new', area: 'Clients' },
  { label: 'Deal', href: '/deals?new=1', area: 'Pipeline' },
  { label: 'Quote', href: '/quotes/new', area: 'Money' },
  { label: 'Invoice', href: '/invoicing/new', area: 'Money' },
  { label: 'Expense', href: '/expenses/new', area: 'Money' },
]

/**
 * The log-time form is mounted once, in the top bar. Anything else that wants
 * to open it (the command palette) sends this event on `window`.
 */
const LOG_TIME_EVENT = 'trailhead:new-time-entry'

export function requestLogTime() {
  window.dispatchEvent(new Event(LOG_TIME_EVENT))
}

/** Subscribe to `requestLogTime`. Returns the unsubscribe function. */
export function onLogTimeRequested(handler: () => void) {
  window.addEventListener(LOG_TIME_EVENT, handler)
  return () => window.removeEventListener(LOG_TIME_EVENT, handler)
}
