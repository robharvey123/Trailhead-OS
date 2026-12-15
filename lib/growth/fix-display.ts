/**
 * Turns a queued SEO fix into plain English for /growth/fixes: what kind of
 * change it is, what it should do for the site, and the few numbers behind it
 * (searches a month, where we rank now, how hard it is). Pure, so it is unit
 * tested and the page stays a layout.
 */

export type FixKind = 'page_one' | 'new_page' | 'listing' | 'links' | 'other'

export interface FixFact {
  label: string
  tone: 'good' | 'neutral' | 'warn'
}

export interface FixDisplay {
  kind: FixKind
  /** Short tag for the kind of change, shown as a chip. */
  kindLabel: string
  /** One sentence: what this should do for the site. */
  impact: string
  /** Numbers pulled out of the evidence, shown as small chips. */
  facts: FixFact[]
}

const KIND_LABEL: Record<FixKind, string> = {
  page_one: 'Push to page one',
  new_page: 'New page',
  listing: 'Better Google listing',
  links: 'Internal links',
  other: 'Improvement',
}

export function fixKind(title: string): FixKind {
  if (/^lift\b.*\bpage one\b/i.test(title)) return 'page_one'
  if (/^(new )?page for\b/i.test(title)) return 'new_page'
  if (/\b(title|meta)\b/i.test(title)) return 'listing'
  if (/\blinks?\b/i.test(title)) return 'links'
  return 'other'
}

function num(s: string): number {
  return Number(s.replace(/,/g, ''))
}

/** Google page a position sits on: 1 to 10 is page one. */
export function pageOf(position: number): number {
  return Math.max(1, Math.ceil(position / 10))
}

export function parseFacts(evidence: string | null): {
  facts: FixFact[]
  position: number | null
  notShowing: boolean
} {
  const facts: FixFact[] = []
  let position: number | null = null
  let notShowing = false
  if (!evidence) return { facts, position, notShowing }

  const searches = evidence.match(/([\d,]+)\s+UK searches a month/i)
  if (searches) facts.push({ label: `${num(searches[1]).toLocaleString('en-GB')} searches a month`, tone: 'neutral' })

  const sit = evidence.match(/we sit at\s+(\d+(?:\.\d+)?)/i)
  if (sit) {
    position = Number(sit[1])
    facts.push({ label: `Now #${Math.round(position)} (page ${pageOf(position)})`, tone: 'neutral' })
  }

  if (/we do not show for it yet/i.test(evidence)) {
    notShowing = true
    facts.push({ label: 'Not in Google yet', tone: 'neutral' })
  }

  const difficulty = evidence.match(/difficulty\s+(\d+)\/100/i)
  if (difficulty) {
    const d = Number(difficulty[1])
    facts.push(
      d < 30
        ? { label: 'Easy to rank', tone: 'good' }
        : d < 60
          ? { label: 'Medium to rank', tone: 'neutral' }
          : { label: 'Hard to rank', tone: 'warn' }
    )
  }

  return { facts, position, notShowing }
}

export function describeFix(fix: { title: string; evidence: string | null }): FixDisplay {
  const kind = fixKind(fix.title)
  const { facts, position } = parseFacts(fix.evidence)
  let impact: string
  switch (kind) {
    case 'page_one':
      impact =
        position !== null && position <= 10
          ? 'Already on page one. Small edits should move it higher, where most of the clicks go.'
          : position !== null && position <= 20
            ? 'Sits just off page one. A few edits to the page should move it up, where nearly all the clicks are.'
            : 'Google already shows this page for the search. Edits aimed at it should move it towards page one.'
      break
    case 'new_page':
      impact = 'No page answers this search yet. A page built for it gives Google something to show.'
      break
    case 'listing':
      impact = 'A clearer title and description in Google should win more clicks from the same views.'
      break
    case 'links':
      impact = 'Links from related pages tell Google which page matters most, which helps it climb.'
      break
    default:
      impact = 'A change the daily report thinks will help this site in Google.'
  }
  return { kind, kindLabel: KIND_LABEL[kind], impact, facts }
}
