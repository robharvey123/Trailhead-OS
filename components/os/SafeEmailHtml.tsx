'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import sanitizeHtml from 'sanitize-html'
import { BRAND } from '@/lib/brand'
import { stripTrackingPixels } from '@/lib/email/open-status'

// Strict allowlist: no <script>/<style>/<iframe>/<object>, no on* handlers
// (not in allowedAttributes → stripped), no javascript: URLs (not in schemes).
const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: sanitizeHtml.defaults.allowedTags.concat(['img']),
  allowedAttributes: {
    '*': ['style', 'class', 'align', 'dir', 'width', 'height'],
    a: ['href', 'name', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'width', 'height'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['http', 'https', 'data'] },
  transformTags: {
    a: sanitizeHtml.simpleTransform('a', { target: '_blank', rel: 'noopener noreferrer' }),
  },
  disallowedTagsMode: 'discard',
}

/**
 * Renders untrusted email HTML safely. Two layers of defence:
 *  1. sanitize-html strips scripts / event handlers / dangerous URLs.
 *  2. A sandboxed iframe (NO allow-scripts) so even if something slips the
 *     allowlist, it cannot execute. allow-same-origin only so we can size it.
 *     allow-popups (+ escape-sandbox) lets links open in a new tab: without it
 *     the browser silently blocked every link in an email, including the
 *     Yes / No / Maybe buttons in calendar invites.
 */
export default function SafeEmailHtml({ html }: { html: string }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(220)
  // A synced copy of our own sent mail can carry the open-tracking pixel:
  // loading it here would count Rob reading his own email as an open.
  const clean = sanitizeHtml(stripTrackingPixels(html), OPTIONS)
  // Re-measure when the pane changes width (phone rotate, fold, dock opening):
  // a narrower column makes the email taller. The cap only guards runaway docs.
  const measure = useCallback(() => {
    try {
      const doc = ref.current?.contentDocument
      if (doc?.body) setHeight(Math.min(20000, doc.body.scrollHeight + 16))
    } catch {
      /* cross-origin guard — keep the current height */
    }
  }, [])
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let lastWidth = el.clientWidth
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== lastWidth) {
        lastWidth = el.clientWidth
        measure()
      }
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [measure])
  const srcDoc = `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>body{margin:0;font:14px/1.5 system-ui,-apple-system,sans-serif;color:${BRAND.body};word-break:break-word}img{max-width:100%;height:auto}table{max-width:100%!important}pre{white-space:pre-wrap}a{color:${BRAND.blueInk}}</style></head><body>${clean}</body></html>`

  return (
    <iframe
      ref={ref}
      title="Email content"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={srcDoc}
      className="w-full border-0"
      style={{ height }}
      onLoad={measure}
    />
  )
}
