import Link from 'next/link'
import type { ComponentPropsWithoutRef, ReactNode } from 'react'

/**
 * The one table pattern for OS list pages. Structure and styling only: it
 * holds no data and no state, so it works in server and client components,
 * and a page that sorts with TanStack keeps doing so and passes the result in.
 *
 *   <DataTable columns={[{ key: 'no', header: 'Invoice no.' }, { key: 'total', header: 'Total', align: 'right' }, { key: 'actions', header: 'Actions', hidden: true }]}>
 *     <Row>
 *       <RowLink href={`/invoicing/${id}`}>TH-0028</RowLink>
 *       <Cell numeric>£6,770.00</Cell>
 *       <Cell actions><RowMenu items={...} /></Cell>
 *     </Row>
 *   </DataTable>
 *
 * - Columns sit at least 32px apart (16px of padding each side).
 * - Numeric columns are right aligned with tabular figures; text is left aligned.
 * - `RowLink` makes the whole row open the record through a stretched link, so
 *   it works by keyboard, by middle click and with "open in new tab". Buttons,
 *   links and checkboxes in other cells stay clickable above it.
 * - Secondary actions go in one `RowMenu` in a final `actions` cell.
 * - The header sticks under the top bar from `lg` up. Below `lg` the table
 *   scrolls sideways inside its own wrapper, never the page.
 * - A sortable column sets `aria-sort` on its header.
 */
export interface DataTableColumn {
  key: string
  header: ReactNode
  /** Right align the header to match a numeric column. */
  align?: 'left' | 'right'
  /** Keep the header for screen readers only (an actions or checkbox column). */
  hidden?: boolean
  /**
   * Makes the header a sort control. `direction` is the current state of this
   * column. Give `onToggle` (client state) or `href` (a URL that sorts).
   */
  sort?: { direction: 'asc' | 'desc' | null; onToggle?: () => void; href?: string }
  className?: string
}

interface DataTableProps {
  columns: DataTableColumn[]
  children: ReactNode
  /** A `<tfoot>` for totals. */
  footer?: ReactNode
  /** Shown instead of rows when there are none: pass an `EmptyState`. */
  empty?: ReactNode
  /** True when there are no rows. */
  isEmpty?: boolean
  /** Read to screen readers as the table's name. */
  caption?: string
  /**
   * `auto` (default): sideways scroll below `lg`, sticky header from `lg` up.
   * `always`: the wrapper scrolls at every width, for a table too wide for a
   * desktop screen. The header does not stick in that mode.
   */
  scroll?: 'auto' | 'always'
  className?: string
}

const ARIA_SORT = { asc: 'ascending', desc: 'descending' } as const

export default function DataTable({
  columns,
  children,
  footer,
  empty,
  isEmpty = false,
  caption,
  scroll = 'auto',
  className,
}: DataTableProps) {
  if (isEmpty && empty) return <>{empty}</>

  return (
    <div className={`os-table-wrap ${scroll === 'always' ? 'os-table-wrap-always' : ''} ${className ?? ''}`}>
      <table className="data-table os-table">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead>
          <tr>
            {columns.map((column) => {
              const sorted = column.sort?.direction ?? null
              const label = column.hidden ? <span className="sr-only">{column.header}</span> : column.header
              const arrow = sorted === 'asc' ? '▲' : sorted === 'desc' ? '▼' : '↕'
              const sortControl = column.sort ? (
                column.sort.href ? (
                  <Link href={column.sort.href} className="os-sort" scroll={false}>
                    {label}
                    <span aria-hidden="true" className={sorted ? '' : 'os-sort-idle'}>{arrow}</span>
                  </Link>
                ) : (
                  <button type="button" className="os-sort" onClick={column.sort.onToggle}>
                    {label}
                    <span aria-hidden="true" className={sorted ? '' : 'os-sort-idle'}>{arrow}</span>
                  </button>
                )
              ) : (
                label
              )
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={column.sort ? (sorted ? ARIA_SORT[sorted] : 'none') : undefined}
                  className={`${column.align === 'right' ? 'num' : ''} ${column.className ?? ''}`}
                >
                  {sortControl}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>{children}</tbody>
        {footer ? <tfoot>{footer}</tfoot> : null}
      </table>
    </div>
  )
}

interface RowProps extends ComponentPropsWithoutRef<'tr'> {
  /** Highlights the row: a checked bulk-select row, or the open record. */
  selected?: boolean
  /** A row with no `RowLink`: it does not open anything, so it gets no pointer cursor. */
  inert?: boolean
  children: ReactNode
}

/** A table row. Its `RowLink` cell makes the whole row open the record. */
export function Row({ selected, inert, className, children, ...rest }: RowProps) {
  return (
    <tr className={`${inert ? '' : 'row-link'} ${selected ? 'selected' : ''} ${className ?? ''}`} {...rest}>
      {children}
    </tr>
  )
}

interface CellProps extends ComponentPropsWithoutRef<'td'> {
  /** Right aligned with tabular figures: amounts, counts, durations. */
  numeric?: boolean
  /** Quieter secondary text: dates and other supporting values. */
  muted?: boolean
  /** JetBrains Mono, for codes only: engagement codes, invoice and quote numbers. */
  code?: boolean
  /** The cell that holds the row's `RowMenu`. */
  actions?: boolean
  children?: ReactNode
}

export function Cell({ numeric, muted, code, actions, className, children, ...rest }: CellProps) {
  const classes = [
    numeric ? 'num' : '',
    code ? 'td-mono' : muted ? 'td-num' : '',
    actions ? 'td-actions' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <td className={classes || undefined} {...rest}>
      {children}
    </td>
  )
}

interface RowLinkProps {
  /** Where the row goes. */
  href?: string
  /** For a row that opens a panel or modal instead of navigating. */
  onOpen?: () => void
  /** A second, quieter line under the name. */
  sub?: ReactNode
  /** JetBrains Mono for the main line, when it is a code. */
  code?: boolean
  className?: string
  children: ReactNode
}

/**
 * The row's name cell. Its link (or button) is stretched over the whole row,
 * so clicking anywhere on the row opens the record.
 */
export function RowLink({ href, onOpen, sub, code, className, children }: RowLinkProps) {
  const inner = code ? <span className="os-mono">{children}</span> : children
  return (
    <td className={`td-name ${className ?? ''}`}>
      {href ? (
        <Link href={href}>{inner}</Link>
      ) : (
        <button type="button" onClick={onOpen}>
          {inner}
        </button>
      )}
      {sub ? <div className="td-sub">{sub}</div> : null}
    </td>
  )
}
