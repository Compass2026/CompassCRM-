// Shared by upload, review and publisher. Accept only ordinary, non-fragmented
// vertical H.264 MP4s. A MIME header or a renamed file is not evidence.
export const MAX_REEL_BYTES = 24 * 1024 * 1024;

export function reelProblem(bytes: Uint8Array): string | null {
  if (!bytes.length || bytes.length > MAX_REEL_BYTES) return "Choose a Reel up to 24 MiB.";
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (at: number) => view.getUint32(at);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  type Box = { at: number; end: number; name: string };
  function boxes(parent: Box) {
    const list: Box[] = [];
    for (let pos = parent.at; pos < parent.end; ) {
      const size = u32(pos);
      if (size < 8 || pos + size > parent.end || list.length >= 4096) throw Error();
      list.push({ at: pos + 8, end: pos + size, name: tag(pos + 4) });
      pos += size;
    }
    return list;
  }
  function one(parent: Box, name: string, min = 0) {
    const found = boxes(parent).filter((b) => b.name === name);
    if (found.length !== 1 || found[0].end - found[0].at < min) throw Error();
    return found[0];
  }
  try {
    const root = { at: 0, end: bytes.length, name: "file" };
    const ftyp = one(root, "ftyp", 8);
    if (ftyp.at !== 8 || !/^(isom|iso[2-6]|mp4[12]|avc1)$/.test(tag(ftyp.at))) throw Error();
    one(root, "mdat", 1);
    const movie = one(root, "moov");
    if (boxes(movie).some((b) => b.name === "mvex")) throw Error();
    function duration(box: Box) {
      const v = bytes[box.at];
      if (v > 1 || box.end - box.at < (v ? 32 : 20)) throw Error();
      const scale = box.at + (v ? 20 : 12);
      const ticks = v ? Number(view.getBigUint64(scale + 4)) : u32(scale + 4);
      const seconds = ticks / u32(scale);
      if (!(seconds >= 3 && seconds <= 60)) throw Error();
    }
    duration(one(movie, "mvhd"));
    let videos = 0;
    for (const track of boxes(movie).filter((b) => b.name === "trak")) {
      const media = one(track, "mdia");
      const handler = tag(one(media, "hdlr", 12).at + 8);
      const samples = one(one(media, "minf"), "stbl");
      const description = one(samples, "stsd", 16);
      const entry = one({ ...description, at: description.at + 8 }, handler === "vide" ? "avc1" : "mp4a");
      if (u32(description.at + 4) !== 1) throw Error();
      if (handler === "soun") continue;
      if (handler !== "vide" || entry.end - entry.at < 78) throw Error();
      duration(one(media, "mdhd"));
      if (view.getUint16(entry.at + 24) !== 1080 || view.getUint16(entry.at + 26) !== 1920) throw Error();
      one({ ...entry, at: entry.at + 78 }, "avcC", 7);
      const tk = one(track, "tkhd", 84);
      if (
        u32(tk.end - 44) !== 65536 ||
        u32(tk.end - 28) !== 65536 ||
        u32(tk.end - 8) !== 1080 * 65536 ||
        u32(tk.end - 4) !== 1920 * 65536
      )
        throw Error();
      videos++;
    }
    if (videos !== 1) throw Error();
    return null;
  } catch {
    return "Use a 3 to 60 second 1080 × 1920 H.264 MP4 with optional AAC audio.";
  }
}
