import type { RfiItemOptions, RfiItemType, RfiShowIf } from '@/lib/rfi/types'

/**
 * The RFI master library and the three starter presets. Source of truth for
 * supabase/migrations/20261202100100_rfi_seed.sql, which is generated from this
 * file by `npm run rfi:seed-sql`. Edit here, regenerate, never hand-edit the SQL.
 *
 * Preset columns: R = on and required, O = on and optional, - = off.
 * Columns are A (new website), B (rebuild), C (minimal quick start).
 *
 * UK English. No em dashes.
 */

export type PresetFlag = 'R' | 'O' | '-'

export interface SeedItem {
  key: string
  label: string
  type: RfiItemType
  help?: string
  example?: string
  options?: RfiItemOptions
  show_if?: RfiShowIf
  presets: [PresetFlag, PresetFlag, PresetFlag]
}

export interface SeedSection {
  key: string
  title: string
  description?: string
  items: SeedItem[]
}

export const SEED_PRESETS = [
  {
    key: 'new_website',
    name: 'New website, no existing site',
    description: 'Everything a small business needs to send for a first website.',
    is_default: true,
  },
  {
    key: 'website_rebuild',
    name: 'Website rebuild, existing site',
    description: 'For replacing a site that is already live. Adds the current site and SEO questions.',
    is_default: false,
  },
  {
    key: 'minimal_quick_start',
    name: 'Minimal quick start',
    description: 'The handful of answers needed to get going, nothing more.',
    is_default: false,
  },
] as const

const choices = (...values: string[]): RfiItemOptions => ({ choices: values })

