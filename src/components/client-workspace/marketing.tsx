import { useState, useRef } from "react";
import { ArrowUpRight, Globe2, Eye, Users, Newspaper, CalendarDays, ArrowRight, ChartNoAxesCombined, BriefcaseBusiness, CircleDollarSign } from "lucide-react";
import type { InquiryRow } from "@/lib/inquiries-data";
import type { Article } from "@/lib/compass-connect";
import { centralDay } from "@/lib/connect-followups";
import {businessZoneLabel,CONNECT_LEGACY_TIMEZONE} from "@/lib/connect-business-time";
import { estimatedReturn, priorEnd, trafficSeries, type Marketing, type Site, type Channel } from "@/lib/connect-marketing";
import { breakdown, intakeSummary, route } from "@/lib/connect-sources";
import { salesStage, stageNames, usd } from "@/lib/connect-sales";
import { inquiryWebsite } from "@/lib/client-workspace";

const panel="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5";
const heading="text-lg font-semibold tracking-tight text-slate-950";
const note="text-xs leading-relaxed text-slate-600";
const link="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-blue-800 hover:underline";
const chip="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-medium text-slate-600 hover:bg-blue-50 aria-pressed:bg-blue-950 aria-pressed:text-white";
const control="min-h-11 min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-800";
const colors=["#215db3","#087f72","#7853ba","#c96313","#607491"];
const number=(n?:number)=>n==null?"Pending":n.toLocaleString("en-US");
const date=(iso:string)=>new Date(iso+"T12:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",timeZone:"UTC"});
const range=(end:string)=>date(end.slice(0,7)+"-01")+"–"+Number(end.slice(-2));
const monthEnd=(day:string)=>new Date(Date.UTC(+day.slice(0,4),+day.slice(5,7),0,12)).toISOString().slice(0,10);
const inPeriod=(day:string,end:string)=>day.slice(0,7)===end.slice(0,7)&&day<=end;
const dayOf=(at:string,timeZone:string)=>centralDay(Date.parse(at),timeZone);
const external={target:"_blank",rel:"noopener noreferrer"};
const tabs=["Overview","Compass work","Sales & ROI"];
const categories=["All work","Articles","Site updates","Social posts","Upcoming"];

function Delta({value,prior}:{value?:number;prior?:number}){
  if(value==null||!prior)return null;
  const change=(value/prior-1)*100;
  return <span className={change<0?"font-semibold text-amber-800":"font-semibold text-teal-700"}>
    {change>0?"+":""}{change.toLocaleString("en-US",{maximumFractionDigits:1})}% </span>;
}

