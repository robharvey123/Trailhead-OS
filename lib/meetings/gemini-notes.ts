// Gemini "Take notes for me" Docs → the OS's meeting markdown.
//
// A current Gemini notes Doc has two tabs. "Notes" holds the title, the
// Invited / Attachments / Meeting records lines, then H3 sections: Summary,
// Next steps ("[Owner] Title: detail" bullets) and Details ("Topic: text"
// bullets), then a feedback footer. "Transcript" holds H3 timestamps
// (00:06:30) each followed by "Speaker: words" lines.
//
// Next steps come out as an "## Actions" section of `- [ ] text (Owner)`
// items, the same shape Trailhead Notes writes, so parseActions and the
// "Create tasks" flow work on Meet calls unchanged.
//
// Pure: no Google or Supabase imports, so it can be unit tested.

export interface DocTextRun { content?: string | null }
export interface DocParagraphElement {
  textRun?: DocTextRun | null
  person?: { personProperties?: { name?: string | null; email?: string | null } | null } | null
  richLink?: { richLinkProperties?: { title?: string | null } | null } | null
}
export interface DocParagraph {
  elements?: DocParagraphElement[] | null
  paragraphStyle?: { namedStyleType?: string | null } | null
  bullet?: unknown
}
export interface DocBody { content?: Array<{ paragraph?: DocParagraph | null }> | null }
export interface DocTab {
  tabProperties?: { title?: string | null } | null
  documentTab?: { body?: DocBody | null } | null
  childTabs?: DocTab[] | null
}
export interface GeminiDoc {
  title?: string | null
  body?: DocBody | null
  tabs?: DocTab[] | null
}

interface Para {
  text: string
  style: string
  bullet: boolean
}

function paragraphs(body: DocBody | null | undefined): Para[] {
  const out: Para[] = []
  for (const el of body?.content ?? []) {
    const p = el.paragraph
    if (!p) continue
    const text = (p.elements ?? [])
      .map((e) => e.textRun?.content ?? e.person?.personProperties?.name ?? e.richLink?.richLinkProperties?.title ?? '')
      .join('')
      // Soft line breaks inside a paragraph arrive as vertical tabs.
      .replace(/\u000b/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .trim()
    if (!text) continue
    out.push({ text, style: p.paragraphStyle?.namedStyleType ?? 'NORMAL_TEXT', bullet: !!p.bullet })
  }
  return out
}

function flattenTabs(tabs: DocTab[] | null | undefined): DocTab[] {
  const out: DocTab[] = []
  for (const t of tabs ?? []) {
    out.push(t)
    out.push(...flattenTabs(t.childTabs))
  }
  return out
}

const isHeading = (p: Para) => /^(HEADING_[1-6]|TITLE|SUBTITLE)$/.test(p.style)

const FOOTER_RE = /^(you should review gemini|how is the quality|this editable transcript was computer generated|get tips and learn how gemini)/i
const HEADER_LINE_RE = /^(invited|attachments|meeting records)\b/i

/** "[Rob Harvey] Send proposal: detail" or "Rob Harvey will send the proposal." */
export function nextStepToAction(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim().replace(/\.$/, '')
  const bracket = line.match(/^\[([^\]]+)\]\s*(.+)$/)
  if (bracket) {
    const owner = bracket[1].trim()
    // parseActions reads the last (...) as owner and date, so keep ours last and clean.
    const body = bracket[2].replace(/[()]/g, '').trim()
    return owner && owner.length <= 40 ? `${body} (${owner})` : body
  }
  const will = line.match(/^([A-Z][\w'’-]+(?: [A-Z][\w'’-]+){0,3}) will (.+)$/)
  if (will) {
    const body = will[2].replace(/[()]/g, '').trim()
    return `${body.charAt(0).toUpperCase()}${body.slice(1)} (${will[1]})`
  }
  return line
}

function sectionName(heading: string): string {
  if (/next steps|action items|follow.?ups?/i.test(heading)) return 'Actions'
  return heading.replace(/^#+\s*/, '').trim()
}

/** The Notes tab (or a one-tab Doc) as markdown. Null when there is nothing useful. */
export function geminiNotesMarkdown(body: DocBody | null | undefined): string | null {
  const paras = paragraphs(body)
  // Start at the first section heading below the title.
  const first = paras.findIndex((p, i) => i > 0 && isHeading(p) && !/ - transcript$/i.test(p.text) && /^HEADING_[3-6]$/.test(p.style))
  const start = first === -1 ? paras.findIndex((p) => /^(summary|details)$/i.test(p.text)) : first
  if (start === -1) return null

  const lines: string[] = []
  let section = ''
  for (const p of paras.slice(start)) {
    if (FOOTER_RE.test(p.text)) continue
    if (HEADER_LINE_RE.test(p.text) && !p.bullet) continue
    if (isHeading(p) || /^(summary|details|suggested next steps|next steps)$/i.test(p.text)) {
      section = sectionName(p.text)
      lines.push('', `## ${section}`, '')
      continue
    }
    if (section === 'Actions') {
      lines.push(`- [ ] ${nextStepToAction(p.text)}`)
      continue
    }
    if (p.bullet) {
      const topic = p.text.match(/^([^:\n]{2,80}):\s+([\s\S]+)$/)
      lines.push(topic ? `- **${topic[1].trim()}:** ${topic[2].trim()}` : `- ${p.text}`)
    } else {
      lines.push(p.text, '')
    }
  }
  const md = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return md || null
}

/** A transcript tab or transcript Doc as plain text with [hh:mm:ss] markers. */
export function geminiTranscriptText(body: DocBody | null | undefined): string | null {
  const out: string[] = []
  for (const p of paragraphs(body)) {
    if (FOOTER_RE.test(p.text)) continue
    if (/^\d{2}:\d{2}:\d{2}$/.test(p.text)) {
      out.push('', `[${p.text}]`)
      continue
    }
    if (isHeading(p)) {
      if (/^transcription ended/i.test(p.text)) out.push('', p.text)
      // Skip the Doc title.
      continue
    }
    out.push(p.text)
  }
  const text = out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return text || null
}

/** Notes markdown and transcript text from a Gemini notes Doc fetched with includeTabsContent. */
export function parseGeminiDoc(doc: GeminiDoc): { notesMd: string | null; transcript: string | null } {
  const tabs = flattenTabs(doc.tabs)
  if (tabs.length === 0) {
    return { notesMd: geminiNotesMarkdown(doc.body), transcript: null }
  }
  const notesTab = tabs.find((t) => /notes/i.test(t.tabProperties?.title ?? '')) ?? tabs[0]
  const transcriptTab = tabs.find((t) => /transcript/i.test(t.tabProperties?.title ?? ''))
  return {
    notesMd: geminiNotesMarkdown(notesTab.documentTab?.body),
    transcript: transcriptTab ? geminiTranscriptText(transcriptTab.documentTab?.body) : null,
  }
}
