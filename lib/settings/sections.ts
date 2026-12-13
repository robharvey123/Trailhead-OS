/** The sections of Settings, in nav order. Each is its own page under /settings. */
export type SettingsSection = {
  slug: string
  label: string
  /** One line under the page title. */
  description: string
  group: 'Business' | 'Connections' | 'People' | 'You' | 'System'
  adminOnly: boolean
}

export const SETTINGS_SECTIONS: SettingsSection[] = [
  {
    slug: 'company',
    label: 'Company',
    description: 'Who you are on invoices, quotes and emails.',
    group: 'Business',
    adminOnly: true,
  },
  {
    slug: 'invoicing',
    label: 'Invoicing & quotes',
    description: 'Payment terms, how clients can pay, and pricing.',
    group: 'Business',
    adminOnly: true,
  },
  {
    slug: 'contracts',
    label: 'Contracts',
    description: 'Your signature, the solicitor review and the agreement templates clients sign.',
    group: 'Business',
    adminOnly: true,
  },
  {
    slug: 'banking',
    label: 'Banking',
    description: 'The bank details clients pay into, and the Revolut feed.',
    group: 'Business',
    adminOnly: true,
  },
  {
    slug: 'books',
    label: 'Books & tax',
    description: 'Financial year, lock date and VAT.',
    group: 'Business',
    adminOnly: true,
  },
  {
    slug: 'payroll',
    label: 'Payroll',
    description: 'Employer references HMRC uses for PAYE.',
    group: 'Business',
    adminOnly: true,
  },
  {
    slug: 'integrations',
    label: 'Integrations',
    description: 'Connected services and calendar feeds.',
    group: 'Connections',
    adminOnly: false,
  },
  {
    slug: 'team',
    label: 'Team',
    description: 'Who can sign in, what they can use, and which products they work on.',
    group: 'People',
    adminOnly: true,
  },
  {
    slug: 'account',
    label: 'Your account',
    description: 'Your name, sign-in and role.',
    group: 'You',
    adminOnly: false,
  },
  {
    slug: 'planner',
    label: 'Day planner',
    description: 'Your working day, lunch, the protected sales block and how long tasks take.',
    group: 'You',
    adminOnly: false,
  },
  {
    slug: 'booking',
    label: 'Booking page',
    description: 'The public link clients use to book a call with you, and the kinds of call on offer.',
    group: 'You',
    adminOnly: true,
  },
  {
    slug: 'notifications',
    label: 'Notifications',
    description: 'Which push alerts reach your phone and computer.',
    group: 'You',
    adminOnly: false,
  },
  {
    slug: 'rfi',
    label: 'RFI library',
    description: 'The questions and templates behind every information request.',
    group: 'System',
    adminOnly: true,
  },
  {
    slug: 'health',
    label: 'System health',
    description: 'Errors, cron jobs, backups and the daily health check.',
    group: 'System',
    adminOnly: true,
  },
  {
    slug: 'activity',
    label: 'Cowork activity',
    description: 'Changes Claude made through Cowork, with undo.',
    group: 'System',
    adminOnly: false,
  },
]

export const SETTINGS_GROUPS: SettingsSection['group'][] = ['Business', 'Connections', 'People', 'You', 'System']

export function settingsSection(slug: string): SettingsSection {
  const found = SETTINGS_SECTIONS.find((s) => s.slug === slug)
  if (!found) throw new Error(`Unknown settings section: ${slug}`)
  return found
}