function Trend({points,metric}:{points:{end:string;value:number;previous?:number}[];metric:string}){
  const [hover,setHover]=useState<number|null>(null);
  if(!points.length)return <div className={panel}><h3 className={heading}>{metric}</h3><p className={note}>Waiting for matching Analytics dates across the selected sites.</p></div>;
  const selected=hover==null?points.length-1:Math.min(hover,points.length-1);
  const current=points[selected];
  const max=Math.max(1,...points.flatMap(p=>[p.value,p.previous??0]));
  const start=+points[0].end.slice(-2),last=+points[points.length-1].end.slice(-2);
  const x=(p:typeof current)=>points.length===1?50:(+p.end.slice(-2)-start)/(last-start)*100;
  const y=(v:number)=>96-v/max*89;
  const line=points.map(p=>x(p)+","+y(p.value)).join(" ");
  const previous=points.filter(p=>p.previous!=null);
  return <section className={panel} aria-label="Performance trend">
    <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className={heading}>{metric}</h3>
      <span className={note}>Running total · {points.length} reporting dates</span></div>
    <div className="my-3 flex flex-wrap gap-x-5 gap-y-1 text-sm tabular-nums">
      <span className="text-blue-800">{range(current.end)} <b>{number(current.value)}</b></span>
      {current.previous!=null&&<span className="text-slate-600">{range(priorEnd(current.end))} <b>{number(current.previous)}</b></span>}
    </div>
    <div className="relative mx-2 h-40" onMouseLeave={()=>setHover(null)}>
      <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full overflow-visible">
        <defs><linearGradient id="visit-fill" x2="0" y2="1"><stop stopColor="#93c5fd" stopOpacity=".55"/><stop offset="1" stopColor="#eff6ff" stopOpacity=".2"/></linearGradient></defs>
        {[7,37,67,96].map(n=><path key={n} d={"M0 "+n+"H100"} stroke="#e2e8f0" vectorEffect="non-scaling-stroke"/>)}
        <polygon points={"0,96 "+line+" 100,96"} fill="url(#visit-fill)"/>
        <polyline points={previous.map(p=>x(p)+","+y(p.previous!)).join(" ")} fill="none" stroke="#8497ad" strokeWidth="2" strokeDasharray="5 5" vectorEffect="non-scaling-stroke"/>
        <polyline points={line} fill="none" stroke="#225fbc" strokeWidth="3" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
      </svg>
      {points.map((p,i)=><button key={p.end} aria-label={date(p.end)+", "+p.value+" cumulative "+metric}
        onMouseEnter={()=>setHover(i)} onFocus={()=>setHover(i)} onClick={()=>setHover(i)}
        className="absolute inset-y-0 -translate-x-1/2" style={{left:x(p)+"%",width:Math.min(5,100/Math.max(2,last-start+1))+"%"}}>
        <span className={"absolute left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-blue-700 "+(i===selected?"ring-4 ring-blue-200":"opacity-60")} style={{top:y(p.value)+"%"}}/>
      </button>)}
    </div>
    <div className={"mt-1 flex justify-between "+note}><span>{date(points[0].end)}</span>
      {previous.length>0&&<span>Dashed · prior month</span>}<span>{date(points[points.length-1].end)}</span></div>
  </section>;
}

function Cover({article}:{article:Article}){
  const [failed,setFailed]=useState(false);
  if(!article.image||failed)return <div className="grid h-full place-items-center bg-blue-50 text-blue-700"><Newspaper aria-hidden/></div>;
  // Only relative, same-site editorial images pass the server projection.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={article.image} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" loading="lazy" onError={()=>setFailed(true)}/>;
}

function Articles({items,featured=false}:{items:Article[];featured?:boolean}){
  return <div className={featured?"grid gap-4 md:grid-cols-3":"divide-y divide-slate-100"}>
    {items.map(a=><a key={a.url} href={a.url} {...external} className={"group min-w-0 overflow-hidden hover:bg-slate-50 "+(featured?"rounded-xl border border-slate-200":"flex items-center gap-3 py-4")}>
      <div className={featured?"aspect-[2/1]":"h-14 w-16 shrink-0 overflow-hidden rounded-lg sm:h-20 sm:w-32"}><Cover article={a}/></div>
      <div className={"min-w-0 flex-1 "+(featured?"p-4":"")}>
        <p className={note+" break-words"}>{date(a.date)}, {a.date.slice(0,4)} · {a.site}</p>
        <p className="mt-1 text-sm font-semibold leading-snug text-slate-950 group-hover:text-blue-800 sm:text-base">{a.title} <ArrowUpRight aria-hidden className="inline size-4 text-blue-700"/></p>
      </div>
    </a>)}
  </div>;
}

