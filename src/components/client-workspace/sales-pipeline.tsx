"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CalendarDays, CircleHelp, Clock, Columns3, DollarSign, FileText, List, Mail, MessageSquare, Phone, Search, Trophy, Users, X } from "lucide-react";
import { filterWorkspace, inquiryWebsite } from "@/lib/client-workspace";
import { monthLabel } from "@/lib/compass-connect";
import { daysSince, type PipelineModel, type Priority } from "@/lib/connect-pipeline";
import { salesStage, stages, stageNames, usd, type Stage } from "@/lib/connect-sales";
import type { InquiryRow } from "@/lib/inquiries-data";
import { SalesEditor } from "./sales";
import { FollowupEditor } from "./followups";
import {businessZoneLabel,CONNECT_LEGACY_TIMEZONE} from "@/lib/connect-business-time";

const tones = {
  new:"text-orange-800", contacted:"text-blue-800", estimate:"text-violet-800",
  won:"text-emerald-800", lost:"text-rose-800", closed:"text-slate-700"
};
const empty = {new:"No new inquiries", contacted:"No contacted leads", estimate:"No estimates pending", won:"No wins recorded", lost:"No losses recorded"};
const button="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-2 text-sm font-semibold text-blue-800 hover:bg-blue-50";
const meta="flex items-center gap-1.5 text-xs text-slate-600";
const short=(day:string)=>new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",timeZone:"UTC"}).format(new Date(day+"T12:00:00Z"));
const keyFor=(r:InquiryRow)=>[r.id,r.status_changed_at,r.connect_sale?.revision,r.connect_followup?.revision].join(":");

function Totals({model,timeZone}:{model:PipelineModel;timeZone:string}) {
  const {open,stats,month}=model;
  const metrics=[
    {title:"Open opportunities",value:open.length,detail:open.filter(r=>salesStage(r)==="new").length+" new · "+open.filter(r=>salesStage(r)==="contacted").length+" contacted",icon:Users,color:"bg-blue-50 text-blue-800"},
    {title:"Open estimates",value:usd(stats.outstanding),detail:open.filter(r=>salesStage(r)==="estimate").length+" awaiting a decision",icon:FileText,color:"bg-violet-50 text-violet-800"},
    {title:"Won this month",value:stats.booked.length,detail:monthLabel(month,timeZone),icon:Trophy,color:"bg-orange-50 text-orange-800"},
    {title:"Booked revenue",value:usd(stats.revenue),detail:monthLabel(month,timeZone),icon:DollarSign,color:"bg-emerald-50 text-emerald-800"}
  ];
  return <section aria-label="Pipeline totals" className="grid grid-cols-2 gap-y-4 rounded-2xl border border-slate-200 bg-white py-5 shadow-sm lg:grid-cols-4">
    {metrics.map(({title,value,detail,icon:Icon,color})=><div key={title} className="flex min-w-0 items-center gap-3 border-slate-200 px-3 even:border-l sm:px-5 lg:border-l lg:first:border-0">
      <span className={"hidden size-11 shrink-0 place-items-center rounded-xl sm:grid lg:hidden xl:grid "+color}><Icon aria-hidden className="size-6"/></span>
      <div className="min-w-0"><p className="text-sm font-medium text-slate-600">{title}</p>
        <strong className={"my-1 block break-words text-xl leading-tight tracking-tight sm:text-2xl "+(title==="Booked revenue"?"text-emerald-800":"")}>{value}</strong>
        <p className="text-xs text-slate-600">{detail}</p>
      </div>
    </div>)}
  </section>;
}

