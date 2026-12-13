import type { ContractClause, ContractKind, ContractTemplateContent } from './types'

/**
 * The starting wording for the three service agreements. Seeded into
 * contract_templates by the migration (scripts/contracts-seed-sql.ts prints
 * the SQL) and used by "Reset to default wording" in Settings, Contracts.
 *
 * Written for business clients in England and Wales, in plain English. Rob
 * edits the live copy in Settings. Have a solicitor review the templates
 * before the first one is signed.
 *
 * Variables in {{double braces}} are filled by lib/contracts/render.ts.
 */

export interface DefaultTemplate extends ContractTemplateContent {
  slug: string
  name: string
  kind: ContractKind
  description: string
  sort_order: number
}

const c = (id: string, heading: string, body: string): ContractClause => ({ id, heading, body: body.trim() })

// ---------------------------------------------------------------------------
// Shared clauses
// ---------------------------------------------------------------------------

const definitions = (extra: string) =>
  c(
    'definitions',
    'Definitions',
    `In this Agreement: "Agreement" means these terms, the Schedules and the Proposal; "Proposal" means proposal {{reference}} accepted by the Client, where there is one; "Services" means the services described in Schedule 1; "Fees" means the charges in Schedule 1; "Client Materials" means content, data, logos, accounts and other materials the Client provides; "Client Data" means personal data the Provider processes for the Client under this Agreement; "Start Date" means {{start_date}}; "Working Day" means Monday to Friday, excluding bank holidays in England; and "Working Hours" means 9am to 5:30pm UK time on a Working Day.${extra ? ` ${extra}` : ''}

If the Proposal and these terms conflict, these terms win, except for the description of the Services and the Fees, where the Proposal and Schedule 1 win.

Headings are for convenience only. "Including" means "including without limitation". A reference to legislation includes it as amended or replaced.`
  )

const term = c('term', 'Term', `{{term_sentence}}`)

const fees = (ddLine: string) =>
  c(
    'fees',
    'Fees and payment',
    `The Client will pay the Fees set out in Schedule 1. In summary: one-off Fees, {{one_off_fee}}; monthly Fees, {{monthly_fee}}.

${ddLine}

Invoices not collected by Direct Debit are payable within {{payment_days}} of the invoice date by bank transfer to the account shown on the invoice.

All Fees are exclusive of VAT, which the Client will pay at the applicable rate where the Provider is registered for VAT.

If an amount is overdue, the Provider may charge interest and compensation under the Late Payment of Commercial Debts (Interest) Act 1998. If an amount remains unpaid 14 days after its due date, the Provider may suspend the Services on 7 days' written notice until it is paid.

The Provider may change the monthly Fees once in any 12 month period by giving at least 30 days' written notice. If the Client does not accept the change it may end this Agreement by written notice before the change takes effect, and the Initial Term (if any) will not apply to that notice.

Work the Client asks for that is outside the Services will be quoted and agreed in writing before it starts.`
  )

const ddStandard =
  'Monthly Fees are collected by Direct Debit through GoCardless on the billing date each month, in advance. The Client will set up and keep in place a Direct Debit mandate for that purpose. The Provider will send an invoice at least 3 Working Days before each collection.'

const clientDuties = (extra: string) =>
  c(
    'client-responsibilities',
    'Client responsibilities',
    `The Client will provide the Client Materials, information, approvals and access the Provider reasonably needs, in good time, and make sure they are accurate.

The Client is responsible for the Client Materials and confirms it has the rights needed for the Provider to use them for the Services, and that they are lawful and do not infringe anyone's rights.

The Client will keep its own login details secure and tell the Provider promptly if it suspects unauthorised access.

${extra}

The Provider is not responsible for any delay or failure caused by the Client not meeting its responsibilities, and may charge for extra time this reasonably causes at its standard rates, after telling the Client.`
  )