function Channels({channels,category,end,timeZone}:{channels:Channel[];category?:string;end:string;timeZone:string}){
  const when=(at:string)=>new Date(at).toLocaleString("en-US",{timeZone,dateStyle:"medium",timeStyle:"short"})+" "+businessZoneLabel(timeZone);
  return <div className="grid items-start gap-4 md:grid-cols-2">{channels.map(c=>{
    const name=c.name??(c.platform==="facebook"?"Facebook":"Google Business Profile");
    const live=c.posts.filter(p=>p.state==="published"&&(!end||inPeriod(dayOf(p.at,timeZone),end)));
    const queued=c.posts.filter(p=>p.state==="scheduled").sort((a,b)=>a.at.localeCompare(b.at));
    const recent=live[0];
    return <section key={c.page??name} aria-label={name} className={panel}>
      {c.page&&<p className="mb-1 text-xs font-semibold text-blue-800">Facebook</p>}
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{name}</h3>
        <span className={c.state==="enabled"?"rounded-full bg-teal-50 px-3 py-1 text-xs font-medium text-teal-800":note}>
          {{enabled:"Connected",off:"Paused",missing:"Not connected",check:"Checking connection"}[c.state]}</span></div>
      {c.synced&&<p className={note+" mt-1"}>Last synced · {when(c.synced)}</p>}
      {category!=="Upcoming"&&<>
        <p className={note+" mt-3"}>{live.length?number(live.length)+" published":"No verified posts for this period."}</p>
        {recent?.url&&<div className="mt-2 rounded-xl bg-slate-50 px-3 pt-3">
          {recent.excerpt&&<p className="break-words text-sm">{recent.excerpt}{recent.excerpt.length===180?"…":""}</p>}
          <a className={link} href={recent.url} {...external}>View {recent.format?.toLowerCase()??"post"} · {date(dayOf(recent.at,timeZone))} <ArrowUpRight className="size-4"/></a>
        </div>}
        {category&&live.slice(1).map(p=>p.url&&<a className={link+" mr-4"} key={p.url} href={p.url} {...external}>View {p.format?.toLowerCase()??"post"} · {date(dayOf(p.at,timeZone))} <ArrowUpRight className="size-4"/></a>)}
      </>}
      {category!=="Social posts"&&<>
        <p className={note+" mt-3"}>{queued.length?queued.length+" scheduled":c.state==="enabled"?"No upcoming posts scheduled.":"Schedule unavailable"}</p>
        {queued.length>0&&<p className="mt-1 text-sm font-medium">Next {queued[0].format?.toLowerCase()??"post"} · {when(queued[0].at)}</p>}
        {category&&queued.length>1&&<details className="mt-2">
          <summary className={link+" cursor-pointer"}>See full schedule ({queued.length})</summary>
          <ol className="max-h-72 overflow-auto">{queued.map((p,i)=><li key={i} className="border-b border-slate-100 py-2 text-sm">{p.format??"Post"} · {when(p.at)}</li>)}</ol>
        </details>}
      </>}
    </section>;
  })}</div>;
}