export const SEED_SECTIONS: SeedSection[] = [
  {
    key: 'about_business',
    title: 'About your business',
    items: [
      { key: 'legal_name', label: 'Legal business name', type: 'text', help: 'The name registered with Companies House, or your own name if you are a sole trader.', presets: ['R', 'R', 'R'] },
      { key: 'trading_name', label: 'Trading name', type: 'text', help: 'The name customers know you by, if it is different.', presets: ['R', 'R', 'O'] },
      { key: 'company_number', label: 'Company number', type: 'text', help: '8 digits, shown on Companies House. Leave blank if you are a sole trader.', presets: ['O', 'O', '-'] },
      { key: 'vat_number', label: 'VAT number', type: 'text', help: 'Only if you are VAT registered. It usually goes in the footer of your site.', presets: ['O', 'O', '-'] },
      { key: 'business_description', label: 'What does your business do?', type: 'longtext', help: 'A few sentences in your own words, as if you were telling a new customer.', presets: ['R', 'R', 'R'] },
      { key: 'ideal_customers', label: 'Who are your customers?', type: 'longtext', help: 'For example homeowners, landlords or local businesses. Who would you most like more of?', presets: ['R', 'R', 'O'] },
      { key: 'why_choose_you', label: 'Why do customers choose you?', type: 'longtext', help: 'What do you do better than the others near you?', presets: ['R', 'R', '-'] },
      { key: 'area_covered', label: 'Where do you work?', type: 'longtext', help: 'Towns, postcodes or a distance, for example 20 miles around Brentwood.', presets: ['R', 'R', 'O'] },
      { key: 'contact_phone', label: 'Business phone number', type: 'phone', help: 'The number customers should ring.', presets: ['R', 'R', 'R'] },
      { key: 'contact_email', label: 'Business email address', type: 'email', help: 'The address enquiries should go to.', presets: ['R', 'R', 'R'] },
      { key: 'business_address', label: 'Business address', type: 'address', help: 'Tell us if you would rather it was not shown on the website.', presets: ['O', 'O', '-'] },
      { key: 'opening_hours', label: 'Opening hours', type: 'longtext', help: 'Include any out of hours or emergency call-outs.', presets: ['O', 'O', '-'] },
      { key: 'social_links', label: 'Social media pages', type: 'list', options: { item_type: 'url' }, help: 'Facebook, Instagram, LinkedIn, TikTok, anything you actively use.', presets: ['O', 'O', '-'] },
      { key: 'inspiration_sites', label: 'Websites you like the look of', type: 'list', options: { item_type: 'url', with_note: true }, help: 'Any website in any industry. Tell us what you like about it.', presets: ['O', 'O', '-'] },
      { key: 'competitors', label: 'Businesses like yours near you', type: 'list', help: 'Three to five is plenty.', presets: ['O', 'O', '-'] },
    ],
  },
  {
    key: 'goals',
    title: 'What the website needs to do',
    items: [
      { key: 'site_goal', label: 'What is the main thing you want the website to do?', type: 'choice', options: choices('Get phone calls', 'Get quote requests', 'Take bookings', 'Sell online', 'Show our work', 'Other'), help: 'Pick the one that matters most.', presets: ['R', 'R', 'R'] },
      { key: 'why_now', label: 'Why now?', type: 'choice', options: choices('We have never had a website', 'Our old one is out of date', 'We have rebranded', 'Other'), presets: ['O', 'O', '-'] },
      { key: 'features_needed', label: 'Which features do you need?', type: 'multichoice', options: choices('Contact form', 'Online booking', 'Take payments', 'Online shop', 'Quote calculator', 'Photo gallery', 'Blog or news', 'Customer login area', 'Customer reviews', 'Map', 'Live chat', 'Other'), help: 'Tick everything you think you need. We can talk it through.', presets: ['R', 'R', 'O'] },
      { key: 'pages_wanted', label: 'Which pages do you expect?', type: 'multichoice', options: choices('Home', 'Services', 'About', 'Contact', 'FAQs', 'Gallery', 'Reviews', 'Blog', 'Pricing', 'Areas we cover', 'Other'), presets: ['R', 'R', 'O'] },
      { key: 'budget_range', label: 'Budget range', type: 'choice', options: choices('Under £1,000', '£1,000 to £2,500', '£2,500 to £5,000', '£5,000 to £10,000', 'Over £10,000', 'Not sure yet'), presets: ['O', 'O', '-'] },
      { key: 'launch_date', label: 'When would you like it live?', type: 'date', options: { allow_no_date: true }, help: 'Pick a date, or tick "No fixed date".', presets: ['O', 'O', 'O'] },
      { key: 'success_measures', label: 'What would success look like?', type: 'longtext', help: 'For example "10 more enquiries a month".', presets: ['O', 'O', '-'] },
    ],
  },
  {
    key: 'brand',
    title: 'Your brand and look',
    items: [
      { key: 'has_logo', label: 'Do you have a logo?', type: 'yesno', presets: ['R', 'R', 'O'] },
      { key: 'logo_files', label: 'Upload your logo', type: 'files', help: 'Best formats are SVG, AI, EPS or PDF. A PNG is fine too.', show_if: { item: 'has_logo', op: 'eq', value: true }, presets: ['R', 'R', 'O'] },
      { key: 'logo_design_needed', label: 'Would you like us to create a simple logo?', type: 'yesno', show_if: { item: 'has_logo', op: 'eq', value: false }, presets: ['O', '-', '-'] },
      { key: 'brand_colours', label: 'Brand colours', type: 'colours', help: 'Pick them or type colour codes. Not sure? Press "Not sure".', presets: ['O', 'O', '-'] },
      { key: 'brand_fonts', label: 'Brand fonts', type: 'text', help: 'Leave blank if you do not know.', presets: ['O', 'O', '-'] },
      { key: 'brand_guidelines', label: 'Brand guidelines', type: 'file', help: 'If you were given a brand document, upload it here.', presets: ['O', 'O', '-'] },
      { key: 'tone_of_voice', label: 'How should the website sound?', type: 'choice', options: choices('Friendly and local', 'Professional and corporate', 'Premium', 'Straight-talking', 'Not sure'), presets: ['O', 'O', '-'] },
    ],
  },
  {
    key: 'content',
    title: 'Words, photos and proof',
    items: [
      { key: 'copy_owner', label: 'Who will write the text for the pages?', type: 'choice', options: choices('I will write it', 'Please write it for me', 'A mix of both'), presets: ['R', 'R', 'O'] },
      { key: 'copy_files', label: 'Upload any text you already have', type: 'files', help: 'Brochures, old leaflets, anything useful.', show_if: { item: 'copy_owner', op: 'neq', value: 'Please write it for me' }, presets: ['O', 'O', '-'] },
      { key: 'service_list', label: 'List your services', type: 'list', help: 'One per line, with a sentence on each if you can.', presets: ['R', 'R', 'O'] },
      { key: 'photos_work', label: 'Photos of your work', type: 'files', help: 'Photos taken on your phone are fine. Before and after shots are great.', presets: ['R', 'R', 'O'] },
      { key: 'photos_team', label: 'Photos of you and your team', type: 'files', help: 'Real photos build trust far better than stock images.', presets: ['O', 'O', '-'] },
      { key: 'photos_premises', label: 'Photos of your premises or vehicles', type: 'files', help: 'Shopfront, workshop, branded van.', presets: ['O', 'O', '-'] },
      { key: 'videos', label: 'Videos', type: 'files', help: 'Short clips of your work, or a link if it is on YouTube.', presets: ['O', 'O', '-'] },
      { key: 'testimonials', label: 'Customer reviews and testimonials', type: 'longtext', help: 'Paste them in. Please make sure the customer is happy for us to use them.', presets: ['O', 'O', '-'] },
      { key: 'accreditations', label: 'Accreditations and memberships', type: 'files', help: 'For example Gas Safe, NICEIC, FSB or trade bodies. Upload the logos if you have them.', presets: ['O', 'O', '-'] },
      { key: 'case_studies', label: 'Example jobs or case studies', type: 'longtext', help: 'A couple of jobs you are proud of, with a few lines on each.', presets: ['O', 'O', '-'] },
      { key: 'pricing_display', label: 'Should the website show prices?', type: 'choice', options: choices('Show prices', 'Show "from" prices', 'Ask for a quote only'), presets: ['O', 'O', '-'] },
      { key: 'faqs', label: 'Questions customers often ask', type: 'list', help: 'Add the questions and, if you can, the answers.', presets: ['O', 'O', '-'] },
    ],
  },
  {
    key: 'domain_email',
    title: 'Domain, email and Google',
    items: [
      { key: 'has_domain', label: 'Do you own a website address (domain)?', type: 'yesno', help: 'For example yourbusiness.co.uk.', presets: ['R', 'R', 'R'] },
      { key: 'domain_name', label: 'Which address do you want or own?', type: 'text', help: 'If you do not have one, tell us what you would like.', example: 'yourbusiness.co.uk', presets: ['R', 'R', 'R'] },
      { key: 'domain_holder', label: 'Where is it registered and in whose name?', type: 'text', help: 'The company it is with and the name on the account.', example: 'GoDaddy, in my name', show_if: { item: 'has_domain', op: 'eq', value: true }, presets: ['O', 'R', '-'] },
      { key: 'domain_access', label: 'Domain access', type: 'access', help: 'Tell us who holds the login. Do not type passwords.', show_if: { item: 'has_domain', op: 'eq', value: true }, presets: ['O', 'R', '-'] },
      { key: 'email_setup', label: 'What business email do you use?', type: 'choice', options: choices('Google Workspace', 'Microsoft 365', 'Email from my hosting', 'None yet', 'Not sure'), presets: ['R', 'R', 'O'] },
      { key: 'email_access', label: 'Email admin access', type: 'access', help: 'Tell us who manages your email accounts. Do not type passwords.', show_if: { item: 'email_setup', op: 'in', value: ['Google Workspace', 'Microsoft 365'] }, presets: ['O', 'O', '-'] },
      { key: 'gbp', label: 'Do you have a Google Business Profile?', type: 'choice', options: { choices: ['Yes', 'No', 'Not sure'], detail_on: ['Yes'], detail_label: 'Add the link if you have it' }, help: 'This is how you appear on Google Maps.', presets: ['O', 'O', '-'] },
    ],
  },
  {
    key: 'existing_site',
    title: 'Your current website',
    items: [
      { key: 'current_url', label: 'Current website address', type: 'url', presets: ['-', 'R', '-'] },
      { key: 'current_hosting', label: 'Who built it and where is it hosted?', type: 'text', presets: ['-', 'R', '-'] },
      { key: 'current_site_access', label: 'Access to the current site', type: 'access', help: 'Do not type passwords.', presets: ['-', 'R', '-'] },
      { key: 'pages_to_keep', label: 'Pages or content to keep', type: 'longtext', presets: ['-', 'O', '-'] },
      { key: 'current_analytics', label: 'Do you use Google Analytics?', type: 'choice', options: choices('Yes', 'No', 'Not sure'), presets: ['-', 'O', '-'] },
      { key: 'ranking_concerns', label: 'Anything that ranks well and must not be lost', type: 'longtext', presets: ['-', 'O', '-'] },
    ],
  },
  {
    key: 'seo',
    title: 'Being found online',
    items: [
      { key: 'target_services', label: 'Services you most want to be found for', type: 'list', presets: ['O', 'R', '-'] },
      { key: 'target_locations', label: 'Towns and areas you most want to be found in', type: 'list', presets: ['O', 'R', '-'] },
      { key: 'search_terms', label: 'What would customers type into Google to find you?', type: 'longtext', presets: ['O', 'O', '-'] },
      { key: 'analytics_access', label: 'Google Analytics or Search Console access', type: 'access', help: 'Do not type passwords.', presets: ['O', 'O', '-'] },
      { key: 'meta_access', label: 'Facebook or Instagram business access', type: 'access', help: 'Do not type passwords.', presets: ['-', 'O', '-'] },
    ],
  },
  {
    key: 'legal',
    title: 'Legal pages',
    items: [
      { key: 'privacy_policy', label: 'Privacy policy', type: 'choice', options: choices('I have one', 'Please create one for me', 'Not sure'), presets: ['O', 'O', '-'] },
      { key: 'terms', label: 'Terms and conditions', type: 'choice', options: choices('I have them', 'Please create them for me', 'Not sure'), presets: ['O', 'O', '-'] },
      { key: 'legal_files', label: 'Upload any legal documents you already have', type: 'files', presets: ['O', 'O', '-'] },
    ],
  },
  {
    key: 'integrations',
    title: 'Payments and tools',
    items: [
      { key: 'payment_provider', label: 'How do you take payments?', type: 'choice', options: choices('Stripe', 'PayPal', 'Square', 'SumUp', 'Other', 'None yet'), show_if: { item: 'features_needed', op: 'includes_any', value: ['Take payments', 'Online shop'] }, presets: ['O', 'O', '-'] },
      { key: 'other_tools', label: 'Other tools we should connect', type: 'list', help: 'For example booking, CRM or accounting software.', presets: ['O', 'O', '-'] },
    ],
  },
  {
    key: 'handover',
    title: 'Ownership and ongoing help',
    items: [
      { key: 'ownership', label: 'Who should own the domain, hosting and website at handover?', type: 'choice', options: choices('My business', 'Trailhead hosts it for me', 'Not sure'), presets: ['R', 'R', '-'] },
      { key: 'maintenance', label: 'Who will keep it up to date?', type: 'choice', options: choices('I will update it myself', 'Trailhead updates it', 'A monthly care plan', 'Not sure'), presets: ['O', 'O', '-'] },
    ],
  },
  {
    key: 'people',
    title: 'People and timing',
    items: [
      { key: 'approver', label: 'Who signs off the website?', type: 'contact', help: 'One person who can say "yes, that is approved".', presets: ['R', 'R', 'R'] },
      { key: 'other_stakeholders', label: 'Anyone else who needs a say?', type: 'list', help: 'Partner, manager, staff member.', presets: ['O', 'O', '-'] },
      { key: 'review_turnaround', label: 'How quickly can you review each draft?', type: 'choice', options: choices('Within a day', '2 to 3 days', 'Up to a week'), presets: ['R', 'R', 'O'] },
      { key: 'content_owner', label: 'Who will gather the photos and text?', type: 'contact', presets: ['O', 'O', '-'] },
      { key: 'anything_else', label: 'Anything else we should know?', type: 'longtext', presets: ['O', 'O', 'O'] },
    ],
  },
]
