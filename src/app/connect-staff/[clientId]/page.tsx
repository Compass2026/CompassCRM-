import type {Metadata} from "next";
import Link from "next/link";
import {requireRehearsalStaff,rehearsalRoster} from "@/lib/connect-rehearsal";
import {assignStaffLead} from "./actions";
export const metadata:Metadata={title:"Compass Connect | Sales team rehearsal",robots:{index:false,follow:false}};
const card="rounded-2xl border border-[#bcd1e8] bg-white p-5 shadow-sm";
const btn="rounded-xl bg-[#E65C16] px-4 py-3 font-bold text-[#112847] hover:bg-[#ffac78]";
const issues:Record<string,string>={changed:"Someone changed this assignment. Review the updated row and try again.",unavailable:"This assignment is unavailable.",invalid:"Check the assignment and try again."};
export default async function StaffPage({params,searchParams}:{params:Promise<{clientId:string}>;searchParams:Promise<{saved?:string;issue?:string}>}){
  const {clientId}=await params;
  const {supabase,scope}=await requireRehearsalStaff(clientId);
  const {saved,issue}=await searchParams;
  const manager=scope.role==="owner"||scope.role==="manager";
  const roster=manager?await rehearsalRoster(supabase,clientId):[];
  const unassigned=scope.rows.filter(r=>!r.assigned_member_id);
  const needsReassign=scope.rows.filter(r=>r.assigned_member_id&&!r.assignee_active);
  return <main className="min-h-screen bg-[#DCEEFF] p-4 text-[#112847] sm:p-8"><div className="mx-auto max-w-5xl space-y-5">
    <header className="rounded-3xl bg-[#112847] p-6 text-white"><p className="text-sm font-bold uppercase tracking-wider text-[#ffbc8e]">Compass Connect · Sales team rehearsal</p>
      <h1 className="mt-2 text-3xl font-bold text-white">{scope.business_name}</h1><p className="mt-2 text-blue-100">{manager?"Team lead ownership":"My assigned leads"} · {scope.role}</p></header>
    <div className="rounded-xl border border-orange-300 bg-[#FFE7D2] p-4 text-sm">Fictional account, isolated database. Assigned scope is enforced by the server; invitations and outbound communications remain disabled.</div>
    {saved&&<p role="status" className="rounded-xl bg-green-100 p-4 font-semibold">Assignment saved</p>}
    {issue&&<p role="alert" className="rounded-xl bg-orange-100 p-4 font-semibold">{issues[issue]??"Unable to save."}</p>}
    <div className="grid gap-3 sm:grid-cols-3"><section className={card}><p className="text-sm font-bold">Leads loaded</p><p className="mt-2 text-3xl font-extrabold">{scope.rows.length}</p><p className="text-xs">Latest {scope.limit}, not an account total</p></section>
      {manager&&<><section className={card}><p className="text-sm font-bold">Unassigned in view</p><p className="mt-2 text-3xl font-extrabold">{unassigned.length}</p></section>
       <section className={card}><p className="text-sm font-bold">Inactive assignees in view</p><p className="mt-2 text-3xl font-extrabold">{needsReassign.length}</p></section></>}
    </div>
    <section className={card} aria-label={manager?"Team lead queue":"My lead queue"}><h2 className="text-xl font-bold">{manager?"Team lead queue":"My lead queue"}</h2>
      {scope.rows.length===0?<p className="mt-4">No assigned leads yet.</p>:<ul className="divide-y divide-[#DCEEFF]">{scope.rows.map(row=>
        <li key={row.id} className="my-1 grid gap-3 py-4 sm:grid-cols-[1fr_1fr]"><div className="min-w-0"><h3 className="break-words text-lg font-bold">{row.name}</h3>
          <p className="text-sm">{row.service_type||"Service not recorded"}</p>
          <Link href={"/connect-staff/"+clientId+"/"+row.id} className="mt-2 inline-flex min-h-11 items-center font-semibold text-[#112847] underline underline-offset-4">Open lead details</Link><p className="mt-1 text-sm capitalize">{row.status} · {row.assigned_name??"Unassigned"}{row.assigned_member_id&&!row.assignee_active?" (inactive)":""}</p></div>
          {manager&&<form className="flex flex-wrap items-end gap-2" action={assignStaffLead.bind(null,clientId,row.id,row.assignment_revision,crypto.randomUUID())}>
            <label className="min-w-40 flex-1 text-sm font-semibold">Assign owner<select name="assignee" className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2" defaultValue={row.assigned_member_id??""}>
              <option value="">Unassigned</option>{row.assigned_member_id&&!row.assignee_active&&<option value={row.assigned_member_id} disabled>{row.assigned_name??"Inactive member"} (inactive)</option>}{roster.map(m=><option key={m.id} value={m.id}>{m.name} · {m.role}</option>)}</select></label>
            <button type="submit" className={btn}>Save assignment</button>
          </form>}
        </li>)}</ul>}
    </section>
    <p className="text-sm text-slate-700">Lead notes, dated follow-ups, and sales edits use the canonical account records in this isolated rehearsal. External communications and team-wide scorecards remain gated.</p>
  </div></main>;
}
