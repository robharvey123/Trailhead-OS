/**
 * Paste clean-up for the Mail compose editor (TipTap / ProseMirror).
 *
 * ProseMirror keeps real <ul>/<ol> markup from Google Docs, Apple Notes, Mac
 * Mail, Outlook web and browser copies of ChatGPT/Claude. Two sources lose
 * the list structure and land as plain paragraphs with a stray "·" or "1."
 * in front:
 *  - Microsoft Word, which pastes lists as <p class="MsoListParagraph"> with
 *    the bullet drawn as text inside a mso-list:Ignore span.
 *  - Plain text ("- item", "• item", "1. item"), which is what Markdown copy
 *    buttons, PDFs, WhatsApp, terminals and plain-text emails give you.
 *
 * Both are rebuilt here into nested <ul>/<ol> before ProseMirror parses them.
 */

export interface ListLine {
  /** Indent in columns (tab = 4) or Word list level, used for nesting. */
  level: number
  ordered: boolean
  /** First number of an ordered item, when known. */
  start?: number
  /** Word list id (l0, l1...); a change starts a new list at the same level. */
  listId?: string
}

const BULLET_RE = /^([-*+•●○◦▪▫■□‣⁃·–—➢➤►▶✓✔→])[\s ]+(?=\S)/
const NUMBER_RE = /^\(?(\d{1,3})[.)][\s ]+(?=\S)/

/** Recognise a list marker at the start of a line (already left-trimmed). */
export function matchListMarker(line: string): { ordered: boolean; start?: number; length: number } | null {
  const num = NUMBER_RE.exec(line)
  if (num) return { ordered: true, start: Number.parseInt(num[1], 10), length: num[0].length }
  const bullet = BULLET_RE.exec(line)
  if (bullet) return { ordered: false, length: bullet[0].length }
  return null
}

function indentOf(raw: string): number {
  let n = 0
  for (const ch of raw) {
    if (ch === ' ' || ch === ' ') n += 1
    else if (ch === '\t') n += 4
    else break
  }
  return n
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** Markdown **bold** / __bold__ to <strong>, on already-escaped text. */
function inlineMarkdown(escaped: string): string {
  return escaped
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w])__(?=\S)(.+?)(?<=\S)__(?=[^\w]|$)/g, '$1<strong>$2</strong>')
}

/**
 * Generic nested-list writer. `items` are consecutive list lines; each gets
 * its inner HTML from `content`. Deeper level = nested inside the open item.
 */
export function buildListHtml<T extends ListLine>(items: T[], content: (item: T) => string): string {
  const stack: Array<{ level: number; tag: 'ul' | 'ol'; listId?: string }> = []
  let out = ''
  const open = (item: T) => {
    const tag = item.ordered ? 'ol' : 'ul'
    const start = item.ordered && item.start !== undefined && item.start !== 1 ? ` start="${item.start}"` : ''
    out += `<${tag}${start}><li>`
    stack.push({ level: item.level, tag, listId: item.listId })
  }
  const close = () => {
    const top = stack.pop()
    if (top) out += `</li></${top.tag}>`
  }
  for (const item of items) {
    while (stack.length > 0 && item.level < stack[stack.length - 1].level) close()
    const top = stack[stack.length - 1]
    const tag = item.ordered ? 'ol' : 'ul'
    if (top && item.level === top.level) {
      if (top.tag !== tag || top.listId !== item.listId) {
        close()
        open(item)
      } else {
        out += '</li><li>'
      }
    } else {
      open(item)
    }
    out += content(item)
  }
  while (stack.length > 0) close()
  return out
}

interface TextItem extends ListLine {
  html: string
}

/**
 * Plain text with list lines -> HTML with real lists. Returns null when the
 * text has fewer than two list lines, so ordinary pastes (and a single
 * "1. something" dropped mid-sentence) keep ProseMirror's default handling.
 */