function Sales({rows,jobs,received,end}:{rows:InquiryRow[];jobs:InquiryRow[];received:InquiryRow[];end:string}){
  const [method,setMethod]=useState(false);
  const [cost,setCost]=useState(""),[margin,setMargin]=useState("");
  const wins=jobs.filter(r=>salesStage(r)==="won"&&r.connect_sale?.outcome&&inPeriod(r.connect_sale.outcome.slice(0,10),end));
  const estimates=jobs.filter(r=>salesStage(r)==="estimate");
  const revenue=wins.reduce((n,r)=>n+(r.connect_sale?.agreed??0),0);
  const open=estimates.reduce((n,r)=>n+(r.connect_sale?.estimate??0),0);
  const groups=breakdown(rows,received,wins);
  const buckets=method?groups.intake:groups.acquisition;
  const verified=groups.acquisition.filter(b=>b.label!=="Unknown").reduce((n,b)=>n+b.booked,0);
  const result=estimatedReturn(verified,Number(cost)*100,margin===""?NaN:Number(margin));
  const counts=new Map<string,number>();
  for(const r of received){
    const label=stageNames[salesStage(r) as keyof typeof stageNames]??"Open";
    counts.set(label,(counts.get(label)??0)+1);
  }
  return <>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[["Inquiries",received.length],["Jobs won",wins.length],["Booked revenue",revenue?usd(revenue):"Unreported"],["Open estimates",open?usd(open):"None recorded"]].map(([label,value])=>
        <div key={label} className={panel}><p className={note}>{label}</p><p className="mt-2 break-words text-lg font-semibold sm:text-xl">{value}</p></div>)}
    </div>
    <p className={note}>Inquiries use the date received. Wins and revenue use the date won. Open estimates show the current pipeline across all dates.</p>
    <div className="grid gap-4 lg:grid-cols-2">
      <section className={panel}><h3 className={heading}>Revenue breakdown</h3>
        <div className="my-3 flex flex-wrap gap-1"><button className={chip} aria-pressed={!method} onClick={()=>setMethod(false)}>Lead source</button>
          <button className={chip} aria-pressed={method} onClick={()=>setMethod(true)}>Contact method</button></div>
        {buckets.map(b=><div key={b.label} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 py-3 text-sm">
          <div><b>{b.label==="Unknown"?"Unconfirmed":b.label}</b><p className={note}>{b.received} received · {b.wins} won</p></div>
          <strong>{b.booked?usd(b.booked):"Unreported"}</strong></div>)}
        {!buckets.length&&<p className={note}>No activity in this period.</p>}
        <p className={note+" mt-2"}>{method?"A form or phone call tells us how the customer contacted you.":"Source credit requires a tracked link, dedicated number or recorded source."}</p>
      </section>
      <section className={panel}><h3 className={heading}>Where inquiries stand</h3><p className={note}>Current stages for inquiries received {range(end)}</p>
        {[...counts].map(([label,count],i)=><div key={label} className="mt-4">
          <div className="flex justify-between text-sm"><span>{label}</span><b>{count}</b></div>
          <div className="mt-2 h-2 rounded-full bg-slate-100"><div className="h-full rounded-full" style={{width:count/received.length*100+"%",background:colors[i%colors.length]}}/></div>
        </div>)}
        <p className={note+" mt-4"}>{received.length?"Closed inquiries without a recorded outcome stay unclassified.":"No inquiries in this period."}</p>
      </section>
    </div>
    <section className={panel}><h3 className={heading}>Marketing ROI</h3>
      {!verified?<p className={note+" mt-2"}>Waiting for booked revenue with a confirmed source. Estimates and unclassified outcomes are excluded.</p>:<>
        <p className={note}>{usd(verified)} with a known source, including referrals. Enter the cost for {range(end)} and your gross margin. Inputs stay in this view.</p>
        <div className="mt-4 grid gap-4 md:grid-cols-3">
          <label className={note}>Marketing cost ($)<input className={control+" block w-full"} type="number" min="0.01" step="0.01" value={cost} onChange={e=>setCost(e.target.value)}/></label>
          <label className={note}>Gross margin (%)<input className={control+" block w-full"} type="number" min="0" max="100" step="0.1" value={margin} onChange={e=>setMargin(e.target.value)}/></label>
          <div aria-live="polite" className="rounded-xl bg-blue-50 p-3">{result?<><strong>{result.percent.toFixed(1)}% estimated ROI</strong><p className={note}>{usd(result.net)} after marketing cost</p></>:<p className={note}>Enter a positive cost and a margin from 0 to 100%.</p>}</div>
        </div></>}
    </section>
  </>;
}

function Website({site,end,forms,articles,focus,archive}:{site:Site;end:string;forms:number;articles:number;focus:()=>void;archive:()=>void}){
  const t=trafficSeries([site],end).at(-1);
  const prior=t&&site.trafficHistory.find(p=>p.end===priorEnd(t.end)&&p.end.slice(-2)===t.end.slice(-2));
  const search=site.searchHistory.filter(s=>s.end<=end&&s.end===monthEnd(s.end)).at(-1);
  const older=search&&site.searchHistory.find(s=>s.end===monthEnd(priorEnd(search.end)));
  return <article className={panel}>
    <h4 className="flex items-center gap-2 text-sm font-semibold text-blue-950"><Globe2 className="size-4 shrink-0" aria-hidden/><span className="min-w-0 break-words">{site.host}</span></h4>
    <p className="mt-4 text-2xl font-semibold">{number(t?.sessions)} <span className={note}>visits <Delta value={t?.sessions} prior={prior?.sessions}/></span></p>
    <p className={note}>{t?range(t.end)+" · "+number(t.views)+" page views":"Waiting for Analytics"}</p>
    <div className="my-3 flex flex-wrap gap-x-4 border-y border-slate-100 py-3 text-sm"><span><b>{forms}</b> forms</span><span><b>{articles}</b> articles</span></div>
    <p className={note}>Google Search {search&&"· "+range(search.end)}</p>
    <p className="text-sm font-medium">{search?number(search.clicks)+" clicks · "+number(search.impressions)+" impressions":"Waiting for a full month"}</p>
    <details className="mt-3 text-sm"><summary className="cursor-pointer py-2 font-medium text-blue-800">View details</summary>
      {t&&<p className={note}>{range(t.end)} {prior&&"vs "+range(prior.end)}</p>}
      {prior&&<p>Visits {number(t?.sessions)} vs {number(prior.sessions)}<br/>Views {number(t?.views)} vs {number(prior.views)} <Delta value={t?.views} prior={prior.views}/></p>}
      {search&&older&&<><p className={note+" mt-2"}>Search · {range(search.end)} vs {range(older.end)}</p>
        <p>Clicks {number(search.clicks)} vs {number(older.clicks)} <Delta value={search.clicks} prior={older.clicks}/></p>
        <p>Impressions {number(search.impressions)} vs {number(older.impressions)} <Delta value={search.impressions} prior={older.impressions}/></p></>}
      <button className={link} onClick={focus}>View traffic <ArrowRight className="size-4"/></button>
    </details>
    <button className={link} onClick={archive}>Published articles <ArrowRight className="size-4"/></button>
  </article>;
}

