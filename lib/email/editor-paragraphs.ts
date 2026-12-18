/**
 * Compose editor paragraphs for outbound email.
 *
 * The editor shows paragraphs with no margin, so Return moves down one line
 * and a blank line is an empty paragraph (the way Apple Mail and Gmail
 * compose). Mail clients give a bare <p> 1em margins and collapse an empty
 * <p></p> to nothing, which would double every line and drop every blank one.
 * So paragraphs outside lists get margin:0 inline and empty ones get a <br>.
 * Paragraphs inside list items are left to inlineListStyles. Elements that
 * already carry a style attribute are left alone.
 */
const PARAGRAPH_STYLE = 'margin:0;'

export function flattenEditorParagraphs(html: string): string {
  const open: string[] = [] // stack of open ul / ol / li / blockquote
  return html
    .replace(/<p\b([^>]*)>\s*<\/p>/gi, '<p$1><br></p>')
    .replace(/<(\/?)(ul|ol|li|blockquote|p)\b([^>]*)>/gi, (match, slash: string, rawTag: string, attrs: string) => {
      const tag = rawTag.toLowerCase()
      if (slash) {
        if (tag !== 'p') {
          const at = open.lastIndexOf(tag)
          if (at >= 0) open.length = at
        }
        return match
      }
      if (tag !== 'p') {
        open.push(tag)
        return match
      }
      if (open.includes('li') || /\sstyle\s*=/i.test(attrs)) return match
      return `<p style="${PARAGRAPH_STYLE}"${attrs}>`
    })
}