export function plainTextToListHtml(text: string): string | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  let markerLines = 0
  for (const raw of lines) if (matchListMarker(raw.trimStart())) markerLines += 1
  if (markerLines < 2) return null

  let out = ''
  let run: TextItem[] = []
  const flush = () => {
    if (run.length === 0) return
    out += buildListHtml(run, (it) => `<p>${it.html}</p>`)
    run = []
  }
  for (const raw of lines) {
    if (raw.trim() === '') continue // blank lines never break a list (loose Markdown lists)
    const trimmed = raw.trimStart()
    const marker = matchListMarker(trimmed)
    if (marker) {
      run.push({
        level: indentOf(raw),
        ordered: marker.ordered,
        start: marker.start,
        html: inlineMarkdown(escapeHtml(trimmed.slice(marker.length).trim())),
      })
      continue
    }
    const body = inlineMarkdown(escapeHtml(trimmed.trim()))
    if (run.length > 0 && indentOf(raw) > 0) {
      // Indented continuation of the previous item.
      run[run.length - 1].html += `<br>${body}`
      continue
    }
    flush()
    out += `<p>${body}</p>`
  }
  flush()
  return out
}

// --- HTML (browser DOM) -----------------------------------------------------

const WORD_LIST_RE = /mso-list:\s*(l\d+)\s+level(\d+)/i
const ORDERED_MARKER_RE = /^\(?(\d+|[a-z]{1,4})[.)]$/i

function wordListInfo(el: Element): { listId: string; level: number } | null {
  const m = WORD_LIST_RE.exec(el.getAttribute('style') ?? '')
  return m ? { listId: m[1].toLowerCase(), level: Number.parseInt(m[2], 10) } : null
}

/** Take the Word bullet/number marker out of a list paragraph; returns its text. */
function stripWordMarker(p: Element): string {
  const ignore = Array.from(p.querySelectorAll('[style]')).find((el) => /mso-list:\s*ignore/i.test(el.getAttribute('style') ?? ''))
  if (ignore) {
    const marker = (ignore.textContent ?? '').replace(/[\s ]+/g, ' ').trim()
    // The marker sits in an outer font span; drop that wrapper if it is left empty.
    const parent = ignore.parentElement
    ignore.remove()
    if (parent && parent !== p && (parent.textContent ?? '').trim() === '' && !parent.querySelector('img')) parent.remove()
    return marker
  }
  // No Ignore span (some Word builds): strip a leading marker from the text.
  const walker = p.ownerDocument.createTreeWalker(p, 4 /* NodeFilter.SHOW_TEXT */)
  let node = walker.nextNode() as Text | null
  while (node && (node.data ?? '').trim() === '') node = walker.nextNode() as Text | null
  if (!node) return ''
  const m = /^[\s ]*(\S+)[\s ]+/.exec(node.data)
  if (!m) return ''
  node.data = node.data.slice(m[0].length)
  return m[1]
}

function isIgnorable(node: Node): boolean {
  return node.nodeType === 8 /* comment */ || (node.nodeType === 3 && (node.textContent ?? '').trim() === '')
}

interface DomItem extends ListLine {
  nodes: Node[]
}

function replaceRunWithList(doc: Document, run: Element[], items: DomItem[]) {
  let slots = 0
  const html = buildListHtml(items, () => `<p data-paste-slot="${slots++}"></p>`)
  const tpl = doc.createElement('template')
  tpl.innerHTML = html
  items.forEach((item, i) => {
    const slot = tpl.content.querySelector(`[data-paste-slot="${i}"]`)
    if (!slot) return
    slot.removeAttribute('data-paste-slot')
    for (const n of item.nodes) slot.appendChild(n)
  })
  run[0].parentNode?.insertBefore(tpl.content, run[0])
  for (const el of run) el.remove()
}

/** Word list paragraphs -> nested <ul>/<ol>. */
function convertWordLists(doc: Document) {
  const paras = Array.from(doc.body.querySelectorAll('p, h1, h2, h3, h4, h5, h6')).filter((el) => wordListInfo(el))
  const done = new Set<Element>()
  for (const first of paras) {
    if (done.has(first)) continue
    const run: Element[] = []
    let cur: Node | null = first
    while (cur) {
      if (cur.nodeType === 1 && wordListInfo(cur as Element)) {
        run.push(cur as Element)
        done.add(cur as Element)
      } else if (!isIgnorable(cur)) {
        break
      }
      cur = cur.nextSibling
    }
    const items: DomItem[] = run.map((p) => {
      const info = wordListInfo(p)!
      const marker = stripWordMarker(p)
      const num = /^\(?(\d+)[.)]$/.exec(marker)
      return {
        level: info.level,
        listId: info.listId,
        ordered: ORDERED_MARKER_RE.test(marker),
        start: num ? Number.parseInt(num[1], 10) : undefined,
        nodes: Array.from(p.childNodes),
      }
    })
    replaceRunWithList(doc, run, items)
  }
}

