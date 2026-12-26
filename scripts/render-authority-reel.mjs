// Local production tool for new drafts. No credentials, network, database,
// provider access or automatic submission. Never rewrite an approved edit.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, extname } from "node:path";
import { reelProblem } from "../supabase/functions/post-publisher/reel.ts";

const [file, output] = process.argv.slice(2);
if (!file || !output || !output.endsWith(".mp4")) throw Error("Supply a brief JSON and a new .mp4 output path.");
const brief = JSON.parse(readFileSync(file, "utf8"));
const { slides, accent, seconds = 18 } = brief;
if (
  !Array.isArray(slides) ||
  slides.length < 3 ||
  slides.length > 6 ||
  !Number.isInteger(seconds) ||
  seconds < 12 ||
  seconds > 30 ||
  !/^[a-fA-F0-9]{6}$/.test(accent)
)
  throw Error("Use 3 to 6 slides, a six-digit brand color and 12 to 30 seconds.");
const dir = mkdtempSync(join(tmpdir(), "authority-render-"));
const sha = (b) => createHash("sha256").update(b).digest("hex");
const rate = 30;
const total = seconds * rate;
const base = Math.floor(total / slides.length);
const sources = [];
function copy(source, name, allowed) {
  if (!source?.rights?.trim() || !allowed.includes(extname(source.path).toLowerCase()))
    throw Error("Record local media and its rights.");
  const bytes = readFileSync(realpathSync(resolve(dirname(file), source.path)));
  const hash = sha(bytes);
  if (hash !== source.sha256) throw Error("Source file differs from the approved brief.");
  writeFileSync(join(dir, name), bytes, { flag: "wx" });
  sources.push({ sha256: hash, rights: source.rights });
}
try {
  const inputs = [],
    filters = [];
  for (const [i, slide] of slides.entries()) {
    const frames = i === slides.length - 1 ? total - i * base : base;
    const lines = slide.text.trim().split("\n");
    if (!lines[0] || lines.length > 3 || lines.some((s) => s.length > 21))
      throw Error("Use up to three short lines per slide.");
    copy(slide, "photo" + i, [".jpg", ".jpeg", ".png", ".webp"]);
    inputs.push("-i", "photo" + i);
    writeFileSync(join(dir, "copy" + i), lines.join("\n"));
    const zoom = i % 2 ? "1.06-0.06*on/" + frames : "1+0.06*on/" + frames;
    filters.push(
      `[${i}:v]scale=2160:3840:force_original_aspect_ratio=increase,crop=2160:3840,setsar=1,` +
        `zoompan=z='${zoom}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=${frames}:s=1080x1920:fps=30,` +
        "drawbox=x=56:y=1190:w=944:h=340:c=black@0.76:t=fill," +
        `drawbox=x=56:y=1190:w=12:h=340:c=0x${accent}:t=fill,` +
        `drawtext=fontfile=brand.ttf:textfile=copy${i}:expansion=none:fontsize=60:fontcolor=white:line_spacing=16:x=104:y=1360-text_h/2,` +
        `fade=in:n=5,fade=out:s=${frames - 5}:n=5,format=yuv420p[s${i}]`,
    );
  }
  copy(brief.font, "brand.ttf", [".ttf"]);
  copy(brief.logo, "logo.png", [".png"]);
  inputs.push("-i", "logo.png");
  filters.push(slides.map((_, i) => `[s${i}]`).join("") + `concat=n=${slides.length}:v=1:a=0[film]`);
  filters.push(`[${slides.length}:v]scale=290:170:force_original_aspect_ratio=decrease[brand]`);
  filters.push("[film][brand]overlay=64:175:repeatlast=1,format=yuv420p[out]");
  const audio = [];
  if (brief.audio) {
    copy(brief.audio, "sound", [".wav", ".mp3", ".m4a", ".aac"]);
    inputs.push("-i", "sound");
    audio.push("-map", `${slides.length + 1}:a:0`, "-c:a", "aac", "-af", `apad,afade=t=out:st=${seconds - 1}:d=1`);
  }
  execFileSync(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-filter_complex_threads",
      "2",
      ...inputs,
      "-filter_complex",
      filters.join(";"),
      "-map",
      "[out]",
      ...audio,
      "-t",
      String(seconds),
      "-c:v",
      "libx264",
      "-threads",
      "2",
      "-preset",
      "veryfast",
      "-crf",
      "20",
      "-maxrate",
      "5500k",
      "-bufsize",
      "6M",
      "-movflags",
      "+faststart",
      "render.mp4",
    ],
    { cwd: dir },
  );
  const result = readFileSync(join(dir, "render.mp4"));
  const error = reelProblem(result);
  if (error) throw Error(error);
  writeFileSync(output, result, { flag: "wx" });
  console.log(JSON.stringify({ status: "draft", seconds, sha256: sha(result), sources }));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