const ip = (deliverables: string) =>
  c(
    'intellectual-property',
    'Intellectual property',
    `The Client keeps all rights in the Client Materials and grants the Provider a non-exclusive licence to use them for the purpose of providing the Services.

${deliverables}

The Provider keeps all rights in its own tools, code libraries, templates, methods and know-how, whether created before or during this Agreement ("Provider Materials"). Where Provider Materials form part of a deliverable, the Provider grants the Client a non-exclusive, perpetual, royalty-free licence to use them as part of that deliverable.

Third-party software, plugins, fonts, images and services are licensed on their owners' terms. The Provider will tell the Client where a third-party licence needs to be held in the Client's name.`
  )

const confidentiality = c(
  'confidentiality',
  'Confidentiality',
  `Each party will keep the other's confidential information confidential, use it only to perform or receive the Services, and share it only with its staff, contractors and advisers who need to know it and are bound by equivalent duties.

This does not apply to information that is or becomes public other than through a breach of this clause, that the receiving party already had or develops independently, or that must be disclosed by law or a regulator (in which case the disclosing party will give the other as much notice as the law allows).

These duties continue for 5 years after this Agreement ends.`
)

const dataProtection = c(
  'data-protection',
  'Data protection',
  `Each party will comply with the UK GDPR and the Data Protection Act 2018 ("Data Protection Law").

Where the Provider processes Client Data for the Client, the Client is the controller, the Provider is the processor, and Schedule 2 applies. Each party is a separate controller of the business contact details it holds about the other's staff.

Schedule 2 also describes the systems the Provider uses and how data is stored and protected.`
)

const liability = c(
  'liability',
  'Limitation of liability',
  `Nothing in this Agreement limits or excludes liability for death or personal injury caused by negligence, for fraud or fraudulent misrepresentation, or for anything else that cannot be limited or excluded by law.

Subject to that, neither party is liable to the other, whether in contract, tort (including negligence) or otherwise, for: loss of profits, revenue, sales or business; loss of anticipated savings; loss of goodwill or reputation; or any indirect or consequential loss.

Subject to the first paragraph of this clause, each party's total liability arising out of or in connection with this Agreement is limited to {{liability_cap}}. This cap does not apply to the Client's obligation to pay the Fees.

Where the Client's data is lost or damaged, the Provider's sole obligation is to use reasonable efforts to restore it from the latest backup the Provider holds, where the Services include backups.

The Client acknowledges that the Fees reflect this allocation of risk.`
)

const termination = (handover: string) =>
  c(
    'termination',
    'Termination',
    `Either party may end this Agreement immediately by written notice if the other: commits a material breach that cannot be remedied, or that is not remedied within 14 days of a written request to do so; or becomes insolvent, enters administration, liquidation or any arrangement with its creditors, or stops trading.

The Provider may end this Agreement on written notice if any Fees remain unpaid 30 days after their due date.

When this Agreement ends: the Client will pay all Fees due up to the date it ends, and any monthly Fees for the remainder of the Initial Term (if the Client ends it early other than for the Provider's breach); and each party will return or delete the other's confidential information, except where it must be kept by law.

${handover}

Clauses that by their nature should continue after this Agreement ends will do so, including confidentiality, intellectual property, limitation of liability, data protection and governing law.`
  )

const forceMajeure = c(
  'force-majeure',
  'Events outside our control',
  `Neither party is liable for any delay or failure caused by events beyond its reasonable control, including failure of a third-party hosting, network or power provider, cyber attack despite reasonable precautions, fire, flood, pandemic, war, strikes (other than of its own staff) or government action. The affected party will tell the other promptly and use reasonable efforts to limit the effect.

If such an event prevents performance for more than 30 days, either party may end this Agreement by written notice.`
)

