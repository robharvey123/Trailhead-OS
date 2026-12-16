# Google Analytics 4 in Growth

Growth reads GA4 for every site through the Google Analytics Data API, signed in as the OS service account (`GOOGLE_DRIVE_SERVICE_ACCOUNT`, the same key as Google Drive: `trailhead-os-drive@trailhead-os-517217.iam.gserviceaccount.com`). No personal Google sign-in is involved.

- Cron: `/api/cron/ga4-sync`, daily 05:10 UTC (after the Search Console pull). Code: `lib/growth/ga4.ts`.
- Tables: `seo_ga4_daily` (90 days), `seo_ga4_summary` (exact 28-day totals, current and prior), `seo_ga4_breakdown` (channel, source / medium, landing page, event per window). SQL: `supabase/migrations/20261216230000_growth_ga4.sql`.
- Pages: Growth > Visitors (all sites), and a Visitors panel on each site page with channels, sources, landing pages, events and a check of key events against the enquiries that reached Leads.
- Windows: the 28 complete days ending yesterday vs the 28 before. GA4's automatic events (page_view, scroll, session_start and so on) are left out of the event list.

## One-off setup

1. Run the SQL above in the Supabase SQL editor.
2. Google Cloud project `trailhead-os-517217`, APIs and services, enable **Google Analytics Data API** and **Google Analytics Admin API** (Admin is only used to find each site's property from its web stream URL).
3. In GA4, for each property: Admin, Property access management, Add users, `trailhead-os-drive@trailhead-os-517217.iam.gserviceaccount.com`, role Viewer, notification off.
4. Open a site in Growth and press Refresh Analytics. The property ID is found and saved. If the lookup fails, type the property ID (Admin, Property details) in the site's Growth settings.

## Tracking that makes the numbers useful

- Mark each site's form submit event as a **key event** in GA4 (Admin, Events). Without it, Key events stays at 0 and the Leads check says so.
- Sites without a GA4 tag show as "Not linked" and are skipped quietly, not as errors.

## Daily search report

The 07:41 "Daily search report" scheduled task reads Supabase. To include GA4, add to its prompt (after the DATA SOURCE section):

> GA4 (optional, from the nightly /api/cron/ga4-sync at 05:10 UTC): seo_ga4_summary (site_id, period current|prior, date_from, date_to, users, new_users, sessions, engaged_sessions, engagement_rate, key_events) and seo_ga4_breakdown (site_id, period, kind channel|source|landing_page|event, key, users, sessions, engaged_sessions, key_events, event_count). Skip a site with no rows. Add Users, Sessions, Engagement rate and Key events (each vs prior) to the scorecard, and per site one line on the channel or landing page that moved most and any landing page with 20+ sessions and engagement under 40%. Compare key events with product_enquiries (product_slug engineer-os, mvp-cricket, mvp-golf, occurred_at in the window); flag a gap of more than 2 as a tracking problem. GA4 can drive a fix only when it points at a specific page (for example a high-traffic landing page with low engagement or no key events).
