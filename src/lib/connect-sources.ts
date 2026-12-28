import type { InquiryRow } from "./inquiries-data";

export const sources={
  google_ads:"Google Ads",google_organic:"Google organic",gbp:"Google Business Profile",
  facebook:"Facebook",meta_ads:"Meta Ads",referral:"Referral",other:"Other",unknown:"Unknown",
};
type Source=keyof typeof sources;
export type SourceReview={
  lastContact?: {at:string; method:"Email"|"Text"|"Call"} | null;
  route:string; revision:number; kind:"unreviewed"|"opportunity"|"linked"|"test";
  primary:string|null; source:Source|"auto"; evidence:"auto"|"reported"|"reviewed";
  mapped:Source[]|null;
};
export function primaryLead(r:InquiryRow){
  return r.connect_source?.kind!=="test"&&r.connect_source?.kind!=="linked";
}
export function route(r:InquiryRow){ return r.connect_source?.route??"Other"; }

// The dashboard and its month filters count the same independent inquiries.
// A linked follow-up contact stays in the full history of its primary job.
export function intakeSummary(rows: InquiryRow[], website: (url:string|null)=>string) {
  const sites = new Map<string,number>();
  let forms=0, calls=0, other=0;
  for (const row of rows) {
    if (!primaryLead(row)) continue;
    switch (route(row)) {
      case "Website form": {
        const host = website(row.page_url);
        sites.set(host, (sites.get(host) ?? 0) + 1);
        forms++;
        break;
      }
      case "Phone call": calls++; break;
      default: other++;
    }
  }
  return {forms, calls, other, sites:[...sites].sort(([a,n],[b,m])=>m-n || a.localeCompare(b))};
}

// A form host identifies the destination, never the acquisition channel.
// Keep only recognized hints. Never render arbitrary query parameters or click IDs.
export function hints(r:InquiryRow){
  const found:{source:Source;via:string}[]=[];
  for(const source of r.connect_source?.mapped??[]) found.push({source,via:"Dedicated number"});
  if(route(r)!=="Website form"||!r.page_url)return found;
  let url:URL;
  try{url=new URL(r.page_url);}catch{return found;}
  if(url.protocol!=="https:")return found;
  const tags=(key:string)=>url.searchParams.getAll(key).map(x=>x.trim().toLowerCase()).filter(Boolean);
  const add=(source:Source,via="Tagged link")=>found.push({source,via});
  if(["gclid","gbraid","wbraid"].some(k=>tags(k).length))add("google_ads","Google ad click");
  const media=tags("utm_medium");
  for(const name of tags("utm_source")){
    if(["gbp","gmb","google_business_profile"].includes(name))add("gbp");
    if(["google_ads","googleads"].includes(name))add("google_ads");
    if(["facebook","fb"].includes(name)&&!media.length)add("facebook");
    for(const medium of media){
      const paid=["cpc","ppc","paid","paid_social","paid_search","paid-social"].includes(medium);
      if(name==="google"){
        if(paid)add("google_ads");
        if(["gbp","gmb","local"].includes(medium))add("gbp");
        if(medium==="organic")add("google_organic");
      }
      if(["facebook","fb","meta","instagram"].includes(name)&&paid)add("meta_ads");
      if(["facebook","fb"].includes(name)&&["organic","social","referral"].includes(medium))add("facebook");
    }
  }
  return found;
}
function resolve(group:InquiryRow[]):Source{
  const chosen=group[0].connect_source?.source;
  if(chosen&&chosen!=="auto")return chosen;
  const evidence=new Set(group.flatMap(row=>{
    const manual=row.connect_source?.source;
    return manual&&manual!=="auto"?[manual]:hints(row).map(h=>h.source);
  }));
  return evidence.size===1?[...evidence][0]:"unknown";
}

type Bucket={label:string; received:number; qualified:number; wins:number; booked:number; leads:InquiryRow[]};
export function breakdown(rows:InquiryRow[],received:InquiryRow[],booked:InquiryRow[]){
  const intake=new Map<string,Bucket>(),acquisition=new Map<string,Bucket>();
  function bucket(map:Map<string,Bucket>,label:string){
    const b:Bucket=map.get(label)??{label,received:0,qualified:0,wins:0,booked:0,leads:[]};
    map.set(label,b);
    return b;
  }
  const unique=(list:InquiryRow[])=>new Map(list.map(r=>[r.id,r]));
  const all=unique(rows), cohort=unique(received),wins=unique(booked);
  const children=new Map<string,InquiryRow[]>();
  for(const row of all.values()){
    const parent=row.connect_source?.primary;
    if(parent&&row.connect_source?.kind==="linked"){
      const links=children.get(parent)??[];
      links.push(row); children.set(parent,links);
    }
    if(cohort.has(row.id)&&row.connect_source?.kind!=="test")bucket(intake,route(row)).received++;
  }
  for(const row of all.values()){
    if(!primaryLead(row))continue;
    const group=[row,...(children.get(row.id)??[])];
    const credit=bucket(acquisition,sources[resolve(group)]);
    const entry=bucket(intake,route(row));
    for(const b of [entry,credit]){
      if(cohort.has(row.id)){
        if(b===credit)b.received++;
        if(row.connect_source?.kind==="opportunity"||group.length>1||
           ["estimate","won","lost"].includes(row.connect_sale?.stage??""))b.qualified++;
      }
      if(wins.has(row.id)&&row.connect_sale?.stage==="won"){
        b.wins++;
        b.booked+=row.connect_sale.agreed??0;
        b.leads.push(row);
      }
    }
  }
  const visible=(map:Map<string,Bucket>)=>[...map.values()].filter(b=>b.received||b.wins)
    .sort((a,b)=>b.booked-a.booked||b.received-a.received||a.label.localeCompare(b.label));
  return {acquisition:visible(acquisition),intake:visible(intake)};
}
