'use client'

import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Underline from '@tiptap/extension-underline'
import Link from '@tiptap/extension-link'
import { DOMParser as PMDOMParser, Slice } from '@tiptap/pm/model'
import { normalisePastedHtml, plainTextToListHtml, plainTextToParagraphsHtml, unwrapWholePasteList } from '@/lib/email/paste-lists'

/**
 * Headless TipTap rich-text editor for ComposeModal. Client-only
 * (immediatelyRender: false) so Next doesn't hydration-mismatch. Emits HTML into
 * the existing body_html send path. Toolbar uses the app's .btn classes.
 */
export default function RichTextEditor({
  initialHTML,
  onChange,
}: {
  initialHTML: string
  onChange: (html: string) => void
}) {
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      // StarterKit (v2) provides bold/italic/lists/quote; Link + Underline are
      // separate extensions added explicitly.
      StarterKit,
      Underline,
      Link.configure({ openOnClick: false, autolink: true }),
    ],
    content: initialHTML || '',
    editorProps: {
      // Rebuild lists that would otherwise paste as plain paragraphs: Word's
      // MsoListParagraph markup, and "- item" / "1. item" plain text. Copies
      // from inside this editor (data-pm-slice) are already clean.
      transformPastedHTML: (html) => (html.includes('data-pm-slice') ? html : normalisePastedHtml(html)),
      // A whole multi-paragraph paste wrapped in one list item (seen copying
      // an email out of Claude) is unwrapped back into plain paragraphs.
      transformPasted: (slice) => {
        const content = unwrapWholePasteList(slice.content)
        return content ? Slice.maxOpen(content) : slice
      },
      clipboardTextParser: (text, $context, plain, view) => {
        // Lists first; otherwise one paragraph per line so blank lines survive
        // (ProseMirror's default collapses them).
        const html = (plain ? null : plainTextToListHtml(text)) ?? plainTextToParagraphsHtml(text)
        // Returning nothing falls through to ProseMirror's default plain-text paste.
        if (!html) return null as unknown as Slice
        const dom = document.createElement('div')
        dom.innerHTML = html
        return PMDOMParser.fromSchema(view.state.schema).parseSlice(dom, { preserveWhitespace: true, context: $context })
      },
    },
    onUpdate: ({ editor }) => onChange(editor.getHTML()),
  })

  if (!editor) {
    return <div className="rounded-control border border-[var(--border)] bg-[var(--surface-2)] min-h-[220px]" />
  }

  const cls = (active: boolean) => `btn btn-ghost btn-sm ${active ? 'active' : ''}`
  function setLink() {
    const ed = editor!
    const prev = ed.getAttributes('link').href as string | undefined
    const url = window.prompt('Link URL', prev || 'https://')
    if (url === null) return
    if (url.trim() === '') { ed.chain().focus().extendMarkRange('link').unsetLink().run(); return }
    ed.chain().focus().extendMarkRange('link').setLink({ href: url.trim() }).run()
  }

  return (
    <div className="rounded-control border border-[var(--border)] bg-[var(--surface-2)]">
      <div className="flex flex-wrap gap-1 border-b border-[var(--border)] p-1">
        <button type="button" className={cls(editor.isActive('bold'))} onClick={() => editor.chain().focus().toggleBold().run()} title="Bold"><b>B</b></button>
        <button type="button" className={cls(editor.isActive('italic'))} onClick={() => editor.chain().focus().toggleItalic().run()} title="Italic"><i>I</i></button>
        <button type="button" className={cls(editor.isActive('underline'))} onClick={() => editor.chain().focus().toggleUnderline().run()} title="Underline"><u>U</u></button>
        <button type="button" className={cls(editor.isActive('link'))} onClick={setLink} title="Link">🔗</button>
        <button type="button" className={cls(editor.isActive('bulletList'))} onClick={() => editor.chain().focus().toggleBulletList().run()} title="Bulleted list">• List</button>
        <button type="button" className={cls(editor.isActive('orderedList'))} onClick={() => editor.chain().focus().toggleOrderedList().run()} title="Numbered list">1. List</button>
        <button type="button" className={cls(editor.isActive('blockquote'))} onClick={() => editor.chain().focus().toggleBlockquote().run()} title="Quote">❝</button>
      </div>
      <EditorContent editor={editor} className="tiptap-body text-sm text-[var(--text)]" />
    </div>
  )
}
