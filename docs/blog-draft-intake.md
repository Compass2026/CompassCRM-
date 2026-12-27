# Blog draft intake

An operator prepares a reviewed batch in the private blog_intake.items table. Keep article data and any customer records out of source control. Store only public article fields and internal content identifiers. Do not load raw customer messages. Use unique batch and article references. Check the client, site, active keyword, primary service, future duplicates and asset hashes before loading. Never replace an existing reference.

Visit /review/blog-intake?batch=YOUR-BATCH as a signed-in administrator. A preview does not create drafts. Opening the eligible items creates new, unplanned blog drafts and records the actor and time. It uses the same request boundary and normal team edit triggers as the editor. There are no worker tasks, claims of authorship by an external provider, final posts, approvals or schedules. Items without approved keyword mappings stay in intake. Existing drafts never get overwritten. If a linked draft goes away the receipt prevents accidental recreation.

Before review, check the article against the campaign, link applicable evidence in the editor, review media rights, attach a verified header and regrade the actual saved version. Verify the publication destination and future availability once separately authorized. No campaign, package, social, billing or publishing setup is part of this workflow.

The administrator action accepts only a prepared batch ID. Anonymous and service clients cannot execute the function. Portal users and ordinary members cannot reach the import. The private staging schema is not exposed via the Data API. If intake needs to stop, revoke execute on public.blog_draft_intake(text,boolean) from authenticated. Preserve records and drafts.

Run supabase/tests/sandbox/blog_intake.test.sql in an isolated replay as described by scripts/test-portal-sandbox.sh. The fixtures include a non-team refusal, read-only preview, duplicate detection, a pending keyword, a retry and checks for task and publication side effects.
