## Wednesday blog preparation

The writing pass applies only to the Ginger Huff Interiors and BHG Safety
Partners blog pilot. The editorial standard below applies to all weekly
blogs, Facebook posts and Google Business Profile posts. Use the existing
plan and the client's approved standard. One BHG
website is one program. Never create a slot, change a plan date, backfill,
reopen a request or change an approval.

### Writing pass

1. Read `scripts/weekly-blog-pilot.sql` and run its SELECT in Compass. Filter
   by the run's client. Work each distinct task once in due-date order, one
   at a time. Repeat the read for that task before opening. A missing task
   is a skip, never a reason to use the legacy selector. Skip a duplicate
   plan ID or ambiguous site and report it. A blocked item must not prevent
   the next independent item from being checked.
2. Follow PB7's normal brief, claim, lint and submit protocol for each
   eligible task. Keep all existing stop conditions. Scope the approved
   keyword list, active service, evidence, CTA, internal links and domain
   to the exact workspace and its blog site. Use the brief's allowed URLs.
   Verify primary sources and keep only relevant links. Do not infer a
   service, client result, price or credential from generated brand copy.
3. Before submitting, look for a fitting, stored, measured, creative-use
   approved client photo. For an illustration require a stored, measured
   `social_post` with clear AI provenance, no false project claim, no
   disallowed usage and a visual match to this article. Inspect the image,
   do not infer fit from the label. Never reuse a hero or its hash on a
   different draft. For a workspace require that both the service and
   asset belong to that approved workspace. Do not edit its membership.
   Run `content_draft_hero_problems` with client, service, asset and
   descriptive alt text. Only if clear, pass `hero_asset_id` and `hero_alt`
   in the draft through check and submit. Otherwise submit eligible copy
   for review and mark the image as pending for the image pass.
4. Grade the actual saved article. Use the editorial standard below.
   Append one compact single-line `AE_BLOG_V1 ` JSON record to the source
   task's notes, preserving all existing text including its plan marker.
   Include draft_id, version, body_hash, review_hash, asset_id, scores
   (seven integers in rubric order, last null for missing image), one
   specific reason for each score, and outstanding issues. Only append
   when the same task is still in progress, its draft still in review
   with the same version, review hash and body hash, and this review
   hash has no record. Parameterize the values. If the update is refused,
   report that the grade is missing. Do not change task status or claims.
5. Report all draft IDs, versions, image gaps and exceptions per brand.
   Stop at review. Never approve, schedule, publish or contact anyone.

### Editorial standard

Score answer to search intent out of 25, evidence and authority 20, local
relevance 15, voice and clarity 15, conversion path 10, channel fit 10,
image fit 5. Use whole points within each limit. Sum the seven scores
out of 100. The minimum for approval-ready work is 85. Aim for 90 or
higher. A+ is 95 to 100, A is 90 to 94, B+ is 85 to 89, B is 80 to
84, C is 70 to 79 and F is below 70. No total
until the image has been seen. Recheck sources, actual CTA, destination,
duplication, plan state and factual accuracy independently of the points.
The final review must reread the exact current version and review hash.
If only the image changed, reassess its score on the actual attachment
and identify who reassessed it. Regrade other edits from the current
article. Never treat a lint pass as a grade.

Before submission, assess the actual copy and image against the rubric.
For an article or post below 85, identify the weak criteria and revise
the existing copy automatically. Recheck and rescore from the revised
work. Make up to two focused passes within existing retry limits. When
the image is pending, improve weak copy now and leave the total pending.
Keep the original IDs, keyword, destination, supported claims and image
association. Never add filler, invent evidence or raise a score merely
to reach the threshold. Record the changes and remaining weaknesses in
the run summary. Do not change approved or scheduled work.

Only label the verified final version approval-ready at 85 or above,
with all checks clear, an eligible attached image and no unresolved
issues that block publication. If a valid draft still falls short, keep
it in the normal editorial review process and report it separately with
the required fix. Never create a duplicate or reopen old tasks. Only
Tom can approve content. A passing grade never schedules or publishes it.

### Review boundary

The image preparation pass and Wednesday review run separately from
the writing routine. A missing image, pending change, mismatched site,
stale grade or publishing problem belongs in the exception list.
Generated images are editorial examples only. The owner sees the article,
summary, attached header, alt text, keyword, intent, metadata, sources,
grade, proposed time and exact destination before any decision. A review
packet or grade has no approval or publication authority.
