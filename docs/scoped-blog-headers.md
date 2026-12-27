# One-time blog header assignments

For an approved shared brand, an operator with database access first verifies owner authorization and the source files. Prepare a private blog_media.assignments record for each unused draft. Bind the client, site, service, workspace version, draft version, current content_draft_review_hash, exact alt text, original and derivative SHA-256 values, source category and a reference to the authority. Check for publication history, other owners, scheduled work and previous asset use before preparing. Keep live manifests outside source control.

A signed-in administrator can then use the header intake page with the standard manifest plus workspace (UUID) and media (illustration, client_photo or client_video). The page shows source category, title, version and alt text. The file goes through stored measurement and the ordinary editor. A conditional trigger records the signed-in actor on attachment. A failure may leave an unused upload. Inspect the draft and its stored file before retrying. Never substitute another file or override a stale version.

The assignment does not change workspace membership, creative library permission, post approval or scheduling. To withdraw an assignment, set its revoked_at and check the affected draft before proceeding. Removing an attached header is a separate editor action. Do not alter scheduled content.

For local verification run the sandbox blog_header_assignment.test.sql immediately after blog_intake.test.sql in an isolated migrated test database.
