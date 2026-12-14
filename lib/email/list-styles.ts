/**
 * Inline list spacing for outbound email HTML.
 *
 * The compose editor emits <ul><li><p>item</p></li></ul>. Mail clients give
 * that <p> its default 1em margins, so Apple Mail, iPhone Mail and Gmail show
 * a double-spaced list with a gap above the first bullet, and indents vary by
 * client. Email clients ignore <style> blocks unevenly, so the fix is inline:
 * the list, its items and paragraphs inside items get explicit margins.
 * Elements that already carry a style attribute (pasted signatures) are left
 * alone.
 */
const LIST_STYLE = 'margin:0 0 12px 0;padding-left:24px;'
const NESTED_LIST_STYLE = 'margin:4px 0 0 0;padding-left:24px;'
const ITEM_STYLE = 'margin:0 0 4px 0;'
const ITEM_PARAGRAPH_STYLE = 'margin:0;'

function withStyle(tag: string, attrs: string, style: string): string {
  if (/\sstyle\s*=/i.test(attrs)) return `<${tag}${attrs}>`
  return `<${tag} style="${style}"${attrs}>`
}

export function inlineListStyles(html: string): string {
  const open: string[] = [] // stack of open ul / ol / li
  return html.replace(/<(\/?)(ul|ol|li|p)\b([^>]*)>/gi, (match, slash: string, rawTag: string, attrs: string) => {
    const tag = rawTag.toLowerCase()
    if (slash) {
      if (tag !== 'p') {
        const at = open.lastIndexOf(tag)
        if (at >= 0) open.length = at
      }
      return match
    }
    if (attrs.trimEnd().endsWith('/')) return match
    if (tag === 'p') {
      return open[open.length - 1] === 'li' ? withStyle(rawTag, attrs, ITEM_PARAGRAPH_STYLE) : match
    }
    let style = ITEM_STYLE
    if (tag !== 'li') style = open.includes('li') ? NESTED_LIST_STYLE : LIST_STYLE
    open.push(tag)
    return withStyle(rawTag, attrs, style)
  })
}