const general = c(
  'general',
  'General',
  `Entire agreement. This Agreement is the whole agreement between the parties about its subject and replaces any earlier discussions. Each party confirms it has not relied on anything not set out in it.

Changes. A change to this Agreement only takes effect if agreed in writing by both parties. Email is enough.

Notices. Notices must be in writing and sent by email to the addresses on this Agreement (or any address a party later gives). An email notice is received at the time it is sent if during Working Hours, otherwise at the start of the next Working Day.

Assignment and subcontracting. Neither party may assign or transfer this Agreement without the other's written consent, not to be unreasonably withheld. The Provider may use subcontractors and suppliers, and stays responsible for their work.

Relationship. The parties are independent contractors. Nothing in this Agreement creates a partnership, joint venture, agency or employment.

Third parties. No one other than the parties has any right to enforce this Agreement under the Contracts (Rights of Third Parties) Act 1999.

Waiver and severance. A delay in enforcing a right is not a waiver of it. If any part of this Agreement is found invalid, the rest stays in force.

Electronic signature. This Agreement may be signed electronically, and an electronic signature has the same effect as a handwritten one. The parties may sign separately.`
)

const law = c(
  'law',
  'Governing law and jurisdiction',
  `This Agreement and any dispute or claim (including non-contractual disputes or claims) arising out of or in connection with it are governed by the law of England and Wales.

The courts of England and Wales have exclusive jurisdiction. Before starting proceedings, the parties will try in good faith to settle any dispute by discussion between senior representatives for at least 14 days, except where urgent relief is needed.`
)

// ---------------------------------------------------------------------------
// Schedule 2: data processing and the stack
// ---------------------------------------------------------------------------

const systemsBody = (hosting: string) => `The Provider runs its business on the following systems. Each is a sub-processor where it handles Client Data. The Client gives general authorisation for these, and the Provider will give at least 14 days' notice by email before adding or replacing a sub-processor that handles Client Data, during which the Client may object on reasonable data protection grounds.

- Trailhead OS, the Provider's own business system, built with Next.js and hosted on Vercel, with server functions running in London (Vercel region lhr1). It holds client records, proposals, contracts, invoices, project and support records.
- Supabase (database and file storage), hosted in London (AWS eu-west-2). Data is encrypted at rest (AES-256) and in transit (TLS 1.2 or higher), and access is restricted by row-level security so only authorised Provider staff can read it.
- Google Workspace (email, calendar and Google Drive) for correspondence and document storage, in a shared drive limited to Provider staff.
- Resend for sending system emails such as invoices, reminders and signed documents.
- GoCardless for Direct Debit, Revolut Business for banking and card payments, PayPal and Stripe where the Client chooses to pay that way. The Provider never sees or stores full card numbers. Bank details for Direct Debit are held by GoCardless.
- AI services (Anthropic and OpenAI) to help draft documents and summarise notes, and Deepgram to transcribe calls only where the Client has agreed to a call being recorded. These are used through business API terms under which customer data is not used to train their models.
${hosting}

Some of these providers are based in, or may access data from, the United States or other countries outside the UK. Where Client Data leaves the UK, the Provider relies on UK adequacy regulations (including the UK Extension to the EU-US Data Privacy Framework) or the UK International Data Transfer Agreement or Addendum, as Data Protection Law requires.`

const securityBody = `The Provider applies technical and organisational measures appropriate to the risk, including:

- multi-factor authentication on all administrator accounts, and access limited to the staff who need it;
- encryption in transit (TLS) for every system above, and encryption at rest for the database, file storage and backups;
- secrets and API keys held in encrypted environment storage, never in code;
- daily automated database backups and a daily health check, with error alerting;
- activity logs on changes to client records, and an audit trail on signed documents;
- confidentiality duties on all staff and contractors; and
- keeping software and dependencies up to date with security fixes.

Retention. Contracts, invoices and accounting records are kept for 6 years after the end of the financial year they relate to, as UK tax and company law require. Other Client Data is returned or deleted within 30 days of this Agreement ending, unless the Client asks for it earlier or the law requires it to be kept.`

