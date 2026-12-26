# Authority Engine V3 review and release

## Delivery contract

An eligible brand site gets a Facebook still Monday, Wednesday and Friday, a Facebook Reel Tuesday and Thursday, and one GBP still each weekday. Scheduled times are 10 AM America/Chicago. The existing weekly blog target of three and monthly refresh target of one continue. The location cap stays at one GBP post per location per day. Do not move a post to a different account to fill a quota.

For three brands sharing one Google listing, track five Google posts per brand and check capacity at the listing level. The existing seven-day weekly planner can accommodate seven on one listing. V3 uses weekdays and permits five on that same listing. Both planners keep all fifteen targets visible. Additional work stays subject to readiness checks. Do not approve excess slots or treat them as delivered. Verify each Facebook Page before enabling a brand.

V3 adds a weekly standard to the existing planner. Adoption is forward only. A daily run plans through day 59, finishing the last calendar week, and opens social drafting tasks through day 45. The standard blog and refresh jobs retain their own timing. The worker receives the slot format, destination, core list and a brief. The campaign, 30-day QA and coverage checks, 21-day approval reminder, overdue deliveries and monthly review use Compass tasks. Revision tasks refer to the original draft. A teammate or a worker still needs to make the correction and resubmit it. No job grants approval.

The campaign brief should name the service, the market, an approved core keyword or supported child, its owner page, the desired action and the approved visual sources. Use different copy for Facebook and GBP. Keep generated imagery separate from evidence of completed client work. A gallery is not a before-and-after comparison.

## Protect work already in progress

1. Capture the current Compass slot IDs, account IDs, Central dates, holds, draft IDs and scheduled rows. Read the corresponding Zernio calendar separately, including Reels scheduled directly there. An empty Compass link alone proves nothing about delivery.
2. For a winter-style review archive run `python3 scripts/audit-authority-packet.py packet.zip snapshot.json` with Python 3.11 or later. The ZIP needs one file ending in Review-Calendar.csv, Asset-Checksums.csv and the referenced media. Supply a single-client snapshot with slots containing id, planned_date, channel, hold, social_post_id and queued rows containing day, platform, time (HH:MM Central), sha256, caption, destination_verified. Mark the destination verified only after matching the intended Page or location. The read-only report flags ambiguous entries and never treats a missing match as permission to post. Keep customer material and exports out of Git.
3. Preserve provider schedules, approvals, superseded drafts, holds and exceptions. Reconcile exact caption, destination, date and file digest. Never clear a hold or re-encode an approved file to make a count match. An owner-confirmed service assignment can cover an account without a billing package. New assignments need the verified onboarding item. Paused assignments and explicitly excluded services block enrollment. See the service package guide. The separate client approval exclusion is seeded where the account exists.
4. In the new calendar, check the final asset and the source and audio rights, record the QA evidence and score, then have the named owner review the explicit selection. A score below 85 cannot pass. Approval only and scheduling are separate choices. One stale item aborts the entire transaction. No release copies an approval from another post.

## Produce a Reel

An approved existing cut can go directly into its Reel slot. The upload and publisher read the MP4 container and verify SHA-256. Use 1080 × 1920 H.264 with optional AAC, 3 to 60 seconds and at most 24 MiB. Aim for 15 to 30 seconds for new work. Preview the entire file. Container validation alone cannot verify the content or rights.

For a new draft, run `node scripts/render-authority-reel.mjs brief.json new.mp4` with Node 24 and FFmpeg with drawtext and libx264. Work outside the repository. The local brief contains a six-digit hex accent without a hash, seconds (12 to 30), logo (PNG), font (TTF), optional audio (cleared local WAV, MP3, AAC or M4A) and three to six slides. Every source is an object with path, sha256 and rights. Each slide also has text, up to three lines of 21 characters. Use a hook first and a CTA last. Paths are relative to the brief. The renderer checks source digests and writes a new draft with a receipt on stdout. Review cropping, legibility and rights before attaching. Customer media and receipts stay private.

## Release order

**Deployment on hold.** Each step needs separate owner approval. The [remediation checklist](authority-remediation.md) takes precedence. The following steps describe a future release.

1. Review the migration and test against a nonproduction Supabase project with the same role grants. Deploy the updated post-publisher before activating any V3 slot. An older publisher cannot recognize a Reel snapshot. The change to Zernio access is a GET of a bounded date range. Test pagination, provider dates, multiple GBP destinations and conflicts using a read-only preflight. A missing or ambiguous provider response blocks sending. This check occurs at preflight and before first send. External bookings are not synced into the planner automatically.
2. Follow the [remediation and release gates](authority-remediation.md). The three installed package migrations must never be reapplied. Resolve the pending migration order before staging. Install the due view before deploying the new publisher. Keep V3 off and compare existing approvals, provider IDs and schedules before and after any approved release.
3. In a controlled migration set authority_rollout.approver to the verified owner's team_members.id, starts to a reviewed clear Monday, pilot_clients to the reviewed UUIDs and enabled to true. Leave all_eligible false during the pilot. Check exclusions before any expansion. Allow the daily job to enroll the pilot. Inspect tasks, social_slot_readiness, delivery_week_report and /review/calendar. Do not manually run the worker against production during a dry run.
4. Check stale grades, media replacement, pending changes, owner identity, duplicate provider work, timing and a failed upload in staging. After separate content authorization verify an actual provider ID and live URL. Only then expand enrollment. Monitor social_history_authority_performance. Missing measurements stay unknown. Existing history imports determine measurement coverage.
5. To pause, disable the rollout and inspect already claimed or externally scheduled work separately. Keep the Reel-aware publisher deployed while any Reel snapshot exists. Do not drop queues, rewrite history or unschedule previously approved campaigns. Disabling the switch blocks new V3 approvals and publisher claims. It cannot retract a request already sent or remove the underlying weekly standard. Fix forward after adoption.

## Review focus

- The QA and decision RPCs require a human team session. Approval and scheduling require the configured owner. The existing delegated approval path does not make V3 owner decisions automatically.
- Review the client service read against the entitlement view and the two additions to the team RPC allowlist. Billing tables, agreements and pricing are unchanged.
- The V3 sandbox checks the real eligibility functions using fictional onboarding and keyword records. The retry test runs the handler through PostgreSQL and PostgREST with simulated provider and storage endpoints. Live delivery remains unverified.
- The production queue and provider are independent systems. There is no cross-provider transaction. Do not run a second scheduler in parallel against an enrolled destination.

## Repeating the pre-release checks

- Run `scripts/test-portal-sandbox.sh` against a throwaway PostgreSQL installation. Check the Core 50 T1 assertion with its original 10-second limit, including the 180 eligible keywords, 24 off-list and 30 child keywords. The lookup migration filters equivalent keywords before brand resolution, materializes geography and uses indexed place lookups. It disables JIT only inside the small place lookup. No RLS policy, eligibility rule or performance budget changes.
- Run `node --test tests/post-publisher*.test.mjs tests/authority-calendar.test.mjs` for the local transport and calendar checks. Use a nonproduction publisher for upload, retry and send tests. The fake transport records each write locally.
- Use the installed publisher's preflight mode for one scheduled still on each network. Require a successful response with writes false, no blocking checks, the expected destination and a verified media digest. This only exercises the installed version.
- Test the new calendar guard against a read-only Zernio response with a known scheduled Reel and an adjacent free date. Keep account IDs consistently pseudonymized for offline replay. Test separate platform times, pagination, missing totals, a single location and another location on the same Google account. A read key with limited profile visibility cannot clear a different account. Repeat with the deployed candidate in staging before enabling any pilot.
