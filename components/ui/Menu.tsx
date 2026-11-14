'use client'

import Link from 'next/link'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/**
 * A small dropdown menu: the row overflow menu in tables, and the "New" menu
 * in the top bar.
 *
 * Keyboard: Enter, Space or ArrowDown opens it and focuses the first item.
 * ArrowUp and ArrowDown move, Home and End jump, Escape closes and returns
 * focus to the trigger, Tab closes. It closes on an outside click, on scroll
 * and on resize.
 *
 * The panel is position: fixed and placed from the trigger's rectangle, so a
 * table's horizontal scroll wrapper cannot clip it.
 */
export interface MenuItem {
  label: ReactNode
  /** Navigate. Renders a link. */
  href?: string
  /** Pass through to the link for file downloads. */
  download?: boolean
  /** Open the link in a new tab. */
  external?: boolean
  /** Run an action. Renders a button. */
  onSelect?: () => void
  /** Red type, for destructive actions. */
  tone?: 'default' | 'danger'
  disabled?: boolean
  /** A short hint shown under the label. */
  hint?: ReactNode
}

interface MenuProps {
  items: MenuItem[]
  /** The trigger's visible content. */
  children: ReactNode
  /** Accessible name for the trigger, needed when its content is a glyph. */
  label?: string
  /** Classes for the trigger button. Defaults to a small secondary button. */
  triggerClassName?: string
  /** Which edge of the trigger the panel lines up with. */
  align?: 'start' | 'end'
  /** Minimum panel width in px. */
  width?: number
}

export default function Menu({
  items,
  children,
  label,
  triggerClassName = 'btn btn-ghost btn-sm',
  align = 'end',
  width = 192,
}: MenuProps) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const menuId = useId()

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false)
    setPosition(null)
    if (returnFocus) triggerRef.current?.focus()
  }, [])

  // Place the panel under the trigger, flipped above when there is no room.
  useLayoutEffect(() => {
    if (!open) return
    const trigger = triggerRef.current
    const panel = panelRef.current
    if (!trigger || !panel) return
    const rect = trigger.getBoundingClientRect()
    const panelRect = panel.getBoundingClientRect()
    const gap = 6
    let left = align === 'end' ? rect.right - panelRect.width : rect.left
    left = Math.max(8, Math.min(left, window.innerWidth - panelRect.width - 8))
    let top = rect.bottom + gap
    if (top + panelRect.height > window.innerHeight - 8) {
      top = Math.max(8, rect.top - gap - panelRect.height)
    }
    setPosition({ top, left })
    // Focus the first enabled item once the panel is placed.
    const first = panel.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')
    first?.focus()
  }, [open, align])

  useEffect(() => {
    if (!open) return
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      close(false)
    }
    function onDismiss() {
      close(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('resize', onDismiss)
    window.addEventListener('scroll', onDismiss, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('resize', onDismiss)
      window.removeEventListener('scroll', onDismiss, true)
    }
  }, [open, close])

  function onPanelKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const enabled = Array.from(
      panelRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? []
    )
    const index = enabled.indexOf(document.activeElement as HTMLElement)
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close(true)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      enabled[(index + 1) % enabled.length]?.focus()
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      enabled[(index - 1 + enabled.length) % enabled.length]?.focus()
    } else if (event.key === 'Home') {
      event.preventDefault()
      enabled[0]?.focus()
    } else if (event.key === 'End') {
      event.preventDefault()
      enabled[enabled.length - 1]?.focus()
    } else if (event.key === 'Tab') {
      close(false)
    }
  }

  function onTriggerKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown' && !open) {
      event.preventDefault()
      setOpen(true)
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={label}
        title={label}
        onClick={() => (open ? close(false) : setOpen(true))}
        onKeyDown={onTriggerKeyDown}
      >
        {children}
      </button>
      {open ? (
        <div
          ref={panelRef}
          id={menuId}
          role="menu"
          aria-label={label}
          className="os-menu"
          // The one computed style here: where the trigger sits on screen.
          style={{
            top: position?.top ?? 0,
            left: position?.left ?? 0,
            minWidth: width,
            visibility: position ? 'visible' : 'hidden',
          }}
          onKeyDown={onPanelKeyDown}
        >
          {items.map((item, index) => {
            const className = `os-menu-item ${item.tone === 'danger' ? 'os-menu-item-danger' : ''}`
            const content = (
              <>
                <span>{item.label}</span>
                {item.hint ? <span className="os-menu-hint">{item.hint}</span> : null}
              </>
            )
            if (item.href && !item.disabled) {
              const isPlainAnchor = item.download || item.external || item.href.startsWith('/api/')
              return isPlainAnchor ? (
                <a
                  key={index}
                  role="menuitem"
                  tabIndex={-1}
                  href={item.href}
                  download={item.download || undefined}
                  target={item.external ? '_blank' : undefined}
                  rel={item.external ? 'noopener noreferrer' : undefined}
                  className={className}
                  onClick={() => close(false)}
                >
                  {content}
                </a>
              ) : (
                <Link
                  key={index}
                  role="menuitem"
                  tabIndex={-1}
                  href={item.href}
                  className={className}
                  onClick={() => close(false)}
                >
                  {content}
                </Link>
              )
            }
            return (
              <button
                key={index}
                type="button"
                role="menuitem"
                tabIndex={-1}
                aria-disabled={item.disabled || undefined}
                className={className}
                onClick={() => {
                  if (item.disabled) return
                  close(true)
                  item.onSelect?.()
                }}
              >
                {content}
              </button>
            )
          })}
        </div>
      ) : null}
    </>
  )
}

/** The overflow menu at the end of a table row. */
export function RowMenu({ items, label = 'Row actions' }: { items: MenuItem[]; label?: string }) {
  if (items.length === 0) return null
  return (
    <Menu items={items} label={label} triggerClassName="os-row-menu-trigger">
      <span aria-hidden="true">⋯</span>
    </Menu>
  )
}
