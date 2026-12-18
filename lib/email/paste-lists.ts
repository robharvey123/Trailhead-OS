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
  // A blank line between blocks becomes one empty paragraph, since editor
  // paragraphs have no margin (Return = one line, like Mail and Gmail).
  let gap = false
  const flush = () => {
    if (run.length === 0) return
    out += buildListHtml(run, (it) => `<p>${it.html}</p>`)
    run = []
  }
  const emitGap = () => {
    if (gap && out !== '') out += '<p></p>'
    gap = false
  }
  for (const raw of lines) {
    if (raw.trim() === '') { gap = true; continue } // blank lines never break a list (loose Markdown lists)
    const trimmed = raw.trimStart()
    const marker = matchListMarker(trimmed)
    if (marker) {
      if (run.length === 0) emitGap()
      else gap = false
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
      gap = false
      continue
    }
    flush()
    emitGap()
    out += `<p>${body}</p>`
  }
  flush()
  return out
}

/**
 * Plain text without lists -> one paragraph per line, blank lines kept as
 * empty paragraphs. ProseMirror's own plain-text paste collapses blank lines,
 * which loses the gap between paragraphs now that editor paragraphs have no
 * margin. Leading/trailing blank lines are dropped. Single lines return null
 * so they paste inline as normal.
 */
export function plainTextToParagraphsHtml(text: string): string | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  while (lines.length && lines[0].trim() === '') lines.shift()
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop()
  if (lines.length < 2) return null
  return lines.map((l) => (l.trim() === '' ? '<p></p>' : `<p>${escapeHtml(l)}</p>`)).join('')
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

/**
 * Claude (and other chat apps) put a whole message in one block with
 * white-space: pre-wrap and real newlines. ProseMirror turns that into ONE
 * paragraph with line breaks, so "1. List" then numbers the entire email and
 * "1. Final export" lines never become a list. Split such blocks into real
 * paragraphs: a blank line starts a new paragraph, a single newline stays a
 * line break.
 */
function splitPreWrapBlocks(doc: Document) {
  const blocks = Array.from(doc.body.querySelectorAll('p, div, span')).filter((el) => {
    if (el.closest('pre, code, table')) return false
    if (!/white-space:\s*pre(-wrap|-line)?\b/i.test(el.getAttribute('style') ?? '')) return false
    if (Array.from(el.children).some((c) => BLOCK_TAGS.has(c.tagName))) return false
    return (el.textContent ?? '').includes('\n')
  })
  for (const el of blocks) {
    if (!el.isConnected) continue
    // Lines of child nodes, splitting text nodes at each newline.
    const lines: Node[][] = [[]]
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 3) {
        const parts = (child.textContent ?? '').replace(/\r\n?/g, '\n').split('\n')
        parts.forEach((part, i) => {
          if (i > 0) lines.push([])
          if (part) lines[lines.length - 1].push(doc.createTextNode(part))
        })
      } else if (child.nodeType === 1 && (child as Element).tagName === 'BR') {
        lines.push([])
      } else {
        lines[lines.length - 1].push(child)
      }
    }
    const blank = (line: Node[]) => line.every((n) => (n.textContent ?? '').trim() === '' && !(n.nodeType === 1 && (n as Element).querySelector('img')))
    const paras: Node[][][] = []
    let cur: Node[][] = []
    for (const line of lines) {
      if (blank(line)) {
        if (cur.length) paras.push(cur)
        cur = []
      } else {
        cur.push(line)
      }
    }
    if (cur.length) paras.push(cur)
    if (paras.length < 2 && (paras[0]?.length ?? 0) < 2) continue
    const frag = doc.createDocumentFragment()
    for (const para of paras) {
      const p = doc.createElement('p')
      para.forEach((line, i) => {
        if (i > 0) p.appendChild(doc.createElement('br'))
        for (const n of line) p.appendChild(n)
      })
      frag.appendChild(p)
    }
    el.parentNode?.insertBefore(frag, el)
    el.remove()
  }
}

const GAP_TAGS = new Set(['P', 'UL', 'OL', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'TABLE'])

function isEmptyBlock(el: Element): boolean {
  return (el.tagName === 'P' || el.tagName === 'DIV') && (el.textContent ?? '').trim() === '' && !el.querySelector('img')
}

/**
 * Editor paragraphs have no margin (Return moves down one line), so the gap
 * that pasted or seeded HTML got from <p> margins is made explicit: an empty
 * paragraph between adjacent paragraph-like blocks. Line-per-<div> sources
 * (Gmail, Apple Mail) already carry their own blank lines and are left alone.
 */
