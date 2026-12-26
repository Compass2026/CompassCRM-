// Facebook Reels in the app: what a Reel's video must be, in words, and the
// quick check before an upload starts. The source-assets function and the
// database measure the stored bytes and decide (video-meta.ts,
// reel_video_problems); nothing here is trusted.
import { REEL_MAX_BYTES } from "../../supabase/functions/_shared/video-meta.ts";

export const REEL_RULES =
  "One vertical 9:16 MP4 (1080×1920 is best, 540×960 at least), 3 to 90 seconds, H.264 video with AAC sound, up to 50 MB.";

export function reelFileProblem(file: { name: string; type: string; size: number }): string | null {
  if (file.type !== "video/mp4" && !/\.mp4$/i.test(file.name)) return "A Reel is an MP4 file. Export the video as MP4 (H.264) and try again.";
  if (file.size > REEL_MAX_BYTES) return `The video is ${(file.size / 1048576).toFixed(1)} MB; the limit is 50 MB. Export it smaller.`;
  if (file.size === 0) return "The file is empty.";
  return null;
}

export const isVideoMedia = (m: { kind?: string | null; mime_type?: string | null }) =>
  m.kind === "video" || !!m.mime_type?.startsWith("video/");

export function durationLabel(ms: number | null | undefined): string | null {
  if (!ms || ms <= 0) return null;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
