import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connectRehearsalEnabled } from "@/lib/connect-rehearsal";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/tasks";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Compass Connect | Service inbox rehearsal", robots: { index: false, follow: false } };

type Incoming = { sid: string; phone: string; body: string; receivedAt: string; keyword: string | null };
type Outgoing = { intentId: string; phone: string; attempt: string; delivery: string; providerSid: string | null;
  receipts: { status: string; error: string | null; at: string }[] };
type Inbox = { inbound: Incoming[]; outbound: Outgoing[] };
type Client = Awaited<ReturnType<typeof createClient>>;
type RehearsalRpc = { rpc(name: "connect_service_sms_rehearsal_inbox", args: {p_binding: string}):
  PromiseLike<{data: unknown; error: unknown}> };
const card = "rounded-2xl border border-[#c2d4ea] bg-white p-4 shadow-sm sm:p-6";
const badge = "rounded-full border border-[#c2d4ea] bg-[#DCEEFF] px-3 py-1 text-sm font-semibold";
function parseInbox(value: unknown): Inbox | null {
  if (!value || typeof value !== "object") return null;
  const inbox = value as Partial<Inbox>;
  if (!Array.isArray(inbox.inbound) || !Array.isArray(inbox.outbound)) return null;
  if (inbox.inbound.some(i => !i || typeof i.sid !== "string" || typeof i.phone !== "string" ||
    typeof i.body !== "string" || typeof i.receivedAt !== "string")) return null;
  if (inbox.outbound.some(i => !i || typeof i.intentId !== "string" || typeof i.phone !== "string" ||
    typeof i.attempt !== "string" || typeof i.delivery !== "string" || !Array.isArray(i.receipts))) return null;
  return inbox as Inbox;
}
function asCentral(value: string) {
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? new Intl.DateTimeFormat("en-US",{
    timeZone:"America/Chicago",dateStyle:"medium",timeStyle:"short",
  }).format(d) + " CT" : "Time unknown";
}

export default async function ServiceInboxPage({params}:{params:Promise<{bindingId:string}>}) {
  const {bindingId} = await params;
  // Same loopback-only gate as the other isolated product rehearsals. An
  // environment flag cannot open a hosted database route. Then recheck
  // agency admin auth AND the DB RPC's independently scoped binding/role.
  if (!connectRehearsalEnabled() || !isUuid(bindingId)) notFound();
  const db: Client = await createClient();
  const {data:{user}} = await db.auth.getUser();
  if (!user) redirect("/login");
  const member = await db.from("team_members").select("id,role").eq("auth_user_id",user.id).maybeSingle();
  // Do not redirect staff/portal identities through the agency home, which
  // can sign them out. A denied inbox read must leave their session untouched.
  if (member.error || member.data?.role !== "admin") notFound();
  const result = await (db as unknown as RehearsalRpc).rpc("connect_service_sms_rehearsal_inbox",{p_binding:bindingId});
  const inbox = result.error ? null : parseInbox(result.data);
  if (!inbox) notFound();

  return <main className="min-h-screen bg-[#DCEEFF] p-4 text-[#112847] sm:p-8">
    <div className="mx-auto max-w-5xl space-y-5">
      <header className="rounded-3xl bg-[#112847] p-6 text-white">
        <Link className="inline-flex min-h-11 items-center text-blue-100 underline" href="/connect-agency">Back to agency workspace</Link>
        <p className="mt-3 text-sm font-bold uppercase tracking-wider text-[#FFE7D2]">Compass Connect · Isolated rehearsal</p>
        <h1 className="mt-2 text-3xl font-bold">Internal service inbox</h1>
        <p className="mt-2 text-blue-100">Synthetic records only. No outreach, real provider connection, or automated replies.</p>
        <span className="mt-3 inline-flex rounded-full bg-[#FFE7D2] px-3 py-2 font-semibold text-[#112847]">Sending off</span>
      </header>
      <section className={card} aria-label="Received service messages">
        <h2 className="text-xl font-bold">Received messages</h2>
        <p className="mt-1 text-sm">Unmatched contacts remain for review. An incoming message never grants consent.</p>
        {inbox.inbound.length ? <ul className="mt-4 divide-y divide-slate-200">{inbox.inbound.map(row =>
          <li key={row.sid} className="min-w-0 py-4">
            <div className="flex flex-wrap items-center gap-2"><strong>{row.phone}</strong>{row.keyword &&
              <span className={badge}>{row.keyword === "START" ? "START · transport only" : row.keyword}</span>}</div>
            <p className="mt-1 text-xs text-slate-600">{asCentral(row.receivedAt)}</p>
            <p className="mt-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{row.body}</p>
          </li>)}</ul> : <p className="mt-4 rounded-xl bg-slate-50 p-4">No messages recorded.</p>}
      </section>
      <section className={card} aria-label="Service delivery attempts">
        <h2 className="text-xl font-bold">Delivery attempts</h2>
        <p className="mt-1 text-sm">Delivery is based on scoped provider receipts, not an assumption. Uncertain sends are never retried automatically.</p>
        {inbox.outbound.length ? <ul className="mt-4 divide-y divide-slate-200">{inbox.outbound.map(row =>
          <li key={row.intentId} className="min-w-0 py-4">
            <strong>{row.phone}</strong><div className="mt-2 flex flex-wrap gap-2">
              <span className={badge}>Attempt: {row.attempt}</span>
              <span className={badge}>Delivery: {row.delivery}</span></div>
            {row.delivery === "conflict" && <p className="mt-2 rounded-xl bg-[#FFE7D2] p-3 font-semibold">Conflicting terminal receipts. Review required.</p>}
            {row.attempt === "uncertain" && <p className="mt-2 text-sm font-semibold">Provider acceptance not confirmed. Do not retry.</p>}
            {row.receipts.length > 0 && <ul className="mt-2 space-y-1 text-sm">{row.receipts.map((receipt,index) =>
              <li key={index}>{receipt.status} · {asCentral(receipt.at)}{receipt.error ? " · error "+receipt.error : ""}</li>)}</ul>}
          </li>)}</ul> : <p className="mt-4 rounded-xl bg-slate-50 p-4">No delivery attempts recorded.</p>}
      </section>
    </div>
  </main>;
}