function addParagraphGaps(doc: Document) {
  // Google Docs wraps everything in one <b id="docs-internal-guid...">;
  // other sources in a single <div>/<span>. Look inside such a wrapper.
  let root: Element = doc.body
  for (;;) {
    const kids = Array.from(root.childNodes).filter((n) => !isIgnorable(n))
    if (kids.length === 1 && kids[0].nodeType === 1 && !GAP_TAGS.has((kids[0] as Element).tagName) && (kids[0] as Element).tagName !== 'LI' && (kids[0] as Element).querySelector('p, ul, ol')) {
      root = kids[0] as Element
    } else break
  }
  const blocks = Array.from(root.children)
  for (let i = 1; i < blocks.length; i += 1) {
    const prev = blocks[i - 1]
    const cur = blocks[i]
    if (!GAP_TAGS.has(prev.tagName) || !GAP_TAGS.has(cur.tagName)) continue
    if (isEmptyBlock(prev) || isEmptyBlock(cur)) continue
    // Word / Outlook (MsoNormal) mark each line as a <p> and blank lines as
    // empty ones, so their lines are lines, not paragraphs.
    if (/\bMsoNormal\b/.test(prev.className) && /\bMsoNormal\b/.test(cur.className)) continue
    cur.parentNode?.insertBefore(doc.createElement('p'), cur)
  }
}

/** ProseMirror transformPastedHTML hook. Browser only (uses DOMParser). */
export function normalisePastedHtml(html: string): string {
  if (typeof window === 'undefined' || typeof window.DOMParser === 'undefined') return html
  const doc = new window.DOMParser().parseFromString(html, 'text/html')
  splitPreWrapBlocks(doc)
  convertWordLists(doc)
  splitBrLineBlocks(doc)
  convertTextMarkerBlocks(doc)
  addParagraphGaps(doc)
  return doc.body.innerHTML
}

/**
 * HTML handed to the compose editor as its starting body (call invites etc.)
 * gets the same explicit paragraph gaps as a paste. Browser only; returns the
 * input unchanged on the server.
 */
export function spaceParagraphsForEditor(html: string): string {
  if (typeof window === 'undefined' || typeof window.DOMParser === 'undefined') return html
  const doc = new window.DOMParser().parseFromString(html, 'text/html')
  // Blank lines sent as <p><br></p> (flattenEditorParagraphs, reopened
  // drafts) go back to empty paragraphs; a kept <br> would be two lines tall.
  for (const p of Array.from(doc.body.querySelectorAll('p'))) {
    if (p.childNodes.length === 1 && p.firstElementChild?.tagName === 'BR') p.firstElementChild.remove()
  }
  addParagraphGaps(doc)
  return doc.body.innerHTML
}

// --- Pasted slice guard (ProseMirror transformPasted) -------------------------

/** Minimal shape of a ProseMirror Fragment/Node, so this stays testable without the editor. */
interface PMNodeLike {
  type: { name: string }
  childCount: number
  child(index: number): PMNodeLike
  content: PMFragmentLike
}
interface PMFragmentLike {
  childCount: number
  child(index: number): PMNodeLike
}

function countHardBreaks(node: PMNodeLike): number {
  let n = 0
  for (let i = 0; i < node.childCount; i += 1) if (node.child(i).type.name === 'hardBreak') n += 1
  return n
}

/**
 * When a paste is one list holding one item, and that item is several plain
 * paragraphs (or one paragraph broken into lines), the "list" is a wrapper,
 * not a list: the whole email lands as a single "1." item. Returns the item's
 * paragraphs to paste instead, or null to keep the slice as it is. A single
 * item with a nested list (a real list fragment) is left alone.
 */
export function unwrapWholePasteList<F extends PMFragmentLike>(content: F): F | null {
  if (content.childCount !== 1) return null
  const list = content.child(0)
  if (list.type.name !== 'orderedList' && list.type.name !== 'bulletList') return null
  if (list.childCount !== 1) return null
  const item = list.child(0)
  for (let i = 0; i < item.childCount; i += 1) if (item.child(i).type.name !== 'paragraph') return null
  const lines = item.childCount === 1 ? countHardBreaks(item.child(0)) + 1 : item.childCount
  if (item.childCount < 2 && lines < 3) return null
  return item.content as unknown as F
}
