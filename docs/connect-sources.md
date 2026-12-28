# Compass Connect source review

Phase 6 uses the existing pilot membership. Apply the migration before the app. No historical classifications, number assignments, publishing settings, advertising connections, call recording or alerts change. Do not create a fake production win.

## Review workflow

Keep all inquiries visible in Leads. Mark known internal tests explicitly. For a call and a form about one job, choose the earliest appropriate primary lead, link the other contact and record sales on the primary. Independent jobs stay separate even for the same customer. A later review can undo a link or a test. Reopen active sales and detach dependent contacts before excluding a primary. Keep both timelines.

The acquisition view counts independent leads. Intake counts each non-test contact, including linked contacts, in its own Central month. Qualification counts primary inquiries marked as opportunities, with linked contacts, or with an explicit estimate, win or loss. The current revision restates prior periods. A legacy closure implies no sale. Both views credit the primary exactly once by the recorded win date. Amounts represent agreed USD value. No inferred cash receipts, ad spend or ROI.

An explicit review on the primary wins, including an explicit Unknown. Otherwise use recognized evidence across the job and keep missing or conflicting sources Unknown. A website alone and a shared line do not identify acquisition. A saved page URL may carry UTM tags or a Google ad click ID. Never expose the raw query in the attribution panel. Validate tagged landing URLs survive navigation and form submission on each site before relying on automatic attribution. Example tags include utm_source=gbp, utm_source=facebook&utm_medium=social and utm_source=google&utm_medium=cpc. No inbox, dynamic number insertion, on-site cookie tracking or ad account ingestion in this release.

## Phone plan

Use customer-reported answers on the current shared number. Only after separate approval and verified routing, map a dedicated inbound number by client, destination and effective dates in connect_private.source_numbers. Preserve historical mappings, avoid overlapping windows and test the full route without changing recording controls. Two US local numbers for GBP and Google Ads would add $2.30 per month at $1.15 each before usage, forwarding, taxes and fees. Recheck https://www.twilio.com/en-us/voice/pricing/us at provisioning. No numbers ordered.

## Release checks

Run source, sales, pagination, portal privilege and CRM UI tests. Verify with the read-only pilot projection, then check the first real reviewed booking against both views. No source backfill based on contact information. Roll back the UI while preserving private review history and booking protections.
