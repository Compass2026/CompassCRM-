import type {Metadata} from "next";
import {notFound} from "next/navigation";
import Link from "next/link";
import {BHGStaffSession,bhgStaffRoster,bhgStaffReadiness,bhgStaffScore,bhgStaffRehearsal,bhgWebsiteAutomationQueue} from "@/lib/connect-bhg-staff";
import {formatConnectWhen} from "@/lib/connect-business-time";
import {assignStaffLead,stageRoster} from "./actions";
export const metadata:Metadata={title:"Compass Connect | BHG sales team",robots:{index:false,follow:false}};
const card="rounded-2xl border border-[#bcd1e8] bg-white p-5 shadow-sm";
const btn="rounded-xl bg-[#E65C16] px-4 py-3 font-bold text-[#112847] hover:bg-[#ffac78]";
const issues:Record<string,string>={changed:"Someone changed this assignment. Review the updated row and try again.",unavailable:"This assignment is unavailable.",invalid:"Check the assignment and try again."};
export default async function StaffPage({params,searchParams}:{params:Promise<{clientId:string}>;searchParams:Promise<{saved?:string;issue?:string}>}){
  const {clientId}=await params;
  const {supabase,scope}=await BHGStaffSession(clientId);
  if(!scope){
    const ready=await bhgStaffReadiness(supabase,clientId);if(!ready)notFound();
    return <main className="min-h-screen bg-[#DCEEFF] p-8 text-[#112847]"><div className="mx-auto max-w-3xl space-y-4"><header className="rounded-3xl bg-[#112847] p-6 text-white"><p className="font-bold text-orange-200">Compass Connect · BHG</p><h1 className="mt-2 text-3xl font-bold">Staff readiness</h1></header><section className={card}><h2 className="text-xl font-bold">{ready.manager_ready?"Manager access verified":"Manager not activated"}</h2><p>Staff pilot: {ready.enabled?"Enabled":"Disabled"} · {ready.active_staff} active staff · {ready.proposed_roster_count} proposed seats</p><p className="mt-2">{ready.existing_inquiry_records} existing inquiry records (not classified sales leads).</p></section><p className={card}>Agency readiness only. No client lead or staff identity access here. Roster membership and invitations require separately reviewed exact identities.</p></div></main>;
  }
  const {saved,issue}=await searchParams;
  const manager=scope.role==="manager";
  const score=manager?await bhgStaffScore(supabase,clientId):null;
  const actions=manager?await bhgWebsiteAutomationQueue(supabase,clientId):null;
  const roster=manager?await bhgStaffRoster(supabase,clientId):[];
  const unassigned=scope.rows.filter(r=>!r.assigned_member_id);
  const needsReassign=scope.rows.filter(r=>r.assigned_member_id&&!r.assignee_active);
  return <main className="min-h-screen bg-[#DCEEFF] p-4 text-[#112847] sm:p-8"><div className="mx-auto max-w-5xl space-y-5">
    <header className="rounded-3xl bg-[#112847] p-6 text-white"><p className="text-sm font-bold uppercase tracking-wider text-[#ffbc8e]">Compass Connect · BHG sales team</p>
      <h1 className="mt-2 text-3xl font-bold text-white">{scope.business_name}</h1><p className="mt-2 text-blue-100">{manager?"Team lead ownership":"My assigned leads"} · {scope.role}</p></header>
    <div className="rounded-xl border border-orange-300 bg-[#FFE7D2] p-4 text-sm">{bhgStaffRehearsal()?"Fictional account · isolated rehearsal.":"BHG sales workspace · current canonical records."} Invitations and outbound communications remain disabled.</div>
    {saved&&<p role="status" className="rounded-xl bg-green-100 p-4 font-semibold">{saved==="roster"?"Roster proposal saved · no invitation or access granted":"Assignment saved"}</p>}
    {issue&&<p role="alert" className="rounded-xl bg-orange-100 p-4 font-semibold">{issues[issue]??"Unable to save."}</p>}
    <div className="grid gap-3 sm:grid-cols-3"><section className={card}><p className="text-sm font-bold">Leads loaded</p><p className="mt-2 text-3xl font-extrabold">{scope.rows.length}</p><p className="text-xs">Latest {scope.limit}, not an account total</p></section>
      {manager&&<><section className={card}><p className="text-sm font-bold">Unassigned in view</p><p className="mt-2 text-3xl font-extrabold">{unassigned.length}</p></section>
       <section className={card}><p className="text-sm font-bold">Inactive assignees in view</p><p className="mt-2 text-3xl font-extrabold">{needsReassign.length}</p></section></>}
    </div>
    {manager&&<section className={card} aria-label="Manager scorecard">
      <h2 className="text-2xl font-bold">Team scorecard</h2>
      {score?<><div className="mt-4 grid gap-3 sm:grid-cols-3">{[["Inquiry records",score.summary.inquiry_records],["Open records",score.summary.open_records],["Unassigned open",score.summary.unassigned_open]].map(([label,count])=><div key={label} className="rounded-xl border-2 border-[#17865f] bg-emerald-50 p-4"><p className="font-bold">{label}</p><strong className="text-3xl">{count}</strong></div>)}</div>
      <p className="mt-3 text-sm">Raw inquiry workload, not qualified sales volume or historical attribution.</p>
      <ul className="mt-3 divide-y">{score.staff.map(m=><li key={m.id} className="py-3"><strong>{m.name} · {m.role} · {m.active?"Active":"Inactive"}</strong><p>{m.assigned} assigned · {m.open} open · {m.overdue_followups} overdue follow-ups</p></li>)}</ul>
      <p className="mt-4 rounded-xl border-2 border-amber-500 bg-amber-50 p-3"><strong>First response time: not measured.</strong> {score.response_time.reason}</p>
      <h3 className="mt-6 text-xl font-bold">Propose a rep seat</h3><p className="text-sm">This is a roster proposal only. No invite or login will be created.</p>
      <form className="mt-3 flex flex-wrap gap-3" action={stageRoster.bind(null,clientId,crypto.randomUUID())}><label className="flex-1 font-bold">Display name<input name="name" className="mt-1 block w-full rounded-lg border border-slate-400 p-3" required minLength={2} maxLength={100}/></label><input name="role" type="hidden" value="rep"/><button className={btn}>Propose rep</button></form>
      <ul className="mt-3 divide-y">{score.roster_requests.map(m=><li key={m.id} className="py-2"><strong>{m.name} · {m.role}</strong> — {m.state==="proposed_only"?"Proposed only":m.state==="linked_active"?"Linked and active":"Linked, disabled"}</li>)}</ul></>:<p>Scorecard unavailable; no numbers inferred.</p>}
    </section>}
    {actions&&<section className={card} aria-label="Website lead actions"><h2 className="text-2xl font-bold">Website lead actions</h2>
      <p className="mt-2 text-sm">Latest 50 eligible reviews and internal follow-ups only. No customer messages sent.</p>
      {actions.length===0?<p className="mt-2">No eligible items in this view.</p>:<ul className="mt-3 divide-y">{actions.map(({inquiry_id,review})=>{
       const row=scope.rows.find(r=>r.id===inquiry_id);
       const description="state" in review?review.state==="not_classified"?"Needs buyer classification":"Review unavailable":
          (review.followup_state.replaceAll("_"," ")+(review.due_at?" · "+formatConnectWhen(review.due_at):""));
       return <li key={inquiry_id} className="py-3 flex flex-wrap items-center justify-between gap-2"><div><strong>{row?.name??"Website inquiry"}</strong><p className="text-sm capitalize">{description}</p></div><Link className="underline font-semibold min-h-11 inline-flex items-center" href={"/connect-bhg-team/"+clientId+"/"+inquiry_id}>Open lead</Link></li>
      })}</ul>}
    </section>}
    <section className={card} aria-label={manager?"Team lead queue":"My lead queue"}><h2 className="text-xl font-bold">{manager?"Team lead queue":"My lead queue"}</h2>
      {scope.rows.length===0?<p className="mt-4">No assigned leads yet.</p>:<ul className="divide-y divide-[#DCEEFF]">{scope.rows.map(row=>
        <li key={row.id} className="my-1 grid gap-3 py-4 sm:grid-cols-[1fr_1fr]"><div className="min-w-0"><h3 className="break-words text-lg font-bold">{row.name}</h3>
          <p className="text-sm">{row.service_type||"Service not recorded"}</p>
          <Link href={"/connect-bhg-team/"+clientId+"/"+row.id} className="mt-2 inline-flex min-h-11 items-center font-semibold text-[#112847] underline underline-offset-4">Open lead details</Link><p className="mt-1 text-sm capitalize">{row.status} · {row.assigned_name??"Unassigned"}{row.assigned_member_id&&!row.assignee_active?" (inactive)":""}</p></div>
          {manager&&<form className="flex flex-wrap items-end gap-2" action={assignStaffLead.bind(null,clientId,row.id,row.assignment_revision,crypto.randomUUID())}>
            <label className="min-w-40 flex-1 text-sm font-semibold">Assign owner<select name="assignee" className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2" defaultValue={row.assigned_member_id??""}>
              <option value="">Unassigned</option>{row.assigned_member_id&&!row.assignee_active&&<option value={row.assigned_member_id} disabled>{row.assigned_name??"Inactive member"} (inactive)</option>}{roster.map(m=><option key={m.id} value={m.id}>{m.name} · {m.role}</option>)}</select></label>
            <button type="submit" className={btn}>Save assignment</button>
          </form>}
        </li>)}</ul>}
    </section>
    <p className="text-sm text-slate-700">Lead notes, dated follow-ups, and sales edits use the canonical account records in this workspace. External communications remain gated.</p>
  </div></main>;
}
