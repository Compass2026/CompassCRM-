// What an MP4's bytes say about it: display size, duration and codecs, read
// from the container's own boxes (ISO BMFF: ftyp, moov > mvhd / trak). Pure:
// no Deno, no network, no decoding, and no copy of the bytes (a Reel is tens of
// megabytes). Never trusts a file name or a content-type header.
//
// Used by source-assets (which records the measurement), post-publisher
// (which measures the approved bytes again before it sends them) and the app's
// upload form. The rules a Facebook Reel must meet live here too, so the three
// and the database (reel_video_problems in the facebook_reels migration) agree;
// tests/video-meta.test.mjs and the sandbox hold both to the same cases.

export type VideoMeta = {
  content_type: "video/mp4";
  bytes: number;
  // As displayed, after the track's rotation.
  width: number;
  height: number;
  raw_width: number;
  raw_height: number;
  rotation: 0 | 90 | 180 | 270;
  duration_ms: number;
  video_codec: string;
  audio_codec: string | null;
};

export type VideoRead = { ok: true; meta: VideoMeta } | { ok: false; reason: string };

type Box = { type: string; start: number; end: number };

const NOT_MP4 = "Not an MP4 file.";

function boxesIn(v: DataView, from: number, to: number): Box[] | null {
  const out: Box[] = [];
  let at = from;
  while (at < to) {
    if (to - at < 8) return null;
    let size = v.getUint32(at);
    const type = String.fromCharCode(v.getUint8(at + 4), v.getUint8(at + 5), v.getUint8(at + 6), v.getUint8(at + 7));
    let head = 8;
    if (size === 1) {
      if (to - at < 16) return null;
      const big = v.getBigUint64(at + 8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) return null;
      size = Number(big);
      head = 16;
    } else if (size === 0) size = to - at;
    if (size < head || at + size > to) return null; // truncated or corrupt
    out.push({ type, start: at + head, end: at + size });
    at += size;
  }
  return out;
}

const child = (v: DataView, b: Box, type: string) => boxesIn(v, b.start, b.end)?.find((x) => x.type === type) ?? null;

// mvhd and mdhd: {timescale, duration}, version 0 (32-bit) or 1 (64-bit).
function clock(v: DataView, b: Box): { timescale: number; duration: number } | null {
  const v1 = v.getUint8(b.start) === 1;
  if (b.end - b.start < (v1 ? 32 : 20)) return null;
  const timescale = v.getUint32(b.start + (v1 ? 20 : 12));
  const duration = v1 ? Number(v.getBigUint64(b.start + 24)) : v.getUint32(b.start + 16);
  return timescale > 0 ? { timescale, duration } : null;
}

function track(v: DataView, trak: Box) {
  const tkhd = child(v, trak, "tkhd");
  const mdia = child(v, trak, "mdia");
  const hdlr = mdia && child(v, mdia, "hdlr");
  const mdhd = mdia && child(v, mdia, "mdhd");
  const minf = mdia && child(v, mdia, "minf");
  const stbl = minf && child(v, minf, "stbl");
  const stsd = stbl && child(v, stbl, "stsd");
  if (!tkhd || !hdlr || !mdhd || !stsd) return null;
  const text = (at: number) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));
  const kind = text(hdlr.start + 8);
  const entry = boxesIn(v, stsd.start + 8, stsd.end)?.[0];
  return { kind, tkhd, mdhd, entry: entry ?? null };
}