type Props={articles:Article[];marketing:Marketing|null;rows:InquiryRow[];jobs:InquiryRow[];now:number;timeZone?:string};
export function ConnectMarketing({articles,marketing,rows,jobs,now,timeZone=CONNECT_LEGACY_TIMEZONE}:Props){
  const top=useRef<HTMLDivElement>(null);
  const today=centralDay(now,timeZone);
  const [tab,setTab]=useState(0),[metric,setMetric]=useState(0);
  const [host,setHost]=useState(""),[end,setEnd]=useState(today);
  const [category,setCategory]=useState(categories[0]),[all,setAll]=useState(false);
  const [limit,setLimit]=useState(9);
  const sites=marketing?.sites??[],channels=marketing?.channels??[];
  const social=tab===1&&(category==="Social posts"||category==="Upcoming");
  const selected=tab===2||social?"":host;
  const scoped=sites.filter(s=>!selected||s.host===selected);
  const hosts=[...new Set([...sites.map(s=>s.host),...articles.map(a=>a.site)])].sort();
  const lastMonth=monthEnd(priorEnd(today));
  const latest=trafficSeries(scoped,today).at(-1)?.end;
  const periods=[...new Set([today,lastMonth,end,...(latest?[latest,priorEnd(latest)]:[])])].sort().reverse();
  const allDates=tab===1&&all&&category!=="Upcoming";
  const archive=articles.filter(a=>(!selected||a.site===selected)&&a.date<=today);
  const published=archive.filter(a=>inPeriod(a.date,end));
  const work=allDates?archive:published;
  const featured=(published.length?published:archive).slice(0,3);
  const updates=scoped.filter(s=>s.pushed&&(allDates||inPeriod(dayOf(s.pushed,timeZone),end)));
  const leads=jobs.filter(r=>Date.parse(r.received_at)<=now&&(!selected||(route(r)==="Website form"&&inquiryWebsite(r.page_url)===selected)));
  const dated=leads.map(r=>({r,day:dayOf(r.received_at,timeZone)}));
  const received=dated.filter(x=>inPeriod(x.day,end)).map(x=>x.r);
  const totalOn=(d:string)=>dated.filter(x=>inPeriod(x.day,d)).length;
  const intake=intakeSummary(received,inquiryWebsite);
  const methods:[string,number][]=[...intake.sites,["Phone calls",intake.calls],["Other",intake.other]];
  const series=trafficSeries(scoped,end),traffic=series.at(-1);
  const priorSeries=trafficSeries(scoped,priorEnd(end));
  const previous=(day:string)=>priorSeries.find(p=>p.end===priorEnd(day)&&p.end.slice(-2)===day.slice(-2));
  const prior=traffic&&previous(traffic.end);
  const key=metric===1?"views":"sessions";
  const points=metric===2?Array.from({length:Number(end.slice(-2))},(_,i)=>{
    const day=end.slice(0,8)+String(i+1).padStart(2,"0");
    return {end:day,value:totalOn(day),previous:priorEnd(day).slice(-2)===day.slice(-2)?totalOn(priorEnd(day)):undefined};
  }):series.map(p=>({end:p.end,value:p[key],previous:previous(p.end)?.[key]}));
  const metrics=[
    {title:"Website visits",value:traffic?.sessions,prior:prior?.sessions,icon:Globe2},
    {title:"Page views",value:traffic?.views,prior:prior?.views,icon:Eye},
    {title:selected?"Form inquiries":"Inquiries",value:received.length,prior:priorEnd(end).slice(-2)===end.slice(-2)?totalOn(priorEnd(end)):undefined,icon:Users},
    {title:"Articles published",value:published.length,prior:undefined,icon:Newspaper},
  ];
  function go(next:number,filter=categories[0],site=selected,full=false){
    setTab(next);setCategory(filter);setHost(site);setLimit(9);setAll(full);
    top.current?.scrollIntoView({block:"start"});
  }
  return <div ref={top} className="min-w-0 scroll-mt-4 space-y-5 text-slate-900">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex max-w-full flex-wrap gap-1 rounded-2xl border border-slate-200 bg-white p-1">
        {tabs.map((title,i)=>{
          const Icon=[ChartNoAxesCombined,BriefcaseBusiness,CircleDollarSign][i];
          return <button key={title} className={chip+" max-sm:px-2 max-sm:text-xs"} aria-pressed={tab===i} onClick={()=>go(i,categories[0],host)}>
            <Icon className="hidden size-4 sm:block" aria-hidden/>{title}</button>;
        })}
      </div>
      <div className="flex max-w-full flex-wrap items-center gap-2">
        {tab!==2&&!social?<select className={control} aria-label="Website" value={host} onChange={e=>{setHost(e.target.value);setLimit(9)}}>
          <option value="">All websites</option>{hosts.map(h=><option key={h}>{h}</option>)}</select>:<span className={note}>All websites</span>}
        {!allDates&&!(tab===1&&category==="Upcoming")&&<label className={control+" flex items-center gap-1"}>
          <CalendarDays className="size-4" aria-hidden/><select aria-label="Reporting period" value={end} onChange={e=>{setEnd(e.target.value);setLimit(9)}}>
            {periods.map(d=><option key={d} value={d}>{range(d)}, {d.slice(0,4)}</option>)}</select></label>}
      </div>
    </div>
    {tab===0&&<>
      <section aria-label="Marketing summary" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {metrics.map(({title,value,prior:before,icon:Icon},i)=>{
          const until=i<2?traffic?.end:end;
          return <button key={title} aria-pressed={i===metric} onClick={()=>i===3?go(1,"Articles"):setMetric(i)}
            className={panel+" flex flex-col items-start text-left hover:border-blue-400 aria-pressed:border-blue-500 aria-pressed:ring-1 aria-pressed:ring-blue-500"}>
            <span className="flex w-full flex-wrap items-center justify-between gap-1 text-sm font-semibold text-slate-700">{title}<Icon aria-hidden className="size-5" style={{color:colors[i]}}/></span>
            <span className="my-2 text-2xl font-semibold tracking-tight sm:text-3xl">{number(value)}</span>
            <span className={note}>{until?range(until):"Awaiting data"}{i===0?" · Sessions":""}</span>
            {until&&before!=null&&<span className={note}><Delta value={value} prior={before}/>vs {range(priorEnd(until))}{!before?" (0)":""}</span>}
            {i===2&&<span className={note}>{intake.forms} forms{!selected&&" · "+intake.calls+" calls"}</span>}
            {i===3&&<span className="mt-1 text-xs font-semibold text-blue-800">Browse articles →</span>}
          </button>;
        })}
      </section>
      <div className="grid gap-4 lg:grid-cols-[1.65fr_1fr]">
        <Trend key={metric+end+selected} metric={metrics[metric].title} points={points}/>
        <section className={panel}><h3 className={heading}>How people reached you</h3>
          <p className={note}>{received.length} inquiries · {range(end)}</p>
          <div className="my-4 flex h-3 gap-0.5 overflow-hidden rounded-full bg-slate-100">
            {methods.map(([label,n],i)=>n>0&&<span key={label} style={{background:colors[i%colors.length],width:n/received.length*100+"%"}}/>)}
          </div>
          {methods.map(([label,n],i)=>n>0&&<div key={label} className="flex items-center gap-2 py-1.5 text-sm">
            <span className="size-2 shrink-0 rounded-full" style={{background:colors[i%colors.length]}}/><span className="min-w-0 flex-1 break-words">{label}</span><b>{n}</b></div>)}
          <p className={note+" mt-3"}>{selected?"Only forms submitted on this website are included.":"Calls are counted separately from website forms."}</p>
        </section>
      </div>
      <section aria-label="Website performance">
        <h3 className={heading+" mb-3"}>Website performance</h3>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{scoped.map(s=><Website key={s.host} site={s} end={end}
          forms={intake.sites.find(([h])=>h===s.host)?.[1]??0} articles={published.filter(a=>a.site===s.host).length}
          focus={()=>{setMetric(0);go(0,"All work",s.host)}} archive={()=>go(1,"Articles",s.host,true)}/>)}</div>
        {!scoped.length&&<p className={note}>No website reports available.</p>}
      </section>
      <section className={panel}>
        <div className="mb-3 flex flex-wrap items-center justify-between"><h3 className={heading}>Latest articles</h3>
          <button className={link} onClick={()=>go(1,"Articles",selected,true)}>View all {archive.length} articles <ArrowRight className="size-4"/></button></div>
        {!published.length&&<p className={note+" mb-3"}>No articles in this period.{archive.length>0&&" Showing the latest across all dates."}</p>}
        <Articles items={featured} featured/>
      </section>
      <div className="flex flex-wrap items-center justify-between"><h3 className={heading}>Social channels · All websites</h3>
        <button className={link} onClick={()=>go(1,"Social posts")}>View posts <ArrowRight className="size-4"/></button></div>
      <Channels channels={channels} timeZone={timeZone} end={end}/>
    </>}
    {tab===1&&<>
      <h3 className={heading}>What Compass is doing for you</h3>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1">{categories.map(c=><button key={c} className={chip} aria-pressed={category===c} onClick={()=>{setCategory(c);setLimit(9)}}>{c}</button>)}</div>
        {category!=="Upcoming"&&<label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={all} onChange={e=>{setAll(e.target.checked);setLimit(9)}}/>All publication dates</label>}
      </div>
      {(category==="All work"||category==="Articles")&&<section aria-label="Published work" className={panel}>
        <h3 className={heading}>Published articles · {work.length}</h3>
        <p className={note}>{allDates?"All dates":range(end)} · {selected||"All websites"}</p>
        <Articles items={work.slice(0,limit)}/>
        {limit<work.length&&<button className={link} onClick={()=>setLimit(work.length)}>Show all {work.length} articles</button>}
        {!work.length&&!allDates&&<button className={link} onClick={()=>setAll(true)}>Browse all dates</button>}
      </section>}
      {(category==="All work"||category==="Site updates")&&<section className={panel}>
        <h3 className={heading}>Latest site updates</h3>
        {!updates.length&&<p className={note}>No latest site update falls in this period.</p>}
        {updates.map(s=><div className="mt-3 flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-3 text-sm" key={s.host}>
          <strong className="min-w-0 break-words">{s.host}</strong><span>Site updated · {date(dayOf(s.pushed!,timeZone))}, {dayOf(s.pushed!,timeZone).slice(0,4)}</span></div>)}
      </section>}
      {(category==="All work"||social)&&<><p className={note}>Social channels · All websites</p><Channels channels={channels} timeZone={timeZone} category={category} end={allDates?"":end}/></>}
    </>}
    {tab===2&&<Sales key={end} rows={rows} jobs={jobs} received={received} end={end}/>}
  </div>;
}
