# Automatic SEO

Each site in Growth has an **Automatic SEO** switch (`seo_sites.auto_seo`, off for every new site). With it on, queued fixes are built, tested, merged, checked on the live page and undone if they break it, with nobody pressing anything. With it off, nothing is built or merged on that site until Rob presses a button on /growth/fixes.

## Who does what

- **The builder** is the "SEO fix PRs" Claude Code routine ([seo-fix-routine.md](seo-fix-routine.md)). It writes the code, runs the tests, opens one PR per fix and records the results on the `seo_fixes` row. It never merges.
- **Trailhead OS** decides and merges: `/api/cron/growth-autopilot`, every 10 minutes, in `lib/growth/autopilot/`. It needs `GITHUB_PUBLISH_TOKEN` (write access to each site repo) and the `SEO_FIX_ROUTINE_*` variables.
- **Rob** signs off the weekly plan on /growth/plan and decides anything held.

## What may merge by itself

All the rules are in `rules.ts` (pure, tested). Every one of these must hold:

- The PR comes from the site's own repo into its default branch, and is not a draft.
- `checks` records a passing build, and no failed typecheck, lint or test, for the PR's exact head commit.
- Every file is in that repo's `MARKETING_PATHS` and none match `BLOCKED` (logins, payments, prices, legal, data, build config, tracking). No deletions, 25 files at most.
- The added text brings no new price or customer claim.
- The builder set no `hold_reason`.

Anything else is held with a plain reason under **Your review**. A hold lifts when the PR gets a new commit. A new site repo merges nothing by itself until it has an entry in `MARKETING_PATHS`.

## After a merge

One change per site is in flight at a time. The run reads the page and the homepage, and a change is live as soon as its new wording shows. It waits for the Vercel commit status (or 20 minutes, if GitHub will not give it) before calling anything missing or broken. `live_check.deploy` on the row says what GitHub answered: `unknown` means the token cannot read commit statuses. A page that answers with an error, has lost its title or main heading, or carries noindex on two runs in a row is undone with GitHub's own revert, and Rob is emailed. If the new wording has not appeared within an hour it goes to Rob rather than being undone. A change already on its way is always finished, even if the switch goes off meanwhile.

## Did it help?

Once a day `outcome.ts` compares the page's Google numbers for the days before and after it went live, on the same searches and against the whole site's movement: a first look at 14 days, a verdict at 28. On automatic changes only, no difference queues one second attempt, and a clear fall is undone. At most one of each per site per day.

## The week

A Claude routine writes `seo_weekly_plans` each Monday as `proposed`: the review, a recommended focus per site and the work to queue. Nothing in it reaches `seo_fixes` until Rob signs it off on /growth/plan, where he can untick items or send it back with a note. The weekly email goes out on Monday from 08:00 London once the plan exists, or at 11:00 without it.

## Blog posts on trailheadholdings.uk

Posts live in `blog_posts`, so those fixes carry `content_change` instead of a PR. Trailhead OS applies it (each find must match exactly once), keeps the old text in `content_undo` and checks the page in the same way.

## Checks that need nobody

A `needs_rob` fix that carries `auto_job` is a check, not a job for Rob. It shows under **Checking by itself** and the cron works through it once a day (`jobs.ts` is the pure rules, `jobs-run.ts` does the reading). Checks only read, so they run whatever the site's switch says.

| `auto_job` | What happens | When it goes to Rob |
| --- | --- | --- |
| `{"kind":"index","paths":["/page"]}` | Asks Search Console (URL Inspection) whether each page is in Google's index, and closes once all are | After 14 days, as one list across all sites. **I've asked Google** starts another 14 days |
| `{"kind":"volumes","keywords":["..."]}` | Looks up UK search volumes in DataForSEO, within the site's research budget, and writes them to the note | If it cannot run for 14 days |
| `{"kind":"page_shows","pages":[{"path":"/page","expect":["exact phrase"]}]}` | Reads the live page for the phrases | Missing on two daily checks, or unreadable for 14 days |

Google has no way for an app to request indexing of ordinary pages, which is why a page it ignores still ends with Rob. A malformed `auto_job` counts as waiting on Rob, so nothing is lost.

A "New page for ..." fix is not queued from Research when a fix for the same search, however worded, is already waiting or built. The builder skips one that a page already covers.

## The agent

Automatic SEO is the `seo` agent on /agents (`agent.ts` is pure, `agent-run.ts` reads and writes).

- **Runs**: a pass is recorded when it did something, had a fault or was queued by hand. The same fault is one entry a day. The daily report and the weekly review record their own runs.
- **Queue run**: picked up by the next pass, within 10 minutes.
- **Pause**, **Pause all**, or a permission level below Auto low risk: nothing new is built, merged, measured, checked or emailed on any site. Changes already going live are still checked and undone if they break the page. Not being able to read the agent counts as paused. The buttons on /growth/fixes still work.
- The scorecard counts changes live, changes undone and pages improved from `seo_auto_events`.

The site switches in Growth still decide which sites it may touch.

## Following it

`seo_auto_events` logs every step. The cron reports to `cron_runs` as `growth-autopilot`.