const BLOCK_TAGS = new Set(['P', 'DIV', 'UL', 'OL', 'LI', 'TABLE', 'BLOCKQUOTE', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'SECTION', 'ARTICLE', 'HR'])

/** Leading text of a block, for marker detection. */
function leadingText(el: Element): string {
  return (el.textContent ?? '').replace(/^[\s ]+/, '')
}

/** Remove the leading whitespace plus `markerLength` characters of marker from el's text. */
function stripLeadingMarker(el: Element, markerLength: number) {
  const full = el.textContent ?? ''
  let remaining = full.length - full.replace(/^[\s\u00a0]+/, '').length + markerLength
  const walker = el.ownerDocument.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */)
  let node = walker.nextNode() as Text | null
  while (node && remaining > 0) {
    const take = Math.min(remaining, node.data.length)
    node.data = node.data.slice(take)
    remaining -= take
    node = walker.nextNode() as Text | null
  }
}

/**
 * Paragraph/div lines that start with "•", "-", "1." etc -> real lists.
 * Covers PDFs, plain-text emails and web pages that draw bullets as text.
 */
function convertTextMarkerBlocks(doc: Document) {
  const candidates = Array.from(doc.body.querySelectorAll('p, div')).filter((el) => {
    if (el.closest('li, pre, table, blockquote')) return false
    if (Array.from(el.children).some((c) => BLOCK_TAGS.has(c.tagName))) return false
    if (el.querySelector('br')) return false
    return matchListMarker(leadingText(el)) !== null
  })
  if (candidates.length < 2) return
  const done = new Set<Element>()
  for (const first of candidates) {
    if (done.has(first)) continue
    const run: Element[] = []
    let cur: Node | null = first
    while (cur) {
      if (cur.nodeType === 1 && candidates.includes(cur as Element)) {
        run.push(cur as Element)
        done.add(cur as Element)
      } else if (!isIgnorable(cur)) {
        break
      }
      cur = cur.nextSibling
    }
    if (run.length < 2) continue
    const items: DomItem[] = run.map((el) => {
      const marker = matchListMarker(leadingText(el))!
      stripLeadingMarker(el, marker.length)
      return { level: 0, ordered: marker.ordered, start: marker.start, nodes: Array.from(el.childNodes) }
    })
    replaceRunWithList(doc, run, items)
  }
}

/**
 * Blocks that hold several lines split by <br> (Gmail plain-text style, Apple
 * Notes plain lines) where the lines are list items: split into separate
 * paragraphs first so convertTextMarkerBlocks can see them.
 */
function splitBrLineBlocks(doc: Document) {
  const blocks = Array.from(doc.body.querySelectorAll('p, div')).filter((el) => {
    if (el.closest('li, pre, table, blockquote')) return false
    if (Array.from(el.children).some((c) => BLOCK_TAGS.has(c.tagName))) return false
    return el.querySelector(':scope > br') !== null
  })
  for (const el of blocks) {
    const lines: Node[][] = [[]]
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 1 && (child as Element).tagName === 'BR') lines.push([])
      else lines[lines.length - 1].push(child)
    }
    const text = (nodes: Node[]) => nodes.map((n) => n.textContent ?? '').join('').replace(/^[\s ]+/, '')
    const markers = lines.filter((l) => matchListMarker(text(l))).length
    if (markers < 2) continue
    for (const line of lines) {
      if (text(line).trim() === '') continue
      const p = doc.createElement('p')
      for (const n of line) p.appendChild(n)
      el.parentNode?.insertBefore(p, el)
    }
    el.remove()
  }
}

/** ProseMirror transformPastedHTML hook. Browser only (uses DOMParser). */
export function normalisePastedHtml(html: string): string {
  if (typeof window === 'undefined' || typeof window.DOMParser === 'undefined') return html
  const doc = new window.DOMParser().parseFromString(html, 'text/html')
  convertWordLists(doc)
  splitBrLineBlocks(doc)
  convertTextMarkerBlocks(doc)
  return doc.body.innerHTML
}
