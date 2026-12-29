// Draft-only internal service messaging adapter. Not an Edge Function entrypoint.
// No caller or provider is wired here. Reuse the Twilio SDK validator and
// existing keyword rules. Never route this campaign through legacy START
// handling (0063 grants consent on START, which is not this program's policy).
import { optOutFromTwilio, optOutKeyword } from "../../../src/lib/communications.ts";

export type Binding = {
  id: string; tenant: string; accountSid: string; serviceSid: string; number: string;
  inboundUrl: string; statusUrl: string; inboundEnabled: boolean;
};
export type Inbound = {
  bindingId: string; tenant: string; accountSid: string; serviceSid: string;
  sid: string; from: string; to: string; body: string; keyword: "STOP" | "START" | "HELP" | null;
  keywordConfirmed: boolean;
};
export type Receipt = {
  bindingId: string; tenant: string; accountSid: string; serviceSid: string;
  sid: string; from: string; to: string; status: string; errorCode: string | null;
};
export type Store = {
  binding(accountSid: string): Promise<Binding | null>;
  authToken(accountSid: string): Promise<string | null>;
  recordInbound(event: Inbound): Promise<void>;
  recordReceipt(event: Receipt): Promise<void>;
};
export type Validator = (token: string, signature: string, url: string, params: Record<string, string>) => boolean;
const ACCOUNT = /^AC[a-f0-9]{32}$/i, SERVICE = /^MG[a-f0-9]{32}$/i;
const MESSAGE = /^SM[a-f0-9]{32}$/i, PHONE = /^\+[1-9]\d{7,14}$/;
const sameSid = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const statuses = new Set(["accepted", "queued", "sending", "sent", "delivered", "undelivered", "failed", "canceled"]);
const reply = (code: number, body = "") => new Response(body, { status: code });
const received = () => new Response('<?xml version="1.0" encoding="UTF-8"?><Response></Response>', {
  status: 200, headers: { "content-type": "text/xml" },
});

// The route kind is supplied by a future fixed server route, never by a body.
// Compare the request path/query to the trusted, configured public callback
// path/query before SDK validation against the full configured public URL.
// The internal proxy host is intentionally ignored, not used as a signature base.
export async function receiveServiceSms(req: Request, kind: "inbound" | "status", store: Store, validate: Validator): Promise<Response> {
  if (req.method !== "POST") return reply(405);
  if ((req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() !== "application/x-www-form-urlencoded") return reply(415);
  const signature = req.headers.get("x-twilio-signature") ?? "";
  if (!signature) return reply(403);
  // Explicitly reject duplicate parameter names rather than validate a
  // lossy projection. Ordinary SDK form callbacks here use scalar parameters.
  const length = req.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > 32768)) return reply(413);
  let raw: string;
  try {
    const reader = req.body?.getReader();
    if (!reader) return reply(400);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > 32768) { await reader.cancel(); return reply(413); }
      chunks.push(next.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch { return reply(400); }
  const form = new URLSearchParams(raw), entries = [...form];
  if (entries.some(([key], i) => entries.findIndex(([other]) => other === key) !== i)) return reply(400);
  const p = Object.fromEntries(entries);
  if (!ACCOUNT.test(p.AccountSid ?? "") || !SERVICE.test(p.MessagingServiceSid ?? "") ||
      !MESSAGE.test(p.MessageSid ?? "") || !PHONE.test(p.From ?? "") || !PHONE.test(p.To ?? "")) return reply(403);
  // Conflicting legacy aliases must not be interpreted as the same receipt.
  for (const alias of ["SmsSid", "SmsMessageSid"]) if (p[alias] && !sameSid(p[alias], p.MessageSid)) return reply(400);
  try {
    const b = await store.binding(p.AccountSid);
    if (!b || !b.inboundEnabled || !sameSid(b.accountSid, p.AccountSid) ||
        !sameSid(b.serviceSid, p.MessagingServiceSid) ||
        (kind === "inbound" ? p.To !== b.number : p.From !== b.number)) return reply(403);
    const publicUrl = kind === "inbound" ? b.inboundUrl : b.statusUrl;
    const trusted = new URL(publicUrl), actual = new URL(req.url);
    // Supabase may strip its fixed /functions/v1 prefix inside the edge
    // runtime. This allows only that known exact equivalent path.
    const gatewayPath = trusted.pathname.startsWith("/functions/v1/") ? trusted.pathname.slice("/functions/v1".length) : trusted.pathname;
    if (trusted.protocol !== "https:" || trusted.username || trusted.password || trusted.hash ||
        (trusted.pathname !== actual.pathname && gatewayPath !== actual.pathname) || trusted.search !== actual.search) return reply(403);
    const token = await store.authToken(b.accountSid);
    if (!token || !validate(token, signature, publicUrl, p)) return reply(403);
    const common = { bindingId: b.id, tenant: b.tenant, accountSid: b.accountSid,
      serviceSid: b.serviceSid, sid: p.MessageSid.toUpperCase(), from: p.From, to: p.To };
    if (kind === "inbound") {
      // This registered use case is SMS only; media is not silently treated as text.
      if ((p.NumMedia ?? "0") !== "0" || typeof p.Body !== "string" || p.Body.length > 4096) return reply(400);
      const declared = optOutFromTwilio(p.OptOutType), keyword = optOutKeyword(p.Body);
      if (p.OptOutType !== undefined && !declared) return reply(400);
      // STOP wins any contradiction. Only a Twilio-confirmed START clears
      // transport blockade, never application consent. HELP never replies here.
      const effective = declared === "STOP" || keyword === "STOP" ? "STOP" : declared ?? keyword;
      await store.recordInbound({ ...common, body: p.Body, keyword: effective,
        keywordConfirmed: !!effective && effective === declared });
      return received();
    }
    const status = p.MessageStatus ?? p.SmsStatus ?? "";
    if (p.MessageStatus && p.SmsStatus && p.MessageStatus !== p.SmsStatus) return reply(400);
    if (!statuses.has(status) || (p.ErrorCode && !/^\d{1,12}$/.test(p.ErrorCode))) return reply(400);
    await store.recordReceipt({ ...common, status, errorCode: p.ErrorCode || null });
    return reply(200);
  } catch {
    // No body, phone, token, signature or error from the provider is echoed.
    // Retryable storage failures surface 500 to Twilio.
    return reply(500);
  }
}

