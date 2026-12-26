// The Reel video parser and rules (_shared/video-meta.ts) over small real MP4s
// (tests/fixtures/reels, made with ffmpeg: a plain colour and a tone). The rule
// cases are shared with the database's reel_video_problems
// (supabase/tests/sandbox/facebook_reels.test.sql).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { measureVideo, reelVideoProblems, sha256Of } from "../supabase/functions/_shared/video-meta.ts";
import { durationLabel, isVideoMedia, reelFileProblem } from "../src/lib/reels.ts";

const file = (n) => new Uint8Array(readFileSync(new URL(`./fixtures/reels/${n}`, import.meta.url)));
const cases = JSON.parse(readFileSync(new URL("./fixtures/reel-video-cases.json", import.meta.url)));

test("a standard MP4 is measured from its bytes and passes the Reel rules", async () => {
  const b = file("good.mp4");
  const r = measureVideo(b);
  assert.deepEqual(r, { ok: true, meta: { content_type: "video/mp4", bytes: b.length, width: 540, height: 960, raw_width: 540, raw_height: 960,
    rotation: 0, duration_ms: 3500, video_codec: "avc1", audio_codec: "mp4a" } });
  assert.deepEqual(reelVideoProblems(r.meta), []);
  assert.equal(await sha256Of(b), createHash("sha256").update(b).digest("hex"));
});

test("a phone video stored sideways is measured as it is shown", () => {
  const r = measureVideo(file("rotated.mp4"));
  assert.deepEqual([r.meta.width, r.meta.height, r.meta.raw_width, r.meta.raw_height], [540, 960, 960, 540]);
  assert.deepEqual(reelVideoProblems(r.meta), []);
});

test("square and short videos are measured and refused by the rules", () => {
  assert.deepEqual(reelVideoProblems(measureVideo(file("square.mp4")).meta), ["A Reel is vertical 9:16; this video is 720×720."]);
  assert.deepEqual(reelVideoProblems(measureVideo(file("short.mp4")).meta), ["A Reel runs 3 to 90 seconds; this video runs 1.5."]);
});

test("another codec is read from the sample table, never assumed", () => {
  const b = file("good.mp4");
  const at = Buffer.from(b).indexOf("avc1", Buffer.from(b).indexOf("stsd"));
  b.set(new TextEncoder().encode("hvc1"), at);
  assert.deepEqual(reelVideoProblems(measureVideo(b).meta), ["A Reel's video is H.264; this one is hvc1."]);
});

test("QuickTime, fragmented, cut-off and non-video files are not measured", () => {
  assert.match(measureVideo(file("quicktime.mov")).reason, /QuickTime/);
  assert.match(measureVideo(file("fragmented.mp4")).reason, /fragmented/);
  const good = file("good.mp4");
  for (const n of [0, 7, 40, 500, good.length - 1]) assert.equal(measureVideo(good.slice(0, n)).ok, false, `cut at ${n}`);
  assert.equal(measureVideo(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1])).ok, false);
});

test("damaged bytes never throw", () => {
  const good = file("good.mp4");
  for (let i = 0; i < 1500; i++) { const b = good.slice(); b[(i * 7919) % 1600] = (i * 31) & 255; measureVideo(b); }
});

for (const c of cases) test(`Reel rule: ${c.name}`, () => assert.deepEqual(reelVideoProblems(c.video), c.problems));

test("the app's quick check and labels", () => {
  assert.equal(reelFileProblem({ name: "a.mp4", type: "video/mp4", size: 10 }), null);
  assert.match(reelFileProblem({ name: "a.mov", type: "video/quicktime", size: 10 }), /MP4/);
  assert.match(reelFileProblem({ name: "a.mp4", type: "video/mp4", size: 60 * 1048576 }), /60\.0 MB; the limit is 50 MB/);
  assert.equal(durationLabel(65_400), "1:05"); assert.equal(durationLabel(null), null);
  assert.equal(isVideoMedia({ kind: "video" }), true); assert.equal(isVideoMedia({ kind: "photo", mime_type: "image/jpeg" }), false);
});
