# Authority Engine service packages

The internal package applies per eligible site. Each week includes three Facebook stills, two Facebook Reels, five Business Profile stills and three blogs. Each month includes one page refresh. Shared locations keep their existing caps. The package sets scope only. The weekly planner, campaign holds, account verification, client-specific approvals and publisher controls still govern delivery.

## Onboarding

Each new full-service client receives one assignment and a required scope check in the existing checklist. A teammate confirms the sites and exceptions with evidence. Until verified, the default cannot qualify the client for V3. For exceptions, leave the check unresolved or record why it does not apply. A map-tracking-only client gets neither automatic assignment nor enrollment. A later scope change or an existing client's checklist refresh cannot create a package by itself.

The team can see the assignment on Plan and Onboarding. The financial package field may still be empty. Never create a contract, price or Stripe subscription to clear a delivery check.

## Existing clients

Only a separately authorized transaction can assign a legacy account using owner_directive. Record the decision in source_ref and verify the client's full service scope, existing delivery standard, any exceptions and the entire current calendar first. Never record a fabricated sign-off on the client's onboarding checklist. Direct client and service API writes to the assignment table are disabled.

Use a reviewed operational update to set paused_at when needed. This blocks the package check without deleting the assignment. The scheduled monthly and weekly planners, the Wednesday drafting job, the weekly draft queue and the page refresh queue skip paused assignments. The pause does not change account status, edit existing work or revoke prior approval. Do not run manual planning for a paused client. Always reconcile existing jobs and external bookings separately. A package change cannot cancel a scheduled post.

## Multiple brands

Keep one client record and map each site to its approved brand workspace. Check the weekly report by brand, plus the monthly page refresh target by brand. Each workspace has its own complete target. Check verified destinations separately. Shared GBP overflow is the same account-wide number on each brand row. Never add those repeated numbers together. Keep unverified Facebook pages and over-capacity slots out of publishing.

## Release

Apply the package, service contract and package pause migrations in timestamp order before the web change. The independent service check is consumed by the V3 integration after both prerequisites exist. Preserve explicit exclusions and all rollout gates. The package migration does not deploy V3, generate tasks or make provider calls.

Run scripts/test-portal-sandbox.sh, npm run test:onboarding-ui and the client onboarding Node tests. Verify that initial assignments have no agreement events or planned posts. Test both full-service and map-tracking accounts. Keep customer data out of the repository.
