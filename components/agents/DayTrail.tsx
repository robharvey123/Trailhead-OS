import { TRAIL_END, TRAIL_START, londonHour, trailX, trailY } from '@/lib/agents/brief'
import type { TrailEvent } from '@/lib/agents/command-centre'
import { londonTime } from '@/lib/agents/format'

const STEP = 10

function line(width: number, y: (x: number) => number): string {
  let d = ''
  for (let x = 0; x <= width + STEP; x += STEP) d += `${x ? 'L' : 'M'}${x} ${y(x).toFixed(1)}`
  return d
}

function Trail({ width, height, margin, hours, titleLength, priorities, events, className }: {
  width: number
  height: number
  margin: number
  hours: number
  titleLength: number
  priorities: Array<{ hour: number }>
  events: TrailEvent[]
  className: string
}) {
  const y = (x: number) => trailY(x, width, height)
  const ground = (d: string) => `${d}L${width + STEP} ${height}L0 ${height}Z`
  const marks: number[] = []
  for (let h = TRAIL_START; h <= TRAIL_END; h += hours) marks.push(h)

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className={className} aria-hidden="true">
      <path d={ground(line(width, (x) => y(x * 0.8 + width * 0.25) - height * 0.16))} className="fill-[var(--surface)]" />
      <path d={ground(line(width, y))} className="fill-[var(--surface-3)]" />
      {[1, 2, 3, 4].map((k) => (
        <path key={k} d={line(width, (x) => y(x) + k * k * 5 + k * 9)} className="fill-none stroke-[var(--border-light)]" />
      ))}
      <path d={line(width, y)} strokeWidth={4} strokeDasharray="12 8" strokeLinecap="round" className="fill-none stroke-[var(--accent)]" />

      {marks.map((h) => (
        <text key={h} x={trailX(h, width, margin)} y={height - 10} textAnchor="middle" fontSize={13} className="fill-[var(--text-2)]">
          {h}:00
        </text>
      ))}

      {events.map((event, i) => {
        const x = trailX(londonHour(event.start_at), width, margin)
        const left = x > width * 0.55
        const labelY = 16 + (i % 3) * 20
        const title = event.title.length > titleLength ? `${event.title.slice(0, titleLength - 1).trimEnd()}…` : event.title
        return (
          <g key={event.id}>
            <path d={`M${x} ${y(x)}V${labelY - 11}`} strokeWidth={1.5} className="stroke-[var(--text-2)]" />
            <circle cx={x} cy={y(x)} r={8} strokeWidth={4} className="fill-[var(--navy)] stroke-[var(--text)]" />
            <text x={x + (left ? -8 : 8)} y={labelY} textAnchor={left ? 'end' : 'start'} fontSize={14} fontWeight={600} className="fill-[var(--text)]">
              {londonTime(event.start_at)} {title}
            </text>
          </g>
        )
      })}

      {priorities.map((priority, i) => {
        const x = trailX(priority.hour, width, margin)
        return (
          <g key={i}>
            <path d={`M${x} ${y(x)}v-44`} strokeWidth={3} className="stroke-[var(--accent)]" />
            <circle cx={x} cy={y(x) - 58} r={17} className="fill-[var(--accent)]" />
            <text x={x} y={y(x) - 52} textAnchor="middle" fontSize={17} fontWeight={700} className="fill-[var(--navy)]">
              {i + 1}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

/** The day from 07:00 to 19:00 as a trail: numbered flags are the priorities, rings are calendar events. */
export default function DayTrail({ priorities, events }: { priorities: Array<{ hour: number }>; events: TrailEvent[] }) {
  return (
    <>
      <Trail width={1100} height={280} margin={50} hours={2} titleLength={38} priorities={priorities} events={events} className="hidden w-full md:block" />
      <Trail width={380} height={250} margin={26} hours={4} titleLength={17} priorities={priorities} events={events} className="block w-full md:hidden" />
      <ul className="sr-only">
        {events.map((event) => (
          <li key={event.id}>{londonTime(event.start_at)}: {event.title}</li>
        ))}
      </ul>
    </>
  )
}
