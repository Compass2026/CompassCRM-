"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { registerReelVideoAction, reelUploadSlotAction } from "@/app/social-post-actions";
import { BRAND_BUCKET } from "@/lib/brand";
import { REEL_RULES, reelFileProblem } from "@/lib/reels";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

// A Reel's video, onto a draft: the browser fingerprints the file, uploads it
// straight to private storage at that fingerprint's address, and the
// source-assets function reads the stored bytes back, measures them and files
// the video before it is attached. What the browser says about the file is
// never recorded.
export function ReelUploader({ clientId, postId }: { clientId: string; postId: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<{ error?: string; text?: string }>({});
  const [busy, setBusy] = useState(false);
  const [, startTransition] = useTransition();

  async function upload() {
    const file = input.current?.files?.[0];
    if (!file) return setStatus({ error: "Choose an MP4 file." });
    const problem = reelFileProblem(file);
    if (problem) return setStatus({ error: problem });
    setBusy(true);
    try {
      setStatus({ text: "Fingerprinting the video…" });
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const sha256 = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
      const slot = await reelUploadSlotAction(clientId, postId, sha256);
      if (slot.error) return setStatus({ error: slot.error });
      if (slot.token && slot.path) {
        setStatus({ text: "Uploading…" });
        const { error } = await createClient().storage.from(BRAND_BUCKET)
          .uploadToSignedUrl(slot.path, slot.token, new Blob([file], { type: "video/mp4" }), { contentType: "video/mp4" });
        if (error) return setStatus({ error: `The upload did not finish: ${error.message}` });
      }
      setStatus({ text: "Checking the stored video…" });
      const done = await registerReelVideoAction(clientId, postId, sha256, file.name);
      if (done.error) return setStatus({ error: done.error });
      setStatus({ text: "Attached." });
      if (input.current) input.current.value = "";
      startTransition(() => router.refresh());
    } catch (e) {
      setStatus({ error: e instanceof Error ? e.message : "The upload failed." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1.5" data-reel-uploader>
      <Label htmlFor="reel-file">Upload the Reel&apos;s video</Label>
      <div className="flex flex-wrap gap-2">
        <Input id="reel-file" ref={input} type="file" accept="video/mp4,.mp4" disabled={busy} className="min-w-0 flex-1" />
        <Button type="button" variant="outline" disabled={busy} onClick={upload}>{busy ? "Working…" : "Upload"}</Button>
      </div>
      <p className="text-xs text-muted-foreground">{REEL_RULES}</p>
      {status.error && <p role="alert" className="text-sm text-red-700">{status.error}</p>}
      {status.text && !status.error && <p role="status" className="text-sm text-muted-foreground">{status.text}</p>}
    </div>
  );
}
