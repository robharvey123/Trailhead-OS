import Link from 'next/link'
import PlanIcon from '@/components/marketing/PlanIcon'
import Reveal from '@/components/marketing/Reveal'
import { buildMarketingHref } from '@/lib/site'
import type { BlogPost } from '@/lib/types'

/**
 * Which business a post belongs to. Studio posts cluster around /studio and
 * consulting/NGP posts around /consulting, so each service page and its
 * guides link to each other and to nothing from the other pool.
 */
export type BlogTrack = 'studio' | 'consulting'

export function blogTrackOf(tags: string[]): BlogTrack | null {
  if (tags.includes('studio')) return 'studio'
  if (tags.includes('consulting') || tags.includes('ngp')) return 'consulting'
  return null
}

export function postsForTrack(
  posts: BlogPost[],
  track: BlogTrack,
  options: { excludeSlug?: string; limit?: number } = {}
): BlogPost[] {
  const matching = posts.filter(
    (post) =>
      blogTrackOf(post.tags) === track && post.slug !== options.excludeSlug
  )
  return options.limit ? matching.slice(0, options.limit) : matching
}

/**
 * A bay listing a section's guides. Internal links from the service page to
 * its articles (and between the articles) are how search engines learn the
 * pages belong together, which is what moves page-two rankings up.
 */
export default function RelatedPosts({
  posts,
  heading,
  code,
  note,
  isLocalhost,
}: {
  posts: BlogPost[]
  heading: string
  code: string
  note: string
  isLocalhost: boolean
}) {
  if (posts.length === 0) return null

  return (
    <Reveal className="rail">
      <div className="bay py-12 md:py-16">
        <div className="bay-code">
          <p className="plan-data text-[var(--ink-3)]">{code}</p>
          <p className="plan-note mt-1 text-[var(--ink-3)]">{note}</p>
        </div>

        <div className="min-w-0">
          <h2 className="plan-h2 rack-target">{heading}</h2>

          <div className="mt-8 border-t border-[var(--ink)]">
            {posts.map((post) => (
              <Link
                key={post.id}
                href={buildMarketingHref(`/blog/${post.slug}`, isLocalhost)}
                className="group grid gap-x-8 gap-y-2 border-b border-[var(--hair)] py-5 transition-colors hover:bg-[var(--card)] md:grid-cols-[minmax(0,1fr)_auto] md:items-baseline"
              >
                <span className="min-w-0">
                  <span className="plan-h3 block">{post.title}</span>
                  {post.excerpt ? (
                    <span className="plan-body mt-2 block plan-body-sm">
                      {post.excerpt}
                    </span>
                  ) : null}
                </span>
                <PlanIcon
                  name="right"
                  size={13}
                  className="text-[var(--flash)] transition-transform group-hover:translate-x-0.5"
                />
              </Link>
            ))}
          </div>
        </div>
      </div>
    </Reveal>
  )
}
