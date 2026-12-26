"use client";

import { useActionState, useState } from "react";
import {
  approvePostAction,
  createPostAction,
  linkAssetAction,
  linkClaimAction,
  markPublishedAction,
  rejectPostAction,
  schedulePostAction,
  updatePostAction,
  type PostFormState,
} from "@/app/social-post-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { REJECTION_CATEGORIES, rejectionLabels } from "@/lib/creative-post";
import {
  COPY_MAX,
  CRM_FACTS_HELP,
  intentHelp,
  platformLabels,
  POST_INTENTS,
  POST_PLATFORMS,
  POST_TYPES,
  type PostIntent,
  type PostPlatform,
} from "@/lib/social-posts";

const selectClass = "field w-full";

type Option = { id: string; label: string };

function FormMessage({ state }: { state: PostFormState }) {
  if (state.error) {
    return (
      <p role="alert" className="text-sm text-red-700">
        {state.error}
      </p>
    );
  }
  return null;
}

export type DraftValues = {
  platform: string;
  post_type: string;
  search_intent: string;
  copy: string | null;
  cta_type: string | null;
  cta_url: string | null;
  crm_facts_only: boolean;
  service_id: string | null;
  offer_id: string | null;
  keyword_id: string | null;
  notes: string | null;
  social_account_id?: string | null;
};

// New draft (no postId) or edit a draft. Frozen posts never render this.
export function PostDraftForm({
  clientId,
  postId,
  post,
  services,
  offers,
  keywords,
  locations = [],
}: {
  clientId: string;
  postId?: string;
  post?: DraftValues;
  services: Option[];
  offers: Option[];
  keywords: Option[];
  // The client's bound Business Profile locations. With two or more, a
  // Business Profile draft names one; with one, it goes there.
  locations?: Option[];
}) {
  const bound = postId
    ? updatePostAction.bind(null, clientId, postId)
    : createPostAction.bind(null, clientId);
  const [state, action, pending] = useActionState(bound, {});
  const [platform, setPlatform] = useState<PostPlatform>((post?.platform as PostPlatform) ?? "google_business");
  const [intent, setIntent] = useState<PostIntent>((post?.search_intent as PostIntent) ?? "informational");
  const [postType, setPostType] = useState(post?.post_type ?? "standard");
  const gbp = platform === "google_business";
  // Offers are Business Profile posts, Reels Facebook posts.
  const types = POST_TYPES.filter((t) => t === "standard" || (t === "offer" ? gbp : platform === "facebook"));
  const reel = postType === "reel";

  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="platform">Platform</Label>
          <select
            id="platform"
            name="platform"
            value={platform}
            onChange={(e) => {
              setPlatform(e.target.value as PostPlatform);
              setPostType("standard");
            }}
            className={selectClass}
          >
            {POST_PLATFORMS.map((p) => (
              <option key={p} value={p}>
                {platformLabels[p].label}
              </option>
            ))}
          </select>
        </div>
        {gbp && locations.length > 1 && (
          <div className="space-y-1 sm:col-span-3">
            <Label htmlFor="social_account_id">Business Profile location</Label>
            <select
              id="social_account_id"
              name="social_account_id"
              defaultValue={post?.social_account_id ?? ""}
              className={selectClass}
              required
            >
              <option value="" disabled>Choose the location this post is for</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">
              This client has several connected locations. The post goes only to the one chosen here; a location that is not connected yet cannot be chosen.
            </p>
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor="post_type">Post type</Label>
          <select
            id="post_type"
            name="post_type"
            value={postType}
            onChange={(e) => setPostType(e.target.value)}
            className={selectClass}
            disabled={types.length === 1}
          >
            {types.map((t) => (
              <option key={t} value={t}>
                {t === "standard" ? "Standard" : t === "offer" ? "Offer" : "Reel (one vertical video)"}
              </option>
            ))}
          </select>
          {types.length === 1 && <input type="hidden" name="post_type" value="standard" />}
        </div>
        <div className="space-y-1">
          <Label htmlFor="search_intent">Search intent</Label>
          <select
            id="search_intent"
            name="search_intent"
            value={intent}
            onChange={(e) => setIntent(e.target.value as PostIntent)}
            className={selectClass}
          >
            {POST_INTENTS.map((i) => (
              <option key={i} value={i}>
                {i[0].toUpperCase() + i.slice(1)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{intentHelp[intent]}</p>

      <div className="space-y-1">
        <Label htmlFor="copy">Copy</Label>
        <Textarea id="copy" name="copy" rows={5} maxLength={COPY_MAX} defaultValue={post?.copy ?? ""} required />
      </div>

      {intent === "navigational" && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="crm_facts_only" defaultChecked={post?.crm_facts_only ?? false} className="mt-1" />
          <span>
            <span className="font-medium">CRM facts only</span>
            <span className="block text-xs text-muted-foreground">{CRM_FACTS_HELP}</span>
          </span>
        </label>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="service_id">Service</Label>
          <select id="service_id" name="service_id" defaultValue={post?.service_id ?? ""} className={selectClass}>
            <option value="">None</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="offer_id">Offer</Label>
          <select id="offer_id" name="offer_id" defaultValue={post?.offer_id ?? ""} className={selectClass}>
            <option value="">None</option>
            {offers.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="keyword_id">Keyword</Label>
          <select id="keyword_id" name="keyword_id" defaultValue={post?.keyword_id ?? ""} className={selectClass}>
            <option value="">None</option>
            {keywords.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {!reel && <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <div className="space-y-1">
          <Label htmlFor="cta_type">Button</Label>
          <select id="cta_type" name="cta_type" defaultValue={post?.cta_type ?? ""} className={selectClass}>
            <option value="">None</option>
            {["LEARN_MORE", "CALL", "BOOK", "ORDER", "SIGN_UP", "SHOP"].map((c) => (
              <option key={c} value={c}>
                {c.replace("_", " ").toLowerCase()}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="cta_url">Link</Label>
          <Input id="cta_url" name="cta_url" type="url" placeholder="https://" defaultValue={post?.cta_url ?? ""} />
        </div>
      </div>}

      <div className="space-y-1">
        <Label htmlFor="notes">Notes</Label>
        <Input id="notes" name="notes" defaultValue={post?.notes ?? ""} />
      </div>
      <p className="text-xs text-muted-foreground">
        {reel
          ? "Upload the Reel's video on the post page once the draft exists. A Reel has no button."
          : <>Images come from the client&apos;s brand assets; add them on the post page once the draft exists.</>}
      </p>

      <FormMessage state={state} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {postId ? "Save draft" : "Create draft"}
        </Button>
        {state.ok && <span className="text-sm text-muted-foreground">Saved.</span>}
      </div>
    </form>
  );
}

export function LinkClaimForm({ clientId, postId, claims }: { clientId: string; postId: string; claims: Option[] }) {
  const [state, action, pending] = useActionState(linkClaimAction.bind(null, clientId, postId), {});
  if (claims.length === 0) {
    return <p className="text-xs text-muted-foreground">No other usable claims on file for this client.</p>;
  }
  return (
    <form action={action} className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <Label htmlFor="claim_id">Link a claim</Label>
          <select id="claim_id" name="claim_id" className={selectClass} defaultValue="">
            <option value="" disabled>
              Confirmed or sourced claims…
            </option>
            {claims.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" variant="outline" disabled={pending}>
          Link
        </Button>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

// A one-button step (submit, withdraw, revise, reopen, unschedule).
export function PostStepButton({
  action,
  label,
  variant = "default",
  confirm,
}: {
  action: (prev: PostFormState) => Promise<PostFormState>;
  label: string;
  variant?: "default" | "outline" | "destructive" | "secondary";
  confirm?: string;
}) {
  const [state, run, pending] = useActionState(action, {});
  return (
    <form
      action={run}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
      className="space-y-1"
    >
      <Button type="submit" variant={variant} disabled={pending}>
        {label}
      </Button>
      <FormMessage state={state} />
    </form>
  );
}

export function ReviewForms({
  clientId,
  postId,
  submittedAt,
  ready,
  hasCreative = false,
}: {
  clientId: string;
  postId: string;
  submittedAt: string;
  ready: boolean;
  hasCreative?: boolean;
}) {
  const [approveState, approve, approving] = useActionState(
    approvePostAction.bind(null, clientId, postId, submittedAt),
    {}
  );
  const [rejectState, reject, rejecting] = useActionState(
    rejectPostAction.bind(null, clientId, postId, submittedAt),
    {}
  );
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <form action={approve} className="space-y-2">
        <Label htmlFor="approve_note">Approve</Label>
        <Textarea id="approve_note" name="review_note" rows={2} placeholder="Optional note" />
        <p className="text-xs text-muted-foreground">
          Approving says every fact in the copy is backed by a linked claim or, for a “CRM facts only” post, by what the
          CRM stores. It does not publish anything.
        </p>
        <Button type="submit" disabled={approving || !ready}>
          Approve
        </Button>
        <FormMessage state={approveState} />
      </form>
      <form action={reject} className="space-y-2">
        <Label htmlFor="reject_note">Reject</Label>
        <Textarea id="reject_note" name="review_note" rows={2} placeholder="What needs to change (required)" required />
        {hasCreative && (
          <fieldset className="space-y-1 text-sm" data-rejection-category>
            <legend className="text-xs text-muted-foreground">What is rejected</legend>
            <div className="flex flex-wrap gap-3">
              {REJECTION_CATEGORIES.map((c) => (
                <label key={c} className="flex items-center gap-1">
                  <input type="radio" name="rejection_category" value={c} required defaultChecked={c === "copy"} /> {rejectionLabels[c]}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <Button type="submit" variant="outline" disabled={rejecting}>
          Reject
        </Button>
        <FormMessage state={rejectState} />
      </form>
    </div>
  );
}

export function ScheduleForm({
  clientId,
  postId,
  fromPublish,
  defaultValue,
}: {
  clientId: string;
  postId: string;
  fromPublish: string;
  defaultValue?: string;
}) {
  const [state, action, pending] = useActionState(schedulePostAction.bind(null, clientId, postId, fromPublish), {});
  return (
    <form action={action} className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label htmlFor="scheduled_at">Publish at (Central)</Label>
          <Input id="scheduled_at" name="scheduled_at" type="datetime-local" defaultValue={defaultValue} className="w-56" required />
        </div>
        <Button type="submit" disabled={pending}>
          {fromPublish === "failed" ? "Retry at this time" : "Schedule"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Scheduling keeps the approval as it is. Business Profile posts go out through the publisher (every 5 minutes, when it is switched on for the client); other platforms get a “post this by hand” task at this time.
      </p>
      <FormMessage state={state} />
    </form>
  );
}

export function LinkAssetForm({ clientId, postId, assets, video = false }: { clientId: string; postId: string; assets: Option[]; video?: boolean }) {
  const [state, action, pending] = useActionState(linkAssetAction.bind(null, clientId, postId), {});
  if (assets.length === 0) {
    if (video) return null;
    return <p className="text-xs text-muted-foreground">No other brand assets on file. Add them on the Brand tab.</p>;
  }
  return (
    <form action={action} className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <Label htmlFor="brand_asset_id">{video ? "Or use a video already on file" : "Add a brand asset"}</Label>
          <select id="brand_asset_id" name="brand_asset_id" className={selectClass} defaultValue="">
            <option value="" disabled>
              {video ? "Videos…" : "Photos, logos, graphics…"}
            </option>
            {assets.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" variant="outline" disabled={pending}>
          Add
        </Button>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

// A social post a person published natively: record where and when. Not
// offered for Business Profile posts (the publisher's alone).
export function MarkPublishedForm({
  clientId,
  postId,
  fromPublish,
}: {
  clientId: string;
  postId: string;
  fromPublish: string;
}) {
  const [state, action, pending] = useActionState(markPublishedAction.bind(null, clientId, postId, fromPublish), {});
  return (
    <form action={action} className="space-y-2 rounded-md border p-3">
      <p className="text-sm font-medium">Published it by hand?</p>
      <div className="grid gap-2 sm:grid-cols-[1fr_14rem]">
        <div className="space-y-1">
          <Label htmlFor="published_url">Post link</Label>
          <Input id="published_url" name="published_url" type="url" placeholder="https://" required />
        </div>
        <div className="space-y-1">
          <Label htmlFor="published_at">Published at (Central)</Label>
          <Input id="published_at" name="published_at" type="datetime-local" required />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="external_post_id">Platform post id (optional)</Label>
        <Input id="external_post_id" name="external_post_id" />
      </div>
      <p className="text-xs text-muted-foreground">
        Only after it is live. The approval is checked again and stays as it is.
      </p>
      <Button type="submit" variant="outline" disabled={pending}>
        Mark published
      </Button>
      <FormMessage state={state} />
    </form>
  );
}
