import { settingsSection } from '@/lib/settings/sections'

/** The title of one settings section, under the Settings page header. */
export default function SectionHeading({ slug }: { slug: string }) {
  const section = settingsSection(slug)
  return (
    <div className="mb-5">
      <h2 className="os-section-title">{section.label}</h2>
      <p className="mt-1 text-sm text-[color:var(--text-2)]">{section.description}</p>
    </div>
  )
}
