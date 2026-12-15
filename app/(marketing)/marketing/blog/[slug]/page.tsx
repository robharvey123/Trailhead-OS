import Link from 'next/link'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { headers } from 'next/headers'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import PlanIcon from '@/components/marketing/PlanIcon'
import Reveal from '@/components/marketing/Reveal'
import RelatedPosts, {
  blogTrackOf,
  postsForTrack,
} from '@/components/marketing/RelatedPosts'
import { blogMarkdownClassName, formatBlogDate } from '@/lib/blog'
import {
  getPublishedBlogPostBySlug,
  getPublishedBlogPosts,
} from '@/lib/db/blog-posts'
import { createClient } from '@/lib/supabase/server'
import { buildMarketingHref, isLocalDevelopmentHost } from '@/lib/site'
import { buildMetadata, absoluteUrl } from '@/lib/seo'
import { BlogPostingJsonLd, BreadcrumbJsonLd } from '@/components/JsonLd'

// Rendered per request, never prerendered. The page (and the marketing layout)
// read headers() and the cookie-bound Supabase client, so generateStaticParams
// made every post a static route that threw DYNAMIC_SERVER_USAGE at runtime:
// each post, and every unknown slug, returned a 500 instead of the post or a 404.
export const dynamic = 'force-dynamic'

/**
 * Each post belongs to one business. Studio posts link only to /studio and
 * consulting posts only to /consulting, so each section builds its own
 * topical cluster instead of the two pulling search intent across each other.
 */
function blogPostTrack(tags: string[]) {
  const track = blogTrackOf(tags)
  if (track === 'studio') {
    return {
      key: track,
      href: '/studio',
      label: 'Bespoke software development',
      contactTrack: 'studio',
    }
  }
  if (track === 'consulting') {
    return {
      key: track,
      href: '/consulting',
      label: 'NGP and FMCG consulting',
      contactTrack: 'commercial',
    }
  }
  return null
}

function stripLeadingTitle(body: string) {
  return body.replace(/^\s*#\s[^\n]*\n+/, '')
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}): Promise<Metadata> {
  const { slug } = await params
  try {
    const post = await getPublishedBlogPostBySlug(slug)
    if (!post) return {}
    return buildMetadata({
      title: post.title,
      description: post.excerpt ?? post.title,
      path: `/blog/${post.slug}`,
      type: 'article',
      publishedTime: post.published_at ?? undefined,
      modifiedTime: post.updated_at ?? post.published_at ?? undefined,
      authors: ['Rob Harvey'],
      keywords: post.tags,
    })
  } catch {
    return {}
  }
}

export default async function MarketingBlogPostPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const host = (await headers()).get('host') || ''
  const isLocalhost = isLocalDevelopmentHost(host)
  const supabase = await createClient()
  const post = await getPublishedBlogPostBySlug(slug, supabase).catch(
    () => null
  )

  if (!post || !post.published) {
    notFound()
  }

  const track = blogPostTrack(post.tags)
  const related = track
    ? postsForTrack(
        await getPublishedBlogPosts({}, supabase).catch(() => []),
        track.key,
        { excludeSlug: post.slug, limit: 3 }
      )
    : []

  return (
    <>
      <Reveal>
        <article className="pt-8 pb-16 md:pt-12 md:pb-20">
          <div className="bay">
            <BlogPostingJsonLd
              title={post.title}
              description={post.excerpt ?? post.title}
              url={absoluteUrl(`/blog/${post.slug}`)}
              datePublished={post.published_at ?? post.created_at}
              dateModified={
                post.updated_at ?? post.published_at ?? post.created_at
              }
            />
            <BreadcrumbJsonLd
              items={[
                { name: 'Blog', path: '/blog' },
                { name: post.title, path: `/blog/${post.slug}` },
              ]}
            />

            {/* The filing block sits in the gutter beside the piece, the way a
              drawing's revision data sits beside the drawing. */}
            <div className="bay-code bay-code-lead">
              <Link
                href={buildMarketingHref('/blog', isLocalhost)}
                className="plan-label inline-flex items-center gap-2 text-[var(--ink-2)] transition-colors hover:text-[var(--flash)]"
              >
                <PlanIcon name="left" size={13} />
                All posts
              </Link>
              <div className="mt-6 border-t border-[var(--hair)] pt-3">
                <p className="plan-data text-[var(--ink-3)]">FILED</p>
                <p className="plan-data mt-1 text-[var(--ink-2)]">
                  {formatBlogDate(post.published_at)}
                </p>
                {post.tags.length ? (
                  <>
                    <p className="plan-data mt-4 text-[var(--ink-3)]">TAGS</p>
                    <p className="plan-data mt-1 text-[var(--ink-2)]">
                      {post.tags.join(' · ').toUpperCase()}
                    </p>
                  </>
                ) : null}
                <p className="plan-data mt-4 text-[var(--ink-3)]">BY</p>
                <p className="plan-data mt-1 text-[var(--ink-2)]">ROB HARVEY</p>
              </div>
            </div>

            <div className="min-w-0">
              <h1
                className="max-w-[20ch] text-[clamp(2rem,4.4vw,3.5rem)] leading-[0.98] font-bold"
                style={{ fontStretch: '80%', letterSpacing: '-0.02em' }}
              >
                {post.title}
              </h1>

              {post.excerpt ? (
                <p className="plan-lede mt-6 border-b border-[var(--hair)] pb-8">
                  {post.excerpt}
                </p>
              ) : null}

              <div className={`mt-8 ${blogMarkdownClassName}`}>
                {/* The page already prints the title as its H1. Posts written in
                  the editor often open with the same "# Title" line, and any
                  other "#" heading would be a second H1, so the leading title
                  is dropped and the rest demoted to H2. */}
                <ReactMarkdown
                  components={{ h1: 'h2' }}
                  remarkPlugins={[remarkGfm]}
                >
                  {stripLeadingTitle(post.body)}
                </ReactMarkdown>
              </div>

              <div className="ticket mt-14 max-w-md">
                <p className="plan-data text-[var(--ink-3)]">
                  WRITTEN BY THE OPERATOR, NOT A CONTENT TEAM
                </p>
                <div className="ticket-rule flex flex-wrap items-center gap-x-6 gap-y-3">
                  <Link
                    href={buildMarketingHref(
                      track
                        ? `/contact?track=${track.contactTrack}`
                        : '/contact',
                      isLocalhost
                    )}
                    className="flash"
                  >
                    Start a conversation
                    <PlanIcon name="right" />
                  </Link>
                  {track ? (
                    <Link
                      href={buildMarketingHref(track.href, isLocalhost)}
                      className="plan-label inline-flex items-center gap-2 text-[var(--ink-2)] transition-colors hover:text-[var(--flash)]"
                    >
                      {track.label}
                      <PlanIcon name="right" size={13} />
                    </Link>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </article>
      </Reveal>
      <RelatedPosts
        posts={related}
        heading="Read next"
        code="NEXT"
        note="Same section"
        isLocalhost={isLocalhost}
      />
    </>
  )
}
