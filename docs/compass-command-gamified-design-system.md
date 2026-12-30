# Compass Command gamified visual system — design review 01

## Direction
One shared design language across Executive OS, Compass CRM and Compass Connect: the **work tells the story**. Strong navy hero, light blue ground, rich orange primary actions, warm soft orange alternative actions, white rounded cards, generous spacing, clearly labeled counts and state-specific tinted tiles. No decorative mountains, generic points, leaderboards, invented achievements or unverified business metrics. Color supports labels and icons, never substitutes for them.

| Token | Hex | Role |
| --- | --- | --- |
| Navy | #102B4E | headings and structure |
| Light blue | #E8F2FF | calm canvas and informational cards |
| Rich orange | #C64B10 | primary actionable control, white text |
| Soft orange | #FFF0D9 | warm alternative, navy text |
| Teal | #0B5C57 / #CAF5EC | engagement / in progress |
| Green | #166534 / #DCFCE7 | verified success or clear |
| Violet | #6D28D9 / #EDE9FE | strategy / qualification |
| Gold | #854D0E / #FEF3C7 | review or due |
| Red | #9F1239 / #FFE4E6 | blocked / loss |

Adopt the same palette in Executive OS, authored separately; CSS variable names can differ but values, hierarchy, meaning and minimum 44px interactive targets should agree. Use semantic headings, explicit stage names, high-contrast focus ring, no meaning conveyed only by color, mobile 390px no overflow, preserve dense sortable/comparison tables instead of replacing them with tiles, respect reduced motion.

## Reviewable implementation
Main-based draft only, no roll-forward or production deploy. The team-only app shell (all 62 agency page routes share it) gets the scoped canvas, rounded surfaces, typography and larger main-nav controls. Customer portal, BHG, public pay/sign/checkout, login, print and isolated client preview shells have no theme wrapper and receive no accidental style or permission changes. Existing RLS, navigation/access logic, canonical record identities, data queries, forms and actions stay as-is. The exact first three representative entrypoints get shared hero, action, stat, stage and card classes:
- **Dashboard (/):** real client/pipeline/blocked/approval counts remain read-only, enlarged color-coded cards, needs-attention text, true launch progress ratios; existing click destinations remain.
- **Sales (/sales):** big stage filter tiles with unchanged actual counts including unknown, high contrast selected outline, search, original prospect cards, canonical edit and import. All suppression/qualification/status text and links preserved. Readiness does not imply permission to contact.
- **Internal Connect (/connect-agency):** same canonical Sales register, real read-only counts and stage links, unsuppressed next action cards, no new data; explicit disconnected provider features retain their existing warning. Buttons route only to authorized existing functionality.

No separate redesign of workflows, no provider activation, no new columns, no authentication or permission expansion. Exact synthetic browser suite verifies original routes, actual isolated Postgres/RLS, real admin/member/portal/anonymous identities, desktop/mobile visual structure, contrast, action hit areas, no horizontal page overflow and synthetic screenshot captures for review.

## Inventory and phased route coverage
Exact current CRM source tree (main 3552dded) contains 79 page files: 62 agency-shell routes (41 client-specific detail routes), ten portal pages, seven standalone/print pages. Component-level recipe first, then focused route-specific acceptance; do not claim each route has completed a bespoke redesign just because the shell changed.

| Family | Current source routes | Next acceptance |
| --- | --- | --- |
| Agency overview / Command | /, /command, /clients, /brief | Hero/action/stat treatment; client filters and service status unchanged; owner/admin and non-admin scopes |
| Prospecting / Connect | /sales, /sales/new, /sales/import, /sales/[id], /connect-agency | Detail stage progress, evidence and form readability; all field/rules/ownership/audit and suppression untouched |
| Delivery & control | /review, /review/blog-intake, /review/blog-intake/decisions, /review/blog-intake/headers, /production, /production/health, /citations | Queue cards + clear blocked/ready chips; tables retained; approvals, scheduling, publication and controls unchanged |
| Tasks & settings | /tasks, /tasks/[taskId], /settings, /settings/password, /settings/billing | Big main actions, readable validation; destructive/billing/security operations retain gates |
| Client overview / brand | client [id] root, foundation, onboarding, services, brand, brand/creative-preview, brand/creative-use, documents, agreements and agreement detail | Client-level hero, existing baseline/completion values, ensure no assumptions; test approved brand and upload/editor |
| Client growth & reporting | authority, growth, growth/report, growth-strategy, backlinks, keywords, maps, intelligence, reports, citations, citations/[locationId], citations/import | Actual coverage and trend cards; preserve tables, graph labels, map data and unknown/comparison semantics |
| Client execution | content, drafts/[draftId], social, social/[postId], social/style, planner, pipelines, plan, tasks, inquiries, inquiries/[inquiryId], inquiries/settings, communications/inbox, communications/numbers, communications/settings, communications/compliance, communications root, billing, workspace-preview | Shared actions/status chips, dense lists and form ergonomics; verify every approval/send/financial guard and canonical record/history |
| Client-facing portal / BHG | /portal including legacy leads-only, /portal/inquiries, /portal/inquiries/[inquiryId], /portal/billing, /portal/growth, /portal/rankings, /portal/reports, /portal/search, /portal/backlinks, /portal/work-log | Separate signed-in role review on isolated test identities; preserve legacy BHG flows and data; no rollout before approval |
| Standalone / auth / document | /login, /workspace-preview/[clientId], print brand board, /checkout/canceled, /checkout/complete, /pay/[token], /sign/[token] | Visuals specific to trust/compliance/print; keep current login/payment/sign paths and do not theme via global selector |
| Full Connect product (draft #296) | existing seven-tab local fictional demo, clean template, staff/intake/import/inbox rehearsals | Separate protected draft visual proof only. Reuse scoped tokens, preserve seven features, real-user permissions, no production merge, no live activation. Internal canonical agency route already separate from full product. |

Rollout order: first review these visual recipes with Tom; then apply to all agency route families with actual screen/accessibility checks. Owner/agency approval and independent QA for each release; portal/client visual rollout only through explicitly scoped shared product/template review, with BHG preserved. Executive OS own Today/Command and other route pass separate. Maintain old routes, forms, stage/status semantics and genuine progress, never create new data or pretend a draft works live.