export type ClaimedIntent = {
  intentId: string; bindingId: string; tenant: string; accountSid: string; serviceSid: string;
  number: string; to: string; body: string; statusUrl: string;
};
export type ClaimResult = { kind: "claimed"; intent: ClaimedIntent } | { kind: "blocked" | "already_claimed" };
export type SendOutcome = { kind: "accepted"; sid: string } | { kind: "rejected"; code: string } | { kind: "uncertain" };
export type SenderStore = {
  // Atomically claims a stored manual service-only intent AFTER rechecking
  // exact tenant/binding, operator approval, current consent and transport,
  // registration verification, and disabled-by-default sending flag.
  claim(tenant: string, intentId: string): Promise<ClaimResult>;
  finish(intent: ClaimedIntent, result: SendOutcome): Promise<void>;
};

// No provider implementation is instantiated; synthetic test only. Any
// timeout/throw/invalid response is uncertain (not a negative receipt).
// A crashed/uncertain/claimed attempt must never automatically be retried.
export async function sendServiceSms(tenant: string, intentId: string, store: SenderStore,
  provider: (intent: ClaimedIntent) => Promise<SendOutcome>): Promise<SendOutcome | { kind: "blocked" | "already_claimed" }> {
  const c = await store.claim(tenant, intentId);
  if (c.kind !== "claimed") return c;
  const i = c.intent;
  // Defense in depth: no dispatch if store erroneously returns foreign intent.
  if (i.tenant !== tenant || i.intentId !== intentId || !ACCOUNT.test(i.accountSid) ||
      !SERVICE.test(i.serviceSid) || !PHONE.test(i.number) || !PHONE.test(i.to) ||
      !i.body.trim() || i.body.length > 1600) return { kind: "uncertain" };
  let result: SendOutcome = { kind: "uncertain" };
  try {
    const outcome = await provider(i);
    if (outcome.kind === "accepted" && MESSAGE.test(outcome.sid)) result = { ...outcome, sid: outcome.sid.toUpperCase() };
    else if (outcome.kind === "rejected" && /^\d{1,12}$/.test(outcome.code)) result = outcome;
  } catch { /* uncertainty is not permission to retry */ }
  try { await store.finish(i, result); } catch { return { kind: "uncertain" }; }
  return result;
}
