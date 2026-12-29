import type { Metadata } from "next";
import Link from "next/link";
import { salesAdminClient } from "@/lib/compass-sales-server";
import { salesStages,salesStageNames,salesStageColors,centralDate,money } from "@/lib/compass-sales";

export const dynamic="force-dynamic";
export const metadata:Metadata={title:"Compass Connect | Internal agency workspace",robots:{index:false,follow:false}};
const card="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5";
const linkClass="inline-flex min-h-11 items-center rounded-xl border border-blue-200 bg-white px-4 py-2 font-semibold text-[#112847] hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-blue-700";
const primary="inline-flex min-h-11 items-center rounded-xl bg-[#FFE7D2] px-4 py-2 font-bold text-[#112847] focus-visible:ring-2 focus-visible:ring-white";

export default async function CompassAgencyConnect(){
  // Same identity check and independently RLS-protected table as /sales.
  // This is an internal agency view, not a new CRM client or cloned pipeline.
  const db=await salesAdminClient();
  const today=centralDate();
  const [stageCounts,queue,unchecked,overdue]=await Promise.all([
    Promise.all(salesStages.map(async stage=>{
      const r=await db.from("compass_sales_prospects").select("id",{count:"exact",head:true}).eq("stage",stage);
      return [stage,r.error?null:r.count] as const;
    })),
    db.from("compass_sales_prospects").select("id,name,industry,city,state,stage,next_owner,next_action,due_on,conflict_status,architect_status,deal_value_cents")
      .is("suppressed_at",null).not("stage","in","(won,lost)").order("due_on",{ascending:true,nullsFirst:false}).order("updated_at",{ascending:false}).order("id").limit(20),
    db.from("compass_sales_prospects").select("id",{count:"exact",head:true}).is("suppressed_at",null).not("stage","in","(won,lost)").eq("conflict_status","unchecked"),
    db.from("compass_sales_prospects").select("id",{count:"exact",head:true}).is("suppressed_at",null).not("stage","in","(won,lost)").lt("due_on",today),
  ]);
  const counts=new Map(stageCounts);
  const sum=(stages:ReadonlyArray<typeof salesStages[number]>)=>stages.some(s=>counts.get(s)==null)?null:stages.reduce((n,s)=>n+(counts.get(s)??0),0);
  const open=sum(salesStages.filter(s=>s!=="won"&&s!=="lost"));
  const qualified=sum(["qualified","outreach_approved","contacted","responded","meeting_booked","proposal"]);
  const countText=(value:number|null)=>value===null?"—":String(value);
  return <div data-wide-page className="space-y-5 text-[#112847]">
    <header className="rounded-3xl bg-[#112847] p-6 text-white sm:p-8"><p className="text-xs font-bold uppercase tracking-widest text-[#FFE7D2]">Compass Connect · Internal agency workspace</p><h1 className="mt-2 text-3xl font-extrabold text-white">Compass Marketing</h1>
      <p className="mt-2 max-w-2xl text-blue-100">Work from the same Compass Sales records Scout and Architect already use. Client inquiries remain separate. No client account, duplicate prospect, or new access is created.</p>
      <div className="mt-4 flex flex-wrap gap-2"><Link className={primary} href="/sales">Open Compass Sales →</Link><Link className={primary} href="/sales/new">New prospect</Link><Link className="inline-flex min-h-11 items-center rounded-xl border border-blue-200/50 px-4 py-3 font-semibold text-white" href="/command">Command Center</Link></div></header>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Canonical agency sales summary">
      {[["Open prospects",open,"Not closed"],["Qualified onward",qualified,"Recorded qualification or later stage"],["Conflict unchecked",unchecked.error?null:unchecked.count,"Research only until cleared"],["Past due",overdue.error?null:overdue.count,"Open next action, before today"]].map(([label,value,detail])=><section key={label} className={card+" bg-[#DCEEFF]"}><h2 className="text-sm font-bold">{label}</h2><p className="mt-2 text-3xl font-extrabold">{countText(value as number|null)}</p><p className="mt-1 text-xs text-slate-600">{detail}</p></section>)}
    </div>
    <section aria-label="Canonical agency pipeline" className={card}><h2 className="text-xl font-bold">Sales pipeline</h2><p className="text-sm text-slate-600">Live stage counts from the existing sales register, not a second pipeline.</p><nav className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" aria-label="Open canonical sales stage">{salesStages.map(stage=><Link href={"/sales?stage="+stage} key={stage} className={"min-h-24 min-w-0 rounded-xl border p-3 font-semibold "+salesStageColors[stage]}><span className="block text-sm">{salesStageNames[stage]}</span><span className="mt-2 block text-2xl font-extrabold">{countText(counts.get(stage)??null)}</span></Link>)}</nav></section>
    <section className={card} aria-label="Agency next actions"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-xl font-bold">Needs attention</h2><p className="text-sm text-slate-600">Up to 20 unsuppressed open prospects, ordered by due date. A pending conflict is not permission to contact.</p></div><Link href="/sales" className={linkClass}>All prospects</Link></div>
      {queue.error?<p role="alert" className="mt-4 rounded-xl bg-orange-50 p-4">Couldn&apos;t load agency records. No empty count assumed.</p>:queue.data?.length?<ul className="mt-3 grid gap-3 lg:grid-cols-2">{queue.data.map(row=><li key={row.id}><Link href={"/sales/"+row.id} className="block min-h-24 rounded-xl border border-slate-200 p-4 hover:border-orange-400 focus-visible:ring-2 focus-visible:ring-blue-700"><div className="flex flex-wrap items-center justify-between gap-2"><strong className="break-words">{row.name}</strong><span className={"rounded-full border px-3 py-1 text-xs font-bold "+salesStageColors[row.stage]}>{salesStageNames[row.stage]}</span></div><p className="text-xs text-slate-600">{row.industry} · {row.city}, {row.state}</p><p className="mt-2 text-sm break-words">{row.next_action||"Next action not recorded"}</p><p className="text-xs text-slate-600">Owner {row.next_owner||"not assigned"} · {row.due_on||"No date"} · {money(row.deal_value_cents)}</p>{row.conflict_status!=="clear"&&<p className="mt-2 text-xs font-bold text-amber-900">{row.conflict_status==="blocked"?"Conflict blocked":"Conflict not checked"}</p>}<span className="mt-2 block text-sm font-bold text-blue-900">Open original prospect →</span></Link></li>)}</ul>:<p className="mt-3 rounded-xl bg-blue-50 p-4">No unsuppressed open prospects.</p>}
    </section>
    <section className={card}><h2 className="text-xl font-bold">Internal account setup</h2><p className="mt-2 text-sm text-slate-600">This connected view is the first agency link into Compass Connect. Dedicated lead capture, email/SMS, booking, live Trek and staff performance receipts are not connected here yet. Those stay disabled until their own account setup and verification.</p><div className="mt-3 flex flex-wrap gap-2"><Link className={linkClass} href="/connect-baseline">View clean flagship preview</Link><Link className={linkClass} href="/connect-demo">Open fictional sales demo</Link></div></section>
  </div>;
}
