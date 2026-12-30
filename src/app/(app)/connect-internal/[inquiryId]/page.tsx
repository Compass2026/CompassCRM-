import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireHostedPilot, hostedBaseline } from "@/lib/connect-hosted";
import { isUuid } from "@/lib/tasks";
import { addInternalNote, changeInternalStatus } from "./actions";
export const dynamic="force-dynamic";
export const metadata:Metadata={title:"Compass Connect | Internal lead",robots:{index:false,follow:false}};
export default async function InternalLead({params,searchParams}:{params:Promise<{inquiryId:string}>;searchParams:Promise<{issue?:string}>}) {
  const {inquiryId}=await params;
  if (!isUuid(inquiryId)) notFound();
  const {db,id}=await requireHostedPilot();
  const baseline=await hostedBaseline(db,id);
  if (!baseline.baseline||baseline.unavailable) notFound();
  const result=await db.from("inquiries").select("id,name,email,phone,service_type,message,status,received_at").eq("client_id",id).eq("id",inquiryId).maybeSingle();
  if(result.error||!result.data)notFound();
  const row=result.data;
  const notes=await db.from("inquiry_notes").select("id,body,author_name,created_at").eq("client_id",id).eq("inquiry_id",inquiryId).order("created_at",{ascending:false}).limit(100);
  const {issue}=await searchParams;
  return <div className="space-y-5">
    <header className="game-hero"><p className="game-eyebrow">Compass Connect · Internal lead</p><h1>{row.name}</h1><p>{row.status} · {row.service_type||"No service recorded"}</p><Link className="game-action game-action-ghost mt-3" href="/connect-internal">Back to leads</Link></header>
    {issue&&<p role="alert" className="game-section">The change was not confirmed. Review the current record before retrying.</p>}
    <section className="game-section"><h2 className="game-section-title">Inquiry</h2><p>{row.email||"No email"}</p><p>{row.phone||"No phone"}</p><p className="whitespace-pre-wrap break-words mt-4">{row.message}</p><p className="text-sm mt-2">Provider messaging and call controls are not connected.</p></section>
    {baseline.baseline.operationsEnabled&&<section className="game-section"><h2 className="game-section-title">Update status</h2><form action={changeInternalStatus.bind(null,row.id,row.status)} className="mt-3 flex flex-wrap gap-3"><select aria-label="Lead status" name="status" defaultValue={row.status} className="rounded-xl border p-3"><option value="new">New</option><option value="contacted">Contacted</option><option value="closed">Closed</option></select><button className="game-action game-action-primary">Save status</button></form><p className="text-sm mt-2">Closed is not a booked sale.</p></section>}
    <section className="game-section"><h2 className="game-section-title">Notes</h2>
      {baseline.baseline.operationsEnabled&&<form action={addInternalNote.bind(null,row.id)} className="mt-3 grid gap-3"><label>New note<textarea name="note" required maxLength={5000} rows={4} className="block w-full rounded-xl border p-3"/></label><button className="game-action game-action-primary">Save note</button></form>}
      {notes.error?<p role="alert">Notes could not be loaded.</p>:notes.data?.length?<ul className="mt-4 divide-y">{notes.data.map(note=><li key={note.id} className="py-3"><p className="whitespace-pre-wrap break-words">{note.body}</p><p className="text-sm">{note.author_name}</p></li>)}</ul>:<p>No notes recorded.</p>}
    </section>
  </div>;
}