const processingTerms = (subject: string) => c(
  'data-processing',
  'Data processing',
  `Subject matter and duration: ${subject} for the duration of this Agreement and any handover period.

Nature and purpose: storing, hosting, analysing and transmitting Client Data only as needed to provide the Services.

Types of personal data: names, contact details, enquiry and order details, account and usage information, IP addresses and similar online identifiers, and any other personal data the Client or its users put into the systems the Provider runs for it.

Data subjects: the Client's customers, website visitors, enquirers, staff and suppliers.

When acting as processor the Provider will: process Client Data only on the Client's documented instructions (this Agreement being the instructions), unless the law requires otherwise; make sure anyone authorised to process it is under a duty of confidence; apply the security measures below; only engage sub-processors under a written contract with equivalent data protection terms, and remain liable for them; help the Client, taking into account the nature of the processing, to respond to requests from data subjects and to meet its obligations on security, breach notification, impact assessments and consultation with the Information Commissioner; tell the Client without undue delay, and in any case within 48 hours, after becoming aware of a personal data breach affecting Client Data, with the information the Client reasonably needs; at the Client's choice, delete or return Client Data at the end of the Services, unless the law requires it to be kept; and make available the information reasonably needed to show compliance with this Schedule, and allow for audits on reasonable notice, at the Client's cost and no more than once a year.

The Client confirms it has a lawful basis and has given any notices needed for the Provider to process Client Data under this Agreement.`
)

const stackSchedule = (hosting: string, subject: string): ContractClause[] => [
  processingTerms(subject),
  c('systems', 'Our systems and sub-processors', systemsBody(hosting)),
  c('security', 'How data is stored and secured', securityBody),
]

// ---------------------------------------------------------------------------
// The three templates
// ---------------------------------------------------------------------------

const hosting: DefaultTemplate = {
  slug: 'website-hosting',
  name: 'Website hosting',
  kind: 'hosting',
  description: 'Monthly managed hosting for a website the Provider built or took over. Rolling monthly by default.',
  sort_order: 1,
  title: 'Website Hosting Agreement',
  intro:
    'This Agreement is made between {{provider_name}} (the "Provider") and {{client_name}} (the "Client"). The Provider will host and look after the Client\'s website (the "Website") on the terms below.',
  defaults: { start_date: null, initial_term_months: 0, notice_days: 30, uptime_percent: 99.9, response_hours: 8, payment_days: 14, liability_months: 12 },
  clauses: [
    definitions('"Downtime" means a period in which the Website\'s home page cannot be loaded from the internet, as measured by the Provider\'s monitoring.'),
    c(
      'services',
      'The hosting services',
      `From the Start Date the Provider will host the Website and provide the Services set out in Schedule 1, which include:

- hosting the Website on managed cloud infrastructure, with a global content delivery network;
- an SSL certificate so the Website is served over HTTPS;
- applying platform, framework and dependency security updates;
- monitoring the Website's availability around the clock;
- keeping backups of the Website's code and content, and restoring from them when needed; and
- reasonable technical support by email or phone during Working Hours.

The Provider will perform the Services with reasonable skill and care and in line with good industry practice.

Changes to the Website's content or design, new pages or features, and work caused by changes the Client or a third party makes are not part of the hosting Services unless Schedule 1 says so. The Provider will quote for them separately.`
    ),
    c(
      'service-levels',
      'Availability and support',
      `The Provider aims for the Website to be available {{uptime}} of the time in each calendar month, excluding planned maintenance, emergency security work, and Downtime caused by the Client, the Client's other suppliers (including its domain registrar and email provider), or events outside the Provider's control.

The Provider will give at least 48 hours' notice of planned maintenance likely to cause Downtime, and will carry it out outside Working Hours where it reasonably can.

The Provider will respond to a support request within {{response_time}}. If the Website is down, the Provider will start work on it as soon as it becomes aware and keep the Client updated until it is resolved.

If availability falls below the target in two consecutive months for reasons within the Provider's control, the Client may end this Agreement on written notice without waiting for the end of any Initial Term. That is the Client's remedy for missed availability targets, without affecting its rights for any other breach.`
    ),
    c(
      'domains',
      'Domains, email and third-party services',
      `Where possible, the Website's domain name will be registered in the Client's name, and the Client owns it. If the Provider registers a domain on the Client's behalf, it does so as the Client's agent and will transfer it on request.

Unless Schedule 1 says so, the Services do not include email hosting, and the Provider is not responsible for third-party services the Website relies on, such as payment gateways, booking tools, maps or analytics, though it will help the Client to raise issues with those suppliers.`
    ),
    c(
      'acceptable-use',
      'Acceptable use',
      `The Client will not use the Website or the hosting to publish or store anything unlawful, defamatory, infringing, malicious or abusive, to send spam, or in a way that harms the hosting infrastructure or other users of it.

The Provider may suspend access to content, or to the Website, where it reasonably believes this clause has been broken or where needed to protect the security of the Website or the infrastructure. It will tell the Client promptly and restore access once the issue is resolved.`
    ),
    clientDuties('The Client will tell the Provider before it, or anyone working for it, makes changes to the Website\'s code, hosting settings or domain records.'),
    term,
    fees(ddStandard),
    ip(
      'Once the Client has paid for it in full, the Client owns the Website\'s design and code written specifically for it, subject to the Provider Materials licence below.'
    ),
    confidentiality,
    dataProtection,
    liability,
    termination(
      'When this Agreement ends for any reason other than the Client\'s non-payment, the Provider will, at the Client\'s request made within 30 days, give the Client a copy of the Website\'s code and content and reasonable help to move the Website and domain to a new host. Help beyond 2 hours is charged at the Provider\'s standard rate. After 30 days the Provider may delete the Website and its backups.'
    ),
    forceMajeure,
    general,
    law,
  ],
  schedules: stackSchedule(
    '- For the Website itself: Vercel hosts the Website and its content delivery network. If the Website collects form submissions, bookings or analytics, those are processed by the services named in Schedule 1 or agreed with the Client.',
    'hosting the Website and the data it collects (such as enquiry forms and analytics)'
  ),
}

