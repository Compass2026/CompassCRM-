# Compass workspaces switcher

The switcher is navigation only, not shared authentication or copied records. It renders exclusively inside the authenticated agency layout after the existing `team_members.role = admin` lookup. The existing `/connect-agency` page and sales RLS independently deny non-admins. Portal, client staff and demo shells are unchanged. Internal routes remain same origin; the Executive OS link is a plain HTTPS navigation with no referrer or token transfer. A separate login/MFA may be required.

Preview builds can optionally use the trusted branch-specific `COMPASS_SWITCHER_REVIEW_EXECUTIVE_ORIGIN` setting for a protected Executive OS review origin. It is ignored outside Vercel Preview. Do not configure a review origin until the exact deployment's protection and identity are validated. The production link always uses `https://executive.compassmarketing.ai/today`. Production release requires the shared Connect route to be released first; this draft targets its shared-core branch only.

Tests: existing Sales browser suite now checks the three buttons, real local route navigation, active state, 390-pixel and desktop layout, minimum touch target, mocked exact external navigation, non-admin and anonymous denial. CRM workspace browser suite verifies the client manager and salesperson never receive the switcher. No actual provider call or production data mutation.

The paired branch preview uses a reciprocal team-owned branch alias; review only. Browser CI intercepts the entire external Executive OS origin (including subresources) and confirms the navigation URL rather than contacting the production app.