function Badge({lead,priority}:{lead:InquiryRow;priority?:Priority}) {
  const stage=salesStage(lead);
  const f=lead.connect_followup;
  const sale=lead.connect_sale;
  const done=stage==="won"||stage==="lost";
  const scheduled=f && f.action!=="completed";
  const label=priority?.label ?? (done?stageNames[stage]+(sale?.outcome?" "+short(sale.outcome):""):
    scheduled?"Follow up "+short(f.due):"New inquiry");
  const color=priority?(priority.rank===0?"bg-red-50 text-red-800":"bg-orange-50 text-orange-900"):
    stage==="won"?"bg-emerald-50 text-emerald-800":stage==="lost"?"bg-slate-100 text-slate-700":"bg-blue-50 text-blue-800";
  const detail=done?sale?.reason:priority?.task??(scheduled?f.task:null);
  return <div className="min-w-0">
    <span className={"inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold "+color}>
      <CalendarDays aria-hidden className="size-3.5 shrink-0"/>{label}</span>
    {detail&&<p className="mt-1 line-clamp-2 break-words text-sm text-slate-600">{detail}</p>}
  </div>;
}

function QuickEdit({lead,rows,now,target,close,timeZone}:{lead:InquiryRow;rows:InquiryRow[];now:number;target?:Stage;close:()=>void;timeZone:string}) {
  const modal=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=modal.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  return <dialog aria-label="Update opportunity" ref={modal} onCancel={close}
    className="fixed inset-0 m-auto max-h-[90dvh] w-[min(94vw,520px)] overflow-y-auto rounded-2xl bg-white p-4 text-slate-900 shadow-xl backdrop:bg-slate-950/40 sm:p-6">
    <div className="mb-4 flex items-center justify-between gap-3">
      <h2 className="min-w-0 break-words text-xl font-semibold">{lead.name}</h2>
      <button className={button+" shrink-0"} type="button" onClick={close} aria-label="Close editor"><X className="size-5"/></button>
    </div>
    <p className="mb-3 text-sm text-slate-600">Save one change at a time. Closing without saving leaves the record unchanged.</p>
    <SalesEditor lead={lead} rows={rows} now={now} target={target} timeZone={timeZone}/>
    <FollowupEditor lead={lead} now={now} timeZone={timeZone}/>
  </dialog>;
}

type Props={
  model:PipelineModel; leadLink:(id:string)=>string; browse:(stage:string)=>void; preview:boolean;
  now:number; today:string; timeZone?:string; attention:boolean; list:boolean; setList:(next:boolean)=>void; toggle:()=>void;
};

