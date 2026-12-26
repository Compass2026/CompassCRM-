import test from "node:test";
import assert from "node:assert/strict";
import { canSelect, decision, reviewedFile } from "../src/lib/authority-calendar.ts";
import { providerConflict } from "../supabase/functions/post-publisher/authority-queue.ts";

const base = {
  id: "slot",
  post: "post",
  pin: "version",
  check_id: "quality",
  preview: "signed",
  media: { reel: { id: "video" } },
  grade: 85,
  format: "reel",
  review: "in_review",
  delivery: "not_scheduled",
};
test("calendar decisions bind review and QA revisions and omit preview URLs", () => {
  assert.deepEqual(decision(base), { id: "slot", pin: "version", check_id: "quality" });
  assert.equal(reviewedFile(base).id, "video");
  assert.equal(canSelect(base), true);
  for (const patch of [
    { grade: 84 },
    { issue: "Hold" },
    { review: "draft" },
    { delivery: "scheduled" },
    { preview: "" },
    { format: "gbp_still" },
    { media: null },
  ]) {
    assert.equal(canSelect({ ...base, ...patch }), false);
  }
});
test("queue scans all pages and distinguishes GBP locations sharing one account", async () => {
  const bound = { platform: "google_business", publish_account_id: "profile", publish_page_id: "locations/1" };
  const z = {
    calendar: async (from, to, page) => ({
      ok: true,
      json: {
        pagination: { pages: 2, page, total: 2 },
        posts: [
          {
            status: "scheduled",
            scheduledFor: "2027-03-15T15:00:00Z",
            platforms: [
              {
                platform: "googlebusiness",
                accountId: { _id: "profile" },
                platformSpecificData: { locationId: page === 1 ? "locations/2" : "locations/1" },
              },
            ],
          },
        ],
      },
    }),
  };
  assert.match(await providerConflict(z, bound, "2027-03-15"), /already occupies/);
  assert.equal(await providerConflict(z, { ...bound, publish_page_id: "locations/3" }, "2027-03-15"), null);
  assert.equal(await providerConflict(z, bound, "2027-03-16"), null);
  assert.match(
    await providerConflict({ calendar: async () => ({ ok: false }) }, bound, "2027-03-15"),
    /Cannot verify/,
  );
});