export function measureVideo(b: Uint8Array): VideoRead {
  try {
    if (b.length < 16) return { ok: false, reason: NOT_MP4 };
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    if (String.fromCharCode(b[4], b[5], b[6], b[7]) !== "ftyp") return { ok: false, reason: NOT_MP4 };
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (brand === "qt  ") return { ok: false, reason: "This is a QuickTime (.mov) file; export it as an MP4." };
    const top = boxesIn(v, 0, b.length);
    if (!top) return { ok: false, reason: "The MP4 is cut off or corrupt." };
    const moov = top.find((x) => x.type === "moov");
    if (!moov || !top.some((x) => x.type === "mdat")) return { ok: false, reason: "The MP4 has no playable video in it." };
    if (child(v, moov, "mvex")) return { ok: false, reason: "This is a fragmented (streaming) MP4; export it as a standard MP4." };
    const traks = (boxesIn(v, moov.start, moov.end) ?? []).filter((x) => x.type === "trak").map((t) => track(v, t));
    const videos = traks.filter((t) => t?.kind === "vide");
    if (videos.length !== 1) return { ok: false, reason: videos.length ? "The MP4 has more than one video track." : "The MP4 has no video track." };
    const vid = videos[0]!;
    if (!vid.entry) return { ok: false, reason: "The MP4's video track cannot be read." };

    const k = clock(v, vid.mdhd);
    if (!k || k.duration <= 0) return { ok: false, reason: "The MP4 does not say how long it is." };
    // tkhd: ... matrix (36 bytes), width, height (16.16) close the box.
    const m = vid.tkhd.end - 44;
    if (m < vid.tkhd.start) return { ok: false, reason: "The MP4's video track cannot be read." };
    const sign = (at: number) => Math.sign(v.getInt32(at));
    const [a, bb] = [sign(m), sign(m + 4)];
    const rotation = a === 0 ? (bb > 0 ? 90 : 270) : a < 0 ? 180 : 0;
    const w = Math.round(v.getUint32(vid.tkhd.end - 8) / 65536);
    const h = Math.round(v.getUint32(vid.tkhd.end - 4) / 65536);
    const raw_width = v.getUint16(vid.entry.start + 24);
    const raw_height = v.getUint16(vid.entry.start + 26);
    if (!w || !h || !raw_width || !raw_height) return { ok: false, reason: "The MP4 does not say its size." };
    const turned = rotation === 90 || rotation === 270;
    return {
      ok: true,
      meta: {
        content_type: "video/mp4", bytes: b.length,
        width: turned ? h : w, height: turned ? w : h, raw_width, raw_height, rotation,
        duration_ms: Math.round((k.duration / k.timescale) * 1000),
        video_codec: vid.entry.type.trim(),
        audio_codec: traks.find((t) => t?.kind === "soun")?.entry?.type.trim() ?? null,
      },
    };
  } catch {
    return { ok: false, reason: "The MP4 is cut off or corrupt." }; // a read past the end
  }
}

// ── What a Facebook Reel's video must be ─────────────────────────────────────
// Zernio's Facebook documentation: one vertical (9:16) MP4, H.264, 3 to 90
// seconds. Zernio does not check the duration itself. The size limit is the
// private brand-assets bucket's own per-file limit.
export const REEL_MAX_BYTES = 50 * 1024 * 1024;
export const REEL_MIN_MS = 3_000;
export const REEL_MAX_MS = 90_000;
export const REEL_MIN_WIDTH = 540;
export const REEL_MIN_HEIGHT = 960;
export const REEL_ASPECT = 9 / 16;
export const REEL_ASPECT_TOLERANCE = 0.01;
export const REEL_VIDEO_CODECS = ["avc1", "avc3"];
export const REEL_AUDIO_CODECS = ["mp4a"];

export type ReelVideo = Pick<VideoMeta, "content_type" | "bytes" | "width" | "height" | "duration_ms" | "video_codec" | "audio_codec">;

export function reelVideoProblems(m: ReelVideo): string[] {
  const out: string[] = [];
  if (m.content_type !== "video/mp4") out.push("A Reel needs an MP4 video.");
  if (m.bytes > REEL_MAX_BYTES) out.push("The video is larger than 50 MB.");
  if (Math.abs(m.width / m.height - REEL_ASPECT) > REEL_ASPECT_TOLERANCE) out.push(`A Reel is vertical 9:16; this video is ${m.width}×${m.height}.`);
  else if (m.width < REEL_MIN_WIDTH || m.height < REEL_MIN_HEIGHT) out.push(`A Reel is at least 540×960; this video is ${m.width}×${m.height}.`);
  if (m.duration_ms < REEL_MIN_MS || m.duration_ms > REEL_MAX_MS) out.push(`A Reel runs 3 to 90 seconds; this video runs ${(m.duration_ms / 1000).toFixed(1)}.`);
  if (!REEL_VIDEO_CODECS.includes(m.video_codec)) out.push(`A Reel's video is H.264; this one is ${m.video_codec}.`);
  if (m.audio_codec && !REEL_AUDIO_CODECS.includes(m.audio_codec)) out.push(`A Reel's sound is AAC; this one is ${m.audio_codec}.`);
  return out;
}

// sha256 of the bytes as they are (no copy: a Reel is tens of megabytes).
export async function sha256Of(b: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", b as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
