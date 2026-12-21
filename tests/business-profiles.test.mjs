import { test } from "node:test";
import assert from "node:assert/strict";
import { BUSINESS_PROFILES, INDUSTRY_PROFILES, accessSummary, assignedIndustryProfiles, profileUrl } from "../src/lib/business-profiles.ts";

test("the nine directories start unchecked, and exclusions do not inflate access", () => {
  assert.equal(new Set(BUSINESS_PROFILES.map((provider) => provider.key)).size, 9);
  for (const provider of BUSINESS_PROFILES) assert.ok(profileUrl(provider.setup, provider), provider.key);
  assert.deepEqual(accessSummary([]), { verified: 0, applicable: 9, unchecked: 9 });
  assert.deepEqual(accessSummary([
    { provider: "apple_business_connect", access_status: "verified" },
    { provider: "bing_places", access_status: "not_applicable" },
    { provider: "bbb", access_status: "no_access" },
    { provider: "nextdoor", access_status: "pending" },
  ]), { verified: 1, applicable: 8, unchecked: 5 });
});

test("profile URLs stay on the intended publisher and reject credentials", () => {
  const apple = BUSINESS_PROFILES.find((p) => p.key === "apple_business_connect");
  assert.equal(profileUrl("https://maps.apple.com/place?place-id=123", apple), "https://maps.apple.com/place?place-id=123");
  for (const url of [
    "javascript:alert(1)", "http://maps.apple.com/place", "https://maps.apple.com.evil.example/",
    "https://maps.apple.com@evil.example/", "https://user:pass@maps.apple.com/",
    "https://maps.apple.com:8080/", "https://maps.apple.com/?access_token=secret",
    "https://maps.apple.com/#session=secret", "https://maps.apple.com/\\evil.example/",
  ]) assert.equal(profileUrl(url, apple), null, url);
});


test("industry rows are optional and do not count towards the nine core profiles", () => {
  for (const provider of INDUSTRY_PROFILES) assert.ok(profileUrl(provider.setup, provider));
  assert.deepEqual(assignedIndustryProfiles([]), []);
  const rows = [{ provider: "houzz", access_status: "verified" }, { provider: "yelp", access_status: "no_access" }];
  assert.deepEqual(assignedIndustryProfiles(rows).map((p) => p.key), ["houzz"]);
  assert.deepEqual(accessSummary(rows), { verified: 0, applicable: 9, unchecked: 8 });
});