export function SalesPipeline({model,leadLink,browse,preview,now,today,timeZone=CONNECT_LEGACY_TIMEZONE,attention,list,setList,toggle}:Props) {
  const stamp=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",timeZone});
  const [query,setQuery]=useState("");
  const [expanded,setExpanded]=useState<Stage[]>([]);
  const [edit,setEdit]=useState<{key:string;target?:Stage}|null>(null);
  const [drag,setDrag]=useState<string|null>(null);
  const [over,setOver]=useState<Stage|null>(null);
  const {jobs,priorities}=model;
  const legacy=jobs.filter(r=>salesStage(r)==="closed");
  const visible=filterWorkspace(attention?model.attention:jobs.filter(r=>salesStage(r)!=="closed"),query,"","");
  const selected=edit?jobs.find(r=>keyFor(r)===edit.key):null;

  function card(r:InquiryRow) {
    const stage=salesStage(r),sale=r.connect_sale;
    const value=stage==="won"?sale?.agreed:stage==="estimate"?sale?.estimate:null;
    const contact=r.connect_source?.lastContact;
    const age=contact?daysSince(contact.at,today,timeZone):null;
    const last=contact?contact.method+" · "+(age===0?"Today":age===1?"Yesterday":stamp.format(new Date(contact.at))):"No contact logged";
    const href=leadLink(r.id);
    const source=r.location||(r.connect_source?.route==="Phone call"?"Business line":r.page_url?inquiryWebsite(r.page_url):r.connect_source?.route||"Inquiry");
    const draggable=!preview&&!list;
    return <article key={r.id} data-opportunity={r.id} draggable={draggable}
      onDragStart={e=>{
        if(!draggable){e.preventDefault();return;}
        e.dataTransfer.effectAllowed="move";
        e.dataTransfer.setData("application/x-compass-lead",r.id);
        setDrag(keyFor(r));
      }}
      onDragEnd={()=>{setDrag(null);setOver(null);}}
      className={"min-w-0 rounded-xl border border-slate-200 bg-white p-3 shadow-sm hover:border-blue-300 "+
        (list?"grid items-center gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,2.25fr)_minmax(0,1fr)_minmax(0,1fr)_auto]":"space-y-3")+(draggable?" cursor-grab":"")}>
      <Link href={href} draggable={false} prefetch={false} onClick={()=>browse("")}
        className={"block min-w-0 hover:text-blue-800 "+(list?"xl:grid xl:grid-cols-2 xl:gap-3":"")}>
        <div className="min-w-0"><h3 className="break-words font-semibold">{r.name}</h3>
          <p className="truncate text-sm text-slate-600">{source}</p></div>
        <div className={"min-w-0 "+(list?"mt-1 xl:mt-0":"mt-3")}>
          <p className="line-clamp-2 break-words text-sm font-medium">{r.service_type||r.message||"Inquiry"}</p>
          {value!=null&&<strong className={"mt-1 block break-words text-lg "+tones[stage]}>{usd(value)}</strong>}
        </div>
      </Link>
      <div className="min-w-0 space-y-1">
        {list&&<p className={"text-sm font-semibold "+tones[stage]}>{stageNames[stage]}</p>}
        <p className={meta}><CalendarDays aria-hidden className="size-3.5 shrink-0"/>Received {stamp.format(new Date(r.received_at))}</p>
        <p className={meta}><Clock aria-hidden className="size-3.5 shrink-0"/>{last}</p>
      </div>
      <Badge lead={r} priority={priorities.get(r.id)}/>
      <div className={"flex flex-wrap items-center gap-1 border-slate-100 "+(list?"border-t sm:border-0":"border-t pt-1")}>
        {stage!=="won"&&stage!=="lost"&&([
          {name:"Call",icon:Phone,available:r.phone_e164,path:"call#business-phone"},
          {name:"Text",icon:MessageSquare,available:r.phone_e164,path:"sms#conversation"},
          {name:"Email",icon:Mail,available:r.email,path:"email#conversation"}
        ]).map(({name,icon:Icon,available,path})=>available&&
          <Link key={path} draggable={false} prefetch={false} onClick={()=>browse("")}
            href={href+"&tool="+path} aria-label={name+" options for "+r.name} title={name+" options"}
            className={"grid size-10 place-items-center rounded-lg hover:bg-blue-50 xl:size-8 "+(name==="Call"?"text-teal-700":"text-blue-800")}>
            <Icon aria-hidden className="size-4"/></Link>)}
        <Link href={href} draggable={false} prefetch={false} onClick={()=>browse("")} aria-label={"Open record for "+r.name} className={button+" ml-auto"}>Open</Link>
        {!preview&&<button type="button" className={button} aria-label={"Update "+r.name} onClick={()=>setEdit({key:keyFor(r)})}>Update</button>}
      </div>
    </article>;
  }

  return <section aria-label="Lead pipeline">
    <Totals model={model} timeZone={timeZone}/>
    <div className="my-5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2">
        <button type="button" role="switch" aria-checked={attention} onClick={toggle}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold aria-checked:border-orange-300 aria-checked:bg-orange-50">
          <span aria-hidden className={"flex h-6 w-10 shrink-0 items-center rounded-full p-1 "+(attention?"justify-end bg-orange-700":"bg-slate-500")}><span className="size-4 rounded-full bg-white"/></span>
          Needs Attention <span className="rounded-lg bg-orange-100 px-2 py-1 text-orange-900">{model.attention.length}</span>
        </button>
        <details className="relative">
          <summary className="grid size-10 cursor-pointer list-none place-items-center text-slate-600" aria-label="What needs attention?"><CircleHelp className="size-5"/></summary>
          <p className="absolute right-0 z-10 w-64 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700 shadow-lg">
            Follow-ups due today or overdue come first. Without a scheduled follow-up, New leads older than seven days, Contacted leads and open estimates also appear here. Dates use {businessZoneLabel(timeZone)} time.
          </p>
        </details>
      </div>
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
        <label className="flex min-h-11 min-w-36 flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 focus-within:ring-2 sm:max-w-64">
          <Search className="size-4 shrink-0 text-slate-500"/>
          <input type="search" aria-label="Search pipeline" placeholder="Search leads" value={query}
            onChange={e=>setQuery(e.target.value)} className="min-w-0 flex-1 text-sm outline-none"/>
        </label>
        <div className="flex rounded-xl bg-slate-200/80 p-1">
          {[{name:"Board",icon:Columns3},{name:"List",icon:List}].map(({name,icon:Icon},i)=>
            <button type="button" key={name} aria-label={name} aria-pressed={list===!!i} onClick={()=>setList(!!i)}
              className="flex min-h-10 min-w-10 items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-semibold aria-pressed:bg-white aria-pressed:shadow-sm">
              <Icon className="size-4"/><span className="hidden sm:inline">{name}</span>
            </button>)}
        </div>
      </div>
    </div>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 text-sm text-slate-600">
      <p aria-live="polite">{attention?"Showing "+visible.length+" of "+model.open.length+" open opportunities · "+(list?"Overdue first":"Grouped by stage"):
        query?visible.length+" matching":preview?"Open any record to review its details.":list?"Select Update to change a stage or follow-up.":"Drag a card or select Update to review a stage change."}</p>
      {!!legacy.length&&<button type="button" className={button} onClick={()=>browse("closed")}>Review unclassified closures ({legacy.length})</button>}
    </div>
    {attention&&<p className="mb-3 text-xs text-slate-600">Totals above include the full pipeline.</p>}
    {!visible.length&&(attention||query)?<p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-slate-600">{query?"No matching leads.":"No opportunities need attention."}</p>:
      list?<div className="space-y-3">{visible.map(card)}</div>:
      <div className={"grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3 "+(attention?"":"xl:grid-cols-5")}>
        {stages.filter(s=>!attention||(s!=="won"&&s!=="lost")).map(s=>{
          const group=visible.filter(r=>salesStage(r)===s);
          const all=expanded.includes(s);
          return <section key={s} data-sales-stage={s} aria-label={stageNames[s]}
            onDragOver={e=>{if(!preview&&drag){e.preventDefault();e.dataTransfer.dropEffect="move";setOver(s);}}}
            onDrop={e=>{
              e.preventDefault();
              const lead=jobs.find(r=>keyFor(r)===drag);
              if(!preview&&lead&&salesStage(lead)!==s)setEdit({key:keyFor(lead),target:s});
              setDrag(null);setOver(null);
            }}
            className={"min-w-0 space-y-2 rounded-2xl border p-2 "+(over===s?"border-blue-500 bg-blue-100":"border-slate-200 bg-slate-200/60")}>
            <h2 className={"flex items-center gap-2 px-1 py-1 text-sm font-semibold "+tones[s]}>
              <span className="size-2.5 shrink-0 rounded bg-current"/>{stageNames[s]}
              <span className="ml-auto rounded-lg bg-white px-2 py-1 text-xs">{group.length}</span>
            </h2>
            {(all?group:group.slice(0,4)).map(card)}
            {!group.length&&<p className="rounded-xl border border-dashed border-slate-300 bg-white/60 px-3 py-7 text-center text-sm text-slate-600">{attention||query?"No matches":empty[s]}</p>}
            {group.length>4&&<button type="button" className={button+" w-full"} aria-expanded={all} onClick={()=>setExpanded(all?expanded.filter(k=>k!==s):[...expanded,s])}>
              {all?"Show fewer":"View all "+group.length}</button>}
          </section>;
        })}
      </div>}
    {!preview&&selected&&<QuickEdit key={keyFor(selected)} lead={selected} rows={jobs} now={now} timeZone={timeZone} target={edit?.target} close={()=>setEdit(null)}/>}
  </section>;
}
