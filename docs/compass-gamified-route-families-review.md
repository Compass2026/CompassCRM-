# Compass gamified design review 02 — visual route families

Exact base: #298 c28b065bc816e47679d58cff0b013bd9990cbee1; same approved navy/light blue/rich orange/soft orange palette. Draft only, no production deployment. #299 seven-tab fictional template remains separate; #296 full Connect remains separate; organic ranking #300/#301 remain separate.

## What this increment covers

- All 62 agency shell routes: opt-in work area styling for existing card titles/surfaces, forms, standard primary buttons, focus, existing nav tabs and comparisons; no change to queries, permissions, actions, navigation destinations, status meaning, inputs, review history or dates.
- 41 client route families: shared client identity hero, preserved real client status and service-scope badges, original client preview permission and original client section navigation, 44px tabs and arrow controls. Individual client views retain their actual existing data and controls. Specific hero treatment for Growth Strategy, Inquiries and Planner; other existing detailed pages use shared shell/form/cards.
- Agency Clients, Review, Production, Tasks, Brief, Settings/password, Sales intake/detail/import, blog intake get focused heading panels or hero. Clients and Production gain visually distinct summary cards calculated from original already-loaded data, no fabricated measures. Control Center uses reviewed navy hero. Dense meaningful comparison tables preserved and horizontal table scrolling retained.
- Ten existing reporting portal routes opt in only after original reporting access checks. Shared portal styling applies to their existing safe data; tenant auth unchanged. Overview has a heading panel. Legacy leads-only WorkspaceShell is explicitly untouched. Public sign, checkout, payment, auth/login, print, isolated previews and separately deployed BHG remain untouched. Those standalones need separate design review if desired.

## Verification and limits

Existing CRM isolated Postgres/PostgREST/Chromium acceptance extended with route families at 1280/390 (Clients, Tasks, Review, Production, Brief, Settings password, client overview, Inquiries, Planner and full reporting portal), asserting shell, headings, mobile body fit; captures only synthetic pages. Existing Sales, Control Center, rankings, map, growth, strategy, blog, citation, portal scopes and actual review/action tests still run. Legacy portal and client-facing gates must pass. All 79 individual route files are not claimed as manually bespoke redesigned. No implementation of new full Connect functionality or migration; no live client data or provider actions.
