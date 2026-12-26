"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import {
  canSelect,
  decision,
  formats,
  reviewedFile,
  type CalendarData,
  type Placement,
} from "@/lib/authority-calendar";
import { MAX_REEL_BYTES, reelProblem } from "../../../../../supabase/functions/post-publisher/reel";

async function verify(bytes: ArrayBuffer, reel: boolean) {
  const problem = reel && reelProblem(new Uint8Array(bytes));
  if (problem) throw Error(problem);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("");
}

export function Calendar({ client, name, data }: { client: string; name: string; data: CalendarData }) {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [filter, setFilter] = useState("all");
  const [confirm, setConfirm] = useState("");
  const rows = data.rows.filter(
    (r) =>
      filter === "all" ||
      filter === r.format ||
      (filter === "ready" && canSelect(r)) ||
      (filter === "issues" && r.issue),
  );
  const chosen = rows.filter((r) => selected.includes(r.id) && canSelect(r));
  const days = Array.from(new Set(rows.map((r) => r.day)));
  const available = rows.filter(canSelect);
  const act = async (action: string, items: Placement[], form?: FormData) => {
    if (busy || !items.length) return;
    setBusy(true);
    setMessage("");
    setConfirm("");
    try {
      const db = createClient();
      const payload = [];
      for (const row of items) {
        const entry = decision(row);
        if (action === "attach") {
          const file = form?.get("video");
          if (!(file instanceof File) || file.size > MAX_REEL_BYTES) throw Error("Choose an MP4 up to 24 MiB.");
          const hash = await verify(await file.arrayBuffer(), true);
          const path = client + "/" + row.post + "/" + hash + ".mp4";
          const bucket = db.storage.from("authority-reels");
          const { error } = await bucket.upload(path, file, { contentType: "video/mp4", upsert: false });
          if (error) {
            const existing = await bucket.download(path);
            if (!existing.data || (await verify(await existing.data.arrayBuffer(), true)) !== hash)
              throw Error(error.message);
          }
          payload.push({ ...entry, hash });
        } else if (action === "grade") {
          if (!row.preview) throw Error("A preview is required.");
          const res = await fetch(row.preview, { cache: "no-store" });
          if (
            !res.ok ||
            (await verify(await res.arrayBuffer(), row.format === "reel")) !== reviewedFile(row)?.content_hash
          )
            throw Error("Preview verification failed. Refresh the calendar and check the file.");
          payload.push({ ...entry, score: Number(form?.get("score")), evidence: String(form?.get("evidence")) });
        } else if (action === "reject") {
          payload.push({
            ...entry,
            category: String(form?.get("category")),
            feedback: String(form?.get("feedback")),
          });
        } else payload.push(entry);
      }
      const { error, data: count } = await db.rpc("authority_batch", {
        p_client: client,
        p_action: action,
        p_items: payload,
      });
      if (error) throw Error(error.message);
      setMessage(`${count} updated. Refreshing the calendar.`);
      setSelected([]);
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Request failed. Reload to verify the current status.");
    } finally {
      setBusy(false);
    }
  };
  if (!data.rows.length)
    return (
      <p>
        No V3 slots for this window.{" "}
        <Link className="underline" href={`/clients/${client}/planner`}>
          View existing plans
        </Link>
      </p>
    );
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        {Object.entries(formats).map(([key, label]) => {
          const slots = data.rows.filter((r) => r.format === key);
          return (
            <div className="surface p-4" key={key}>
              <div className="text-sm text-muted-foreground">{label}</div>
              <div className="text-xl font-semibold">
                {slots.filter((r) => r.delivery === "scheduled").length} scheduled
              </div>
              <div className="text-sm">
                {slots.length} planned ·{" "}
                {slots.filter((r) => r.delivery === "published" && r.live && r.external).length} verified ·{" "}
                {slots.filter((r) => r.delivery === "failed").length} failed
              </div>
            </div>
          );
        })}
      </div>
      <div className="sticky top-0 z-10 space-y-2 rounded-lg border bg-background p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="rounded border bg-background p-2 text-sm"
            aria-label="Show placements"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setSelected([]);
              setConfirm("");
            }}
          >
            <option value="all">All formats</option>
            {Object.entries(formats).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
            <option value="ready">Ready for decision</option>
            <option value="issues">Needs attention</option>
          </select>
          {data.owner && (
            <>
              <Button
                variant="outline"
                disabled={busy || !available.length || available.length > 100}
                onClick={() => {
                  setSelected(available.map((r) => r.id));
                  setConfirm("");
                }}
              >
                Select ready ({available.length})
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setSelected([]);
                  setConfirm("");
                }}
              >
                Clear
              </Button>
              <Button
                variant="outline"
                disabled={busy || !chosen.length || chosen.some((r) => r.review === "approved")}
                onClick={() => setConfirm("approve")}
              >
                Approve only
              </Button>
              <Button disabled={busy || !chosen.length} onClick={() => setConfirm("schedule")}>
                Approve &amp; schedule ({chosen.length})
              </Button>
            </>
          )}
        </div>
        {confirm && (
          <div className="space-y-2 text-sm">
            <strong>
              {name} · {chosen.length} selected ·{" "}
              {confirm === "schedule" ? "10 AM Central on the dates below" : "Approval only. No scheduling."}
            </strong>
            <ul className="max-h-40 overflow-auto">
              {chosen.map((r) => (
                <li key={r.id}>
                  {r.day} · {formats[r.format]} · {r.account?.name} ({r.account?.target}) · {r.grade}/100
                </li>
              ))}
            </ul>
            <Button disabled={busy} onClick={() => act(confirm, chosen)}>
              {confirm === "schedule" ? "Confirm scheduling" : "Confirm approval"}
            </Button>
            <Button variant="ghost" onClick={() => setConfirm("")}>
              Cancel
            </Button>
          </div>
        )}
        <p role="status" className="text-sm">
          {busy ? "Checking the selected files and posts…" : message}
        </p>
      </div>
      {days.map((day) => (
        <section className="space-y-2" key={day}>
          <h2 className="font-semibold">
            {new Date(day + "T12:00:00Z").toLocaleDateString("en-US", {
              weekday: "long",
              month: "short",
              day: "numeric",
              year: "numeric",
              timeZone: "America/Chicago",
            })}{" "}
            · 10 AM Central
          </h2>
          <div className="grid items-start gap-4 lg:grid-cols-2">
            {rows
              .filter((r) => r.day === day)
              .map((r) => (
                <article key={r.id} className="surface space-y-3 p-4 text-sm">
                  <header className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 font-semibold">
                      {data.owner && canSelect(r) && (
                        <input
                          type="checkbox"
                          checked={selected.includes(r.id)}
                          disabled={busy || !!confirm}
                          onChange={(e) =>
                            setSelected(
                              e.target.checked ? [...selected, r.id] : selected.filter((id) => id !== r.id),
                            )
                          }
                        />
                      )}
                      {r.brand && r.brand + " · "}
                      {formats[r.format]}
                    </label>
                    <span className="rounded bg-muted px-2 py-1">
                      {(
                        (r.delivery && r.delivery !== "not_scheduled" ? r.delivery : r.review) || "planned"
                      ).replaceAll("_", " ")}
                    </span>
                  </header>
                  <p className="text-xs text-muted-foreground">
                    {r.account?.name ?? "Destination pending"} {r.account?.target} · {r.service} · {r.keyword}{" "}
                    {r.intent}
                  </p>
                  {r.preview &&
                    (r.media?.reel ? (
                      <video
                        controls
                        playsInline
                        preload="none"
                        className="mx-auto max-h-96 w-full bg-black"
                        src={r.preview}
                        aria-label="Play final Reel"
                      />
                    ) : (
                      <a href={r.preview} target="_blank" rel="noreferrer">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          loading="lazy"
                          className="max-h-72 w-full rounded bg-muted object-contain"
                          src={r.preview}
                          alt={r.topic}
                        />
                      </a>
                    ))}
                  <p className="whitespace-pre-wrap break-words">{r.caption || r.topic}</p>
                  <p className="break-all text-xs">
                    {r.cta} {r.url || r.target}
                  </p>
                  {r.grade !== null && (
                    <p className="font-medium">
                      QA {r.grade}/100 · {r.evidence}
                    </p>
                  )}
                  {r.issue && <p className="rounded bg-amber-50 p-2 text-amber-950">{r.issue}</p>}
                  {!r.preview && reviewedFile(r) && (
                    <p role="alert">Preview unavailable. Reload before approving.</p>
                  )}
                  {r.live && r.live.startsWith("https://") && (
                    <a className="underline" href={r.live} target="_blank" rel="noreferrer">
                      View published post · {r.external}
                    </a>
                  )}
                  {r.post && (
                    <Link className="underline" href={`/clients/${client}/social/${r.post}`}>
                      Open post
                    </Link>
                  )}
                  {r.post && r.format === "reel" && ["draft", "in_review", "rejected"].includes(r.review) && (
                    <form
                      className="space-y-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void act("attach", [r], new FormData(e.currentTarget));
                      }}
                    >
                      <label className="block text-xs">
                        1080 × 1920 MP4 · 3 to 60 seconds · 24 MiB maximum
                        <input
                          type="file"
                          name="video"
                          accept="video/mp4"
                          required
                          className="block w-full py-2"
                        />
                      </label>
                      <Button disabled={busy} variant="outline">
                        Attach Reel and submit for review
                      </Button>
                    </form>
                  )}
                  {r.review === "in_review" && (
                    <>
                      {!r.issue && r.preview && (
                        <details>
                          <summary className="cursor-pointer font-medium">Check creative and record score</summary>
                          <form
                            className="mt-2 space-y-2"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void act("grade", [r], new FormData(e.currentTarget));
                            }}
                          >
                            <p>
                              Check brand, source rights, accuracy, keyword, CTA, destination and final media. Play
                              the full Reel and check audio rights.
                            </p>
                            <input
                              required
                              className="w-full rounded border p-2"
                              name="score"
                              type="number"
                              min="0"
                              max="100"
                              placeholder="Score out of 100"
                              aria-label="Quality score"
                            />
                            <textarea
                              required
                              className="w-full rounded border p-2"
                              name="evidence"
                              minLength={6}
                              maxLength={1000}
                              placeholder="Source and quality notes"
                              aria-label="Source and quality notes"
                            />
                            <Button disabled={busy} variant="outline">
                              Verify file and save score
                            </Button>
                          </form>
                        </details>
                      )}
                      <details>
                        <summary className="cursor-pointer">Request changes</summary>
                        <form
                          className="mt-2 space-y-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void act("reject", [r], new FormData(e.currentTarget));
                          }}
                        >
                          <select name="category" className="rounded border bg-background p-2" aria-label="Revise">
                            <option value="copy">Copy</option>
                            {reviewedFile(r) && (
                              <>
                                <option value="creative">Media</option>
                                <option value="both">Both</option>
                              </>
                            )}
                          </select>
                          <textarea
                            className="w-full rounded border p-2"
                            name="feedback"
                            required
                            placeholder="What needs to change?"
                            aria-label="Feedback"
                          />
                          <Button disabled={busy} variant="outline">
                            Return for revision
                          </Button>
                        </form>
                      </details>
                    </>
                  )}
                </article>
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}
