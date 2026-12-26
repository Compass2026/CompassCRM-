// The app side of the post review gate (0045): which steps a person sees,
// how the draft form is read, and how history reads. The database enforces
// the same rules; tests/social-post-review-migration.test.mjs covers it.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  availableActions,
  canPublishByHand,
  topicProblem,
  describePostEvent,
  displayState,
  parsePostFields,
  postErrorMessage,
} from "../src/lib/social-posts.ts";

const form = (o) => (k) => (k in o ? o[k] : null);
const base = { platform: "google_business", search_intent: "informational", copy: "Family owned since 1998." };

test("a person sees only the steps the workflow allows", () => {
  const a = (r, p) => availableActions({ review_status: r, publish_status: p });
  assert.deepEqual(a("draft", "not_scheduled"), ["edit", "submit", "delete"]);
  assert.deepEqual(a("in_review", "not_scheduled"), ["approve", "reject", "withdraw"]);
  assert.deepEqual(a("rejected", "not_scheduled"), ["revise", "delete"]);
  assert.deepEqual(a("approved", "not_scheduled"), ["schedule", "reopen"]);
  assert.deepEqual(a("approved", "scheduled"), ["unschedule", "reopen"]);
  assert.deepEqual(a("approved", "failed"), ["schedule", "reopen"]);
  // Manual publication: social platforms only, never Business Profile.
  const on = (platform, p) => availableActions({ review_status: "approved", publish_status: p, platform });
  assert.ok(on("instagram", "not_scheduled").includes("mark_published"));
  assert.ok(on("facebook", "scheduled").includes("mark_published"));
  assert.ok(on("x", "failed").includes("mark_published"));
  assert.ok(!on("google_business", "not_scheduled").includes("mark_published"));
  // Business Profile goes out through the publisher only, now or on schedule.
  for (const p of ["not_scheduled", "scheduled", "failed"]) assert.ok(on("google_business", p).includes("publish_now"), p);
  for (const p of ["publishing", "published"]) assert.ok(!on("google_business", p).includes("publish_now"), p);
  assert.ok(!on("instagram", "not_scheduled").includes("publish_now"));
  assert.ok(!on("instagram", "publishing").includes("mark_published"));
  assert.ok(!availableActions({ review_status: "in_review", publish_status: "not_scheduled", platform: "instagram" }).includes("mark_published"));
  assert.deepEqual(["facebook", "instagram", "linkedin", "x", "tiktok", "google_business"].map(canPublishByHand), [true, true, true, true, true, false]);
  assert.deepEqual(a("approved", "publishing"), [], "nothing while the publisher works");
  assert.deepEqual(a("approved", "published"), [], "a published post is on record");
});

test("nothing past not_scheduled is offered without an approval", () => {
  for (const r of ["draft", "in_review", "rejected"]) {
    const acts = availableActions({ review_status: r, publish_status: "not_scheduled" });
    assert.ok(!acts.includes("schedule"), r);
  }
});

test("lists show the publishing state once a post is approved", () => {
  assert.equal(displayState({ review_status: "draft", publish_status: "not_scheduled" }).label, "Draft");
  assert.equal(displayState({ review_status: "approved", publish_status: "not_scheduled" }).label, "Approved");
  assert.equal(displayState({ review_status: "approved", publish_status: "scheduled" }).label, "Scheduled");
  assert.equal(displayState({ review_status: "approved", publish_status: "published" }).label, "Published");
});

