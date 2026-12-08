import Link from 'next/link'
import type { ProjectListItem } from '@/lib/types'
import ProjectCard from './ProjectCard'

export default function ProjectsSection({
  title,
  description,
  projects,
  emptyMessage,
  actionHref,
  actionLabel,
}: {
  title: string
  description: string
  projects: ProjectListItem[]
  emptyMessage: string
  actionHref?: string
  actionLabel?: string
}) {
  return (
    <section className="os-card rounded-card p-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="os-section-title">{title}</h2>
          <p className="text-sm text-[color:var(--text-2)]">{description}</p>
        </div>
        {actionHref && actionLabel ? (
          <Link
            href={actionHref}
            className="btn btn-ghost btn-sm shrink-0"
          >
            {actionLabel}
          </Link>
        ) : null}
      </div>

      {projects.length === 0 ? (
        <div className="mt-4 rounded-card border border-dashed border-[color:var(--border)] px-4 py-8 text-sm text-[color:var(--text-3)]">
          {emptyMessage}
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          {projects.map((project) => (
            <ProjectCard key={project.id} project={project} />
          ))}
        </div>
      )}
    </section>
  )
}