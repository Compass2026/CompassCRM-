"use client";
import { useChannelPublisher } from "./channel-history";
import { useEffect, useState } from "react";

const errors: Record<string, string> = {
  email_not_ready: "Business email setup is still in progress.",
  recipient_suppressed:
    "Email to this address is blocked after a bounce or complaint. Contact Compass.",
  rate_limited: "Please wait a minute before sending another email.",
  wrong_google_account:
    "Choose the business email shown below when connecting Google.",
  missing_email_permissions:
    "Google did not grant both sending and reading permissions. Connect again and review the requested access.",
  permission_not_granted:
    "The connection was cancelled. You can try again when ready.",
  consent_required: "Google needs fresh permission. Connect again to continue.",
  reconnect_required: "The Gmail connection needs to be renewed.",
  forbidden: "Your account is not authorized for this action.",
  workspace_unavailable: "This workspace is currently unavailable.",
  send_uncertain_refresh_first:
    "The last send has an uncertain result. Refresh replies to check the provider before sending anything else.",
  request_uncertain_refresh:
    "The request timed out. Refresh replies to check its result before trying another send.",
  save_draft_first: "Save your draft before sending.",
  lead_email_required:
    "This inquiry needs a valid email address before you can email it.",
  lead_email_changed_contact_support:
    "This lead’s email changed. Contact Compass before continuing this conversation.",
  mailbox_not_configured: "Email setup is not available yet.",
  connect_mailbox_first: "Connect your business mailbox first.",
  gmail_unavailable:
    "Gmail could not complete that request. Your saved draft is still available.",
};
async function call(
  clientId: string,
  mode: string,
  rest: Record<string, unknown> = {},
) {
  const response = await fetch("/api/client-mailbox", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: clientId, mode, ...rest }),
  });
  const data = await response.json();
  if (!response.ok || data.error)
    throw new Error(
      errors[data.error] ||
        "That request could not be completed. Refresh and try again.",
    );
  return data;
}
export function MailboxConnection({
  clientId,
  onConnected,
}: {
  clientId: string;
  onConnected: (value: boolean) => void;
}) {
  const [status, setStatus] = useState<{
    email: string | null;
    connected: boolean;
  } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    call(clientId, "status")
      .then((s) => {
        if (active) {
          setStatus(s);
          onConnected(s.connected);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [clientId, onConnected]);
  return (
    <section
      aria-label="Email connection"
      className="mb-5 rounded-xl border border-slate-200 bg-white p-4 text-sm"
    >
      <p className="font-semibold">Lead email</p>
      <p className="mt-1 text-xs text-slate-600">
        {status
          ? `${status.email || "Business email"} · ${status.connected ? "Ready" : "Setup in progress"}`
          : error ? "Email status unavailable" : "Loading email settings…"}
      </p>
      <p className="mt-2 text-xs text-slate-500">
        Your regular business inbox stays separate. Replies to emails sent
        through Compass appear on the original lead.
      </p>
      {error && (
        <p role="alert" className="mt-2 text-xs text-red-700">
          {error}
        </p>
      )}
    </section>
  );
}
type Message = {
  id: string;
  sender: string;
  recipient: string;
  subject: string;
  body: string;
  status: string;
  delivery_status?: string | null;
  message_at: string;
  error_code: string | null;
};
type Snapshot = {
  draft: { body: string; revision: string } | null;
  messages: Message[];
  subject: string;
  synced_at: string | null;
  send_status?: string;
};
export function MailboxThread({
  readOnly = false,
  clientId,
  inquiryId,
  connected,
  recipient,
}: {
  clientId: string;
  readOnly?: boolean;
  inquiryId: string;
  connected: boolean;
  recipient: string | null;
}) {
  const [data, setData] = useState<Snapshot | null>(null),
    [body, setBody] = useState(""),
    [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  useEffect(() => {
    let active = true;
    call(clientId, "load", { inquiry_id: inquiryId })
      .then((s) => {
        if (active) {
          setData(s);
          setBody(readOnly ? "" : s.draft?.body || "");
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [clientId, inquiryId, readOnly]);
  const publishHistory = useChannelPublisher();
  useEffect(() => {
    if (data && publishHistory) publishHistory({mail:data.messages});
  },[data,publishHistory]);
  const dirty = body !== (data?.draft?.body || ""),
    uncertain = data?.messages.some((m) => m.status === "unknown");
  async function act(mode: string) {
    if (readOnly) return;
    setBusy(mode);
    setError("");
    setNotice("");
    try {
      // Reload stored replies even while outbound delivery is on hold.
      // Never initiate an OAuth sync for a disconnected mailbox.
      const operation = mode === "sync" && !connected ? "load" : mode;
      const snapshot: Snapshot = await call(clientId, operation, {
        inquiry_id: inquiryId,
        ...(mode === "save_draft" ? { body } : {}),
        ...(mode === "send" ? { revision: data?.draft?.revision } : {}),
      });
      setData(snapshot);
      if (snapshot.send_status==="accepted" || mode==="sync") window.dispatchEvent(new Event("compass-contact-check"));
      if (mode !== "sync" || !dirty) setBody(snapshot.draft?.body || "");
      setNotice(
        mode === "save_draft"
          ? "Draft saved."
          : mode === "sync"
            ? "Conversation refreshed."
            : snapshot.send_status === "accepted"
              ? "Email accepted. Delivery status will update when confirmed."
              : snapshot.send_status === "failed"
                ? "The email provider rejected the send. Your draft is saved."
                : "Send result is uncertain. Refresh replies before sending again.",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy("");
    }
  }
  return (
    <section aria-label="Lead email conversation" className="p-3">
      <div className="mb-3 flex flex-wrap justify-between gap-2 text-xs">
        <span>To: {recipient || "No email address provided"}</span>
        <button
          type="button"
          onClick={() => act("sync")}
          disabled={!data || !!busy}
          className="font-semibold text-blue-700 disabled:opacity-50"
        >
          {busy === "sync" ? "Refreshing…" : "Refresh replies"}
        </button>
      </div>
      <p className="mb-3 text-xs text-slate-500">
        Subject: {data?.subject || "Following up on your inquiry"}
      </p>
      <div
        className="max-h-96 space-y-3 overflow-y-auto"
        aria-label="Email history"
      >
        {data?.messages.map((m) => (
          <article key={m.id} className="rounded-lg bg-slate-50 p-3">
            <div className="flex flex-wrap justify-between gap-2 text-[11px] text-slate-500">
              <span>{m.sender}</span>
              <span>
                {m.delivery_status
                  ? m.delivery_status.replaceAll("_", " ")
                  : m.status === "accepted"
                    ? "Accepted for delivery"
                    : m.status === "received"
                      ? "Received"
                      : m.status === "unknown"
                        ? "Send uncertain"
                        : "Send failed"}
              </span>
            </div>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6">
              {m.body}
            </p>
            <p className="mt-2 text-[10px] text-slate-500">
              {new Date(m.message_at).toLocaleString()}
            </p>
          </article>
        ))}
        {data && !data.messages.length && (
          <p className="py-2 text-xs text-slate-500">
            No email conversation has been started from this inquiry yet.
          </p>
        )}
      </div>
      {!connected && (
        <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
          Sending is paused. You can save drafts and refresh this conversation
          to see replies already received.
        </p>
      )}
      {uncertain && (
        <p
          role="alert"
          className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-900"
        >
          A previous send has an uncertain result. Refresh replies to reconcile
          its result. New sends are blocked to prevent duplicates.
        </p>
      )}
      <label
        htmlFor={`email-draft-${inquiryId}`}
        className="mt-3 block text-xs font-medium"
      >
        Email draft
      </label>
      <textarea
        id={`email-draft-${inquiryId}`}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        disabled={!data || !!busy}
        rows={5}
        maxLength={10000}
        className="mt-2 w-full rounded-lg border border-slate-200 p-3 text-sm"
        placeholder="Write your reply…"
      />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <span className="text-[10px] text-slate-500">
          {dirty
            ? "Unsaved changes. Save before leaving this lead."
            : data?.draft
              ? "Draft saved to your account."
              : "Drafts are private to your account."}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={!recipient || !data || !!busy || !dirty}
            onClick={() => act("save_draft")}
            className="rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-40"
          >
            Save draft
          </button>
          <button
            type="button"
            disabled={
              !connected ||
              !data?.draft ||
              dirty ||
              !body.trim() ||
              !!busy ||
              uncertain
            }
            onClick={() => act("send")}
            className="rounded-lg bg-navy-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
          >
            {busy === "send" ? "Sending…" : "Send email"}
          </button>
        </div>
      </div>
      {notice && (
        <p role="status" className="mt-3 text-xs text-slate-600">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-xs text-red-700">
          {error}
        </p>
      )}
    </section>
  );
}
