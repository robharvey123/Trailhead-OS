import type { BlockKind } from '@/lib/planner/engine'

/** Colour and label for each kind of block, shared by the timeline and the dashboard card. */
export const BLOCK_STYLE: Record<BlockKind, { label: string; card: string; bar: string }> = {
  event: {
    label: 'Meeting',
    card: 'border-[color-mix(in_srgb,var(--navy)_25%,var(--bg))] bg-[color-mix(in_srgb,var(--navy)_7%,var(--bg))]',
    bar: 'bg-[var(--navy)]',
  },
  prep: {
    label: 'Prep',
    card: 'border-dashed border-[color-mix(in_srgb,var(--navy)_25%,var(--bg))] bg-[var(--bg)]',
    bar: 'bg-[var(--slate)]',
  },
  sales: {
    label: 'Sales',
    card: 'border-[color-mix(in_srgb,var(--emerald)_35%,var(--bg))] bg-[color-mix(in_srgb,var(--emerald)_9%,var(--bg))]',
    bar: 'bg-[var(--emerald)]',
  },
  client: {
    label: 'Client',
    card: 'border-[color-mix(in_srgb,var(--blue)_35%,var(--bg))] bg-[color-mix(in_srgb,var(--blue)_8%,var(--bg))]',
    bar: 'bg-[var(--blue)]',
  },
  task: {
    label: 'Task',
    card: 'border-[var(--border)] bg-[var(--bg)]',
    bar: 'bg-[var(--text-3)]',
  },
  admin: {
    label: 'Admin',
    card: 'border-[var(--border)] bg-[var(--surface-2)]',
    bar: 'bg-[var(--grey)]',
  },
  follow_up: {
    label: 'Follow-up',
    card: 'border-[color-mix(in_srgb,var(--amber)_40%,var(--bg))] bg-[color-mix(in_srgb,var(--amber)_9%,var(--bg))]',
    bar: 'bg-[var(--amber)]',
  },
  lunch: {
    label: 'Break',
    card: 'border-[var(--border)] bg-[repeating-linear-gradient(135deg,var(--surface-2)_0_6px,var(--bg)_6px_12px)]',
    bar: 'bg-[var(--border-light)]',
  },
}

/** "09:30" in London for an ISO instant. */
export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })
}