const seo: DefaultTemplate = {
  slug: 'seo-retainer',
  name: 'SEO and maintenance retainer',
  kind: 'seo',
  description: 'Monthly SEO and website care. Defaults to a 6 month initial term, then rolling monthly.',
  sort_order: 2,
  title: 'SEO and Website Maintenance Agreement',
  intro:
    'This Agreement is made between {{provider_name}} (the "Provider") and {{client_name}} (the "Client"). The Provider will improve and maintain the visibility of the Client\'s website (the "Website") in search engines, and look after the Website, on the terms below.',
  defaults: { start_date: null, initial_term_months: 6, notice_days: 30, uptime_percent: 99.9, response_hours: 8, payment_days: 14, liability_months: 12 },
  clauses: [
    definitions('"Search Engines" means Google, Bing and other search and AI answer services.'),
    c(
      'services',
      'The services',
      `From the Start Date the Provider will provide the Services set out in Schedule 1 each month, which may include:

- technical SEO checks and fixes (site speed, indexing, structured data, broken links);
- keyword research and on-page optimisation of titles, descriptions, headings and content;
- content planning and writing, where Schedule 1 includes it;
- local search work, such as the Client's Google Business Profile, where relevant;
- routine website maintenance, updates and minor content changes; and
- a monthly report on rankings, traffic and the work done.

The Provider will perform the Services with reasonable skill and care and in line with good industry practice and the published guidelines of the major Search Engines. It will not use techniques that those guidelines prohibit.

Each month's hours or activities do not roll over to the next month unless the Provider agrees in writing.`
    ),
    c(
      'no-guarantee',
      'No guaranteed rankings',
      `Search Engines decide their own results and change how they rank pages without notice. The Provider does not guarantee any particular ranking, position, traffic level, number of enquiries or sales, and the Fees are not dependent on them.

The Provider is not responsible for changes in rankings caused by Search Engine updates, competitors, or changes to the Website made by anyone other than the Provider.`
    ),
    clientDuties(
      'The Client will give the Provider access to the Website, Google Search Console, Google Analytics, Google Business Profile and similar accounts as needed, and will review and approve content within 5 Working Days of it being sent. Content not commented on within that time may be treated as approved. Advertising spend and paid third-party tools are not included in the Fees unless Schedule 1 says so.'
    ),
    term,
    fees(ddStandard),
    ip(
      'Once the Client has paid for it, the Client owns the content and other deliverables created specifically for it under this Agreement, subject to the Provider Materials licence below. Reports may include data from third-party tools, which the Client may use internally.'
    ),
    confidentiality,
    dataProtection,
    liability,
    termination(
      'When this Agreement ends, the Provider will hand back or remove its access to the Client\'s accounts, and give the Client a copy of any content and reports created for it that the Client does not already hold.'
    ),
    forceMajeure,
    general,
    law,
  ],
  schedules: stackSchedule('', 'optimising and maintaining the Website and analysing its search and visitor data'),
}

