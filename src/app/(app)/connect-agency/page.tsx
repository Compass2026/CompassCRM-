import type { Metadata } from "next";
import Link from "next/link";
import { authorizedHostedPilot } from "@/lib/connect-hosted";
import { salesAdminClient } from "@/lib/compass-sales-server";
import { salesStages,salesStageNames,salesStageColors,centralDate,money } from "@/lib/compass-sales";

export const dynamic="force-dynamic";
export const metadata:Metadata={title:"Compass Connect | Internal agency workspace",robots:{index:false,follow:false}};
const card="game-section";
const linkClass="game-action";
const primary="game-action game-action-dark";

export default async function CompassAgencyConnect(){
  // Same identity check and independently RLS-protected table as /sales.
  // This is an internal agency view, not a new CRM client or cloned pipeline.
  const db=await salesAdminClient();
  const today=centralDate();
  const hostedPilot = await authorizedHostedPilot(db);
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
  return <div data-wide-page className="space-y-5">
    <header className="game-hero" data-game-view="connect"><p className="game-eyebrow">Compass Connect · Internal agency workspace</p><h1 className="mt-2">Compass Marketing</h1>
      <p className="game-hero-copy mt-2 max-w-2xl">Work from the same Compass Sales records Scout and Architect already use. Client inquiries remain separate. No client account, duplicate prospect, or new access is created.</p>
      <div className="mt-4 flex flex-wrap gap-2"><Link className="game-action game-action-primary" href="/sales">Open Compass Sales →</Link>{hostedPilot&&<Link className="game-action game-action-primary" href="/connect-internal">Open inbound leads →</Link>}<Link className={primary} href="/sales/new">New prospect</Link><Link className="game-action game-action-ghost" href="/command">Command Center</Link></div></header>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Canonical agency sales summary">
      {[["Open prospects",open,"Not closed","teal"],["Qualified onward",qualified,"Recorded qualification or later stage","purple"],["Conflict unchecked",unchecked.error?null:unchecked.count,"Research only until cleared","warn"],["Past due",overdue.error?null:overdue.count,"Open next action, before today",overdue.error||overdue.count===null?"warn":overdue.count>0?"alert":"success"]].map(([label,value,detail,tone])=><section key={label} className="game-stat" data-game-tone={tone}><h2 className="game-stat-label">{label}</h2><p className="game-stat-value mt-3">{countText(value as number|null)}</p><p className="game-stat-caption mt-2">{detail}</p></section>)}
    </div>
    <section aria-label="Canonical agency pipeline" className={card}><h2 className="game-section-title">Sales pipeline</h2><p className="text-sm text-slate-600">Live stage counts from the existing sales register, not a second pipeline.</p><nav className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" aria-label="Open canonical sales stage">{salesStages.map(stage=><Link href={"/sales?stage="+stage} key={stage} className={"game-stage min-w-0 border font-semibold "+salesStageColors[stage]}><span className="block text-sm">{salesStageNames[stage]}</span><span className="game-stage-number mt-2 block">{countText(counts.get(stage)??null)}</span></Link>)}</nav></section>
    <section className={card} aria-label="Agency next actions"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="game-section-title">Needs attention</h2><p className="text-sm text-slate-600">Up to 20 unsuppressed open prospects, ordered by due date. A pending conflict is not permission to contact.</p></div><Link href="/sales" className={linkClass}>All prospects</Link></div>
      {queue.error?<p role="alert" className="mt-4 rounded-xl bg-orange-50 p-4">Couldn&apos;t load agency records. No empty count assumed.</p>:queue.data?.length?<ul className="mt-3 grid gap-3 lg:grid-cols-2">{queue.data.map(row=><li key={row.id}><Link href={"/sales/"+row.id} className="game-card block min-h-24 p-4 focus-visible:ring-2 focus-visible:ring-blue-700"><div className="flex flex-wrap items-center justify-between gap-2"><strong className="game-card-title">{row.name}</strong><span className={"rounded-full border px-3 py-1 text-xs font-bold "+salesStageColors[row.stage]}>{salesStageNames[row.stage]}</span></div><p className="text-xs text-slate-600">{row.industry} · {row.city}, {row.state}</p><p className="mt-2 text-sm break-words">{row.next_action||"Next action not recorded"}</p><p className="text-xs text-slate-600">Owner {row.next_owner||"not assigned"} · {row.due_on||"No date"} · {money(row.deal_value_cents)}</p>{row.conflict_status!=="clear"&&<p className="mt-2 text-xs font-bold text-amber-900">{row.conflict_status==="blocked"?"Conflict blocked":"Conflict not checked"}</p>}<span className="mt-2 block text-sm font-bold text-blue-900">Open original prospect →</span></Link></li>)}</ul>:<p className="mt-3 rounded-xl bg-blue-50 p-4">No unsuppressed open prospects.</p>}
    </section>
    <section className={card}><h2 className="game-section-title">Internal account setup</h2><p className="mt-2 text-sm text-slate-600">This connected view is the first agency link into Compass Connect. Dedicated lead capture, email/SMS, booking, live Trek and staff performance receipts are not connected here yet. Those stay disabled until their own account setup and verification.</p></section>
  </div>;
}
