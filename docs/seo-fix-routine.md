# SEO fix PRs routine

The "SEO fix PRs" Claude Code routine (trig_01GvDYh5hRb9fAy6dv5AnbV3) builds queued fixes from `seo_fixes` into pull requests. It runs at 08:52 Europe/London and whenever a Build button on /growth/fixes fires it through `lib/growth/fix-routine.ts`.

## How a Build press works

- **Build now** on one fix, **Build N now (one per site)** in the header, and **Build N ticked** on the tick bar all send the same text: `BUILD NOW`, the rules in `BUILD_NOW_RULES`, then one `fix <uuid>` line per fix.
- Those rules lift the one-PR-per-site limit for that run: every ticked fix gets its own branch (`claude/seo-fix-<first 8 of id>`) from the latest default branch and its own PR, even when one site has several. Up to `MAX_FIXES_PER_RUN` (10) per press.
- The 08:52 scheduled run keeps one open fix PR per site.
- The routine never merges. On a site with automatic SEO off, merging is Rob's approval. With it on, Trailhead OS merges under the rules in [seo-autopilot.md](seo-autopilot.md), and starts the routine itself with `AUTO_RULES` in place of `BUILD_NOW_RULES`.
- Every build records its test results and the live page to check on the `seo_fixes` row (`RECORD_RULES`).

## Stored prompt

The routine's stored prompt can only be edited on claude.ai (Code, Routines). The Build text above already carries the new rules, so the stored prompt does not need changing for multi-fix builds to work. To make the stored prompt match, replace its "ON-DEMAND RUNS" paragraph with:

> ON-DEMAND RUNS: if this run was started with extra text beginning "BUILD NOW" followed by lines "fix <uuid>", build exactly those fixes (STEP 1, then STEP 3 to 5 for each listed fix, in the order listed) instead of the STEP 2 pick. Rob picked them by hand, so the one-PR-per-site limit does not apply: each listed fix gets its own branch, claude/seo-fix-<first 8 characters of the fix id>, from the latest default branch, and its own PR, even if that site has several listed or already has a fix in building or pr_open. Only skip a listed fix whose status is no longer open, and say why in the delivery message. With no such text, this is the scheduled run: do every step.