const consulting: DefaultTemplate = {
  slug: 'consulting',
  name: 'Consulting',
  kind: 'consulting',
  description: 'Commercial and NGP consulting billed through Trailhead Holdings Ltd. Rolling monthly by default.',
  sort_order: 3,
  title: 'Consultancy Agreement',
  intro:
    'This Agreement is made between {{provider_name}}, a company registered in England and Wales with company number {{provider_number}} (the "Provider"), and {{client_name}} (the "Client"). The Provider will provide consultancy services to the Client on the terms below.',
  defaults: { start_date: null, initial_term_months: 0, notice_days: 30, uptime_percent: 99.9, response_hours: 8, payment_days: 14, liability_months: 12 },
  clauses: [
    definitions('"Consultant" means Rob Harvey or any other individual the Provider assigns to the Services with the Client\'s agreement.'),
    c(
      'services',
      'The services',
      `From the Start Date the Provider will provide the consultancy Services set out in Schedule 1, through the Consultant.

The Provider will perform the Services with reasonable skill and care, and will decide how, when and where the Services are carried out, while working to the Client's reasonable timetable and requirements.

The Client's decisions remain its own. The Provider's advice is commercial advice and is not legal, tax, financial or regulatory advice. The Client remains responsible for its own products, their regulatory compliance and its dealings with regulators, customers and suppliers.`
    ),
    c(
      'time-expenses',
      'Time and expenses',
      `Where Fees are based on time, the Provider will keep records of time spent and share them with the Client on request or with each invoice.

The Client will reimburse reasonable travel, accommodation and other expenses agreed in advance in writing, at cost, with receipts.`
    ),
    clientDuties('The Client will name a contact who can make decisions and give the Provider access to the people, information and premises it reasonably needs.'),
    term,
    fees(
      'Fees are invoiced monthly in arrears, or as Schedule 1 sets out. Where Schedule 1 includes a monthly retainer, it is collected by Direct Debit through GoCardless on the billing date each month and the Provider will send an invoice at least 3 Working Days before each collection.'
    ),
    c(
      'independence',
      'Independence and other clients',
      `The Provider is an independent contractor and is responsible for the tax, National Insurance and other obligations relating to the Consultant. The Provider will indemnify the Client against any liability for those obligations that arises because of the Provider's failure to meet them.

The Provider may work for other clients, including in the same sector, provided it keeps the Client's confidential information confidential and tells the Client promptly of any actual conflict of interest that would affect the Services.`
    ),
    ip(
      'Once the Client has paid for them, the Client owns the reports, plans and other written deliverables created specifically for it under this Agreement, subject to the Provider Materials licence below. The Provider may keep a copy for its records and may use general learning from the work, without any of the Client\'s confidential information.'
    ),
    confidentiality,
    dataProtection,
    liability,
    termination(
      'When this Agreement ends, the Provider will deliver any work in progress the Client has paid for, and both parties will return or delete the other\'s confidential information.'
    ),
    forceMajeure,
    general,
    law,
  ],
  schedules: stackSchedule('', 'providing consultancy services, including the Client\'s commercial contacts and customer information shared with the Provider'),
}

export const DEFAULT_TEMPLATES: DefaultTemplate[] = [hosting, seo, consulting]

export function defaultTemplate(slug: string): DefaultTemplate | null {
  return DEFAULT_TEMPLATES.find((t) => t.slug === slug) ?? null
}