test("the draft form mirrors the table rules in plain words", () => {
  assert.equal(parsePostFields(form({ ...base, platform: "myspace" })).error, "Pick a platform.");
  assert.match(parsePostFields(form({ ...base, search_intent: "buy" })).error, /search intent/);
  assert.match(parsePostFields(form({ ...base, copy: "   " })).error, /copy/);
  assert.match(parsePostFields(form({ ...base, copy: "x".repeat(3001) })).error, /under 3000/);
  assert.match(parsePostFields(form({ ...base, platform: "facebook", post_type: "offer" })).error, /Business Profile posts/);
  assert.match(parsePostFields(form({ ...base, post_type: "offer" })).error, /needs one of the client's offers/);
  assert.match(parsePostFields(form({ ...base, post_type: "event" })).error, /post type/, "Event posts are not in 0045");
  assert.match(parsePostFields(form({ ...base, crm_facts_only: "on" })).error, /navigational posts/);
  assert.match(parsePostFields(form({ ...base, cta_url: "http://a.example.test" })).error, /https/);
  assert.match(parsePostFields(form({ ...base, service_id: "not-a-uuid" })).error, /not valid/);

  const ok = parsePostFields(
    form({ ...base, search_intent: "navigational", crm_facts_only: "on", cta_url: "https://a.example.test/contact", notes: " " })
  );
  assert.ok(ok.ok);
  assert.equal(ok.value.crm_facts_only, true);
  assert.equal(ok.value.post_type, "standard");
  assert.equal(ok.value.notes, null);
  assert.equal(ok.value.service_id, null);
  assert.ok(!("asset_url" in ok.value), "media is post_assets only");
});

test("the topic a post needs before it leaves draft", () => {
  const t = (o) => topicProblem({ post_type: "standard", search_intent: "informational", service_id: null, offer_id: null, ...o });
  assert.match(t({}), /informational post needs an approved service/);
  assert.match(t({ search_intent: "commercial" }), /commercial post needs/);
  assert.equal(t({ service_id: "svc" }), null);
  assert.equal(t({ search_intent: "navigational" }), null, "brand-level navigational post");
  assert.match(t({ post_type: "offer" }), /offer post needs/);
  assert.equal(t({ post_type: "offer", offer_id: "o", search_intent: "transactional" }), null, "business-wide offer");
});

test("history names people by name and never shows an Auth UUID", () => {
  const names = new Map([["tm-1", "Tom Example"]]);
  assert.equal(
    describePostEvent({ kind: "approved", actor_kind: "team", actor_id: "tm-1", from_value: "in_review", to_value: "approved", detail: {} }, names),
    "Tom Example: Approved"
  );
  assert.equal(
    describePostEvent({ kind: "created", actor_kind: "worker", actor_id: null, from_value: null, to_value: "draft", detail: {} }, names),
    "Worker: Drafted"
  );
  // 20261020200000: a delegated edit names the assistant and the authorizing admin, not as the admin's own action.
  assert.equal(
    describePostEvent({ kind: "withdrawn", actor_kind: "assistant", actor_id: null, from_value: "in_review", to_value: "draft",
      detail: { edit: { receipt: "r-1", executed_by: "Claude via Executive OS", channel: "claude", authorized_by: "tm-1" } } }, names),
    "Claude via Executive OS (authorized by Tom Example): Withdrew it from review"
  );
  assert.equal(
    describePostEvent({ kind: "submitted", actor_kind: "assistant", actor_id: null, from_value: "draft", to_value: "in_review", detail: {} }, names),
    "An assistant: Submitted for review"
  );
  const lapse = describePostEvent(
    { kind: "grounding_lapsed", actor_kind: "system", actor_id: null, from_value: "approved", to_value: "in_review", detail: { problems: ["The offer is not confirmed."] } },
    names
  );
  assert.match(lapse, /^System: What the post stands on changed — The offer is not confirmed\. — Sent back to review\.$/);
  const recorded = describePostEvent(
    { kind: "grounding_lapsed", actor_kind: "system", actor_id: null, from_value: "approved", to_value: "approved", detail: { problems: ["x"] } },
    names
  );
  assert.match(recorded, /Recorded only/);
  assert.equal(
    describePostEvent({ kind: "rejected", actor_kind: "team", actor_id: "gone", from_value: null, to_value: null, detail: { note: "Too salesy" } }, names),
    "A former teammate: Rejected — “Too salesy”"
  );
});

test("database refusals read as instructions", () => {
  assert.equal(postErrorMessage('new row for relation "social_posts" violates check constraint "social_posts_execution_needs_approval"'), "Only an approved post can be scheduled.");
  assert.equal(postErrorMessage("insert or update on table \"post_claims\" violates foreign key constraint"), "That belongs to another client or no longer exists.");
  assert.equal(postErrorMessage("The post cannot be submitted: A commercial post needs at least one confirmed or sourced claim."),
    "The post cannot be submitted: A commercial post needs at least one confirmed or sourced claim.");
  assert.equal(postErrorMessage(undefined), "That did not work.");
});

test("a Reel is a Facebook post with no button", () => {
  const base = { platform: "facebook", post_type: "reel", search_intent: "navigational", copy: "Kitchens.", crm_facts_only: "on" };
  const parse = (o) => parsePostFields((k) => ({ ...base, ...o })[k] ?? null);
  assert.equal(parse({}).ok, true, JSON.stringify(parse({})));
  assert.match(parse({ platform: "google_business" }).error, /Reels are Facebook posts/);
  assert.match(parse({ platform: "instagram" }).error, /Reels are Facebook posts/);
  assert.match(parse({ cta_type: "LEARN_MORE" }).error, /no button or link/);
});
