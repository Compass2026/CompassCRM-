import { test } from "node:test";
import assert from "node:assert/strict";
import { coreListReviewable } from "../src/lib/core-list-growth.ts";
const ids = Array.from({ length: 101 }, (_, i) => String(i + 1));
test("review UI allows 50-to-50 legacy and ordered growth, blocks invalid lengths/duplicates/stale prefix", () => {
  const base = ids.slice(0, 50);
  assert.equal(coreListReviewable(base, 50), true);
  assert.equal(coreListReviewable(ids.slice(1, 51), 50, base), true);
  for (const size of [51, 54, 75, 100]) assert.equal(coreListReviewable(ids.slice(0,size), size, base), true);
  for (const bad of [ids.slice(0,49), ids, [base[0], ...base], [...base].reverse().concat("51")]) {
    assert.equal(coreListReviewable(bad, bad.length, base), false);
  }
  assert.equal(coreListReviewable(ids.slice(0,51), 51), false);
  assert.equal(coreListReviewable(base, 50, ids.slice(0,54)), false);
  assert.equal(coreListReviewable(ids.slice(0,54), 53, base), false);
});
