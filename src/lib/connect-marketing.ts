export type Snapshot = {start:string; end:string};
export type Traffic = Snapshot & {sessions:number;views:number};
export type Search = Snapshot & {clicks:number;impressions:number};
export type Site = {
  trafficHistory: Traffic[];
  searchHistory: Search[];
  host:string; pushed:string|null;
  traffic:(Snapshot & {sessions:number;views:number})|null;
  search:(Snapshot & {clicks:number;impressions:number})|null;
};
type Post = {format?:string;excerpt?:string} & ({state:"published";at:string;url:string}|{state:"scheduled";at:string;url:null});
export type Channel = {name?:string;page?:string;synced?:string;platform:"facebook"|"google_business";state:"missing"|"off"|"check"|"enabled";posts:Post[]};
export type Marketing = {sites:Site[];channels:Channel[]};
function object(x:unknown): x is Record<string,unknown> {
  return !!x && typeof x==="object" && !Array.isArray(x);
}
function integer(x:unknown): x is number {
  return typeof x==="number" && Number.isSafeInteger(x) && x>=0;
}
function stamp(x:unknown): x is string {
  return typeof x==="string" && /^\d{4}-\d\d-\d\dT/.test(x) && Number.isFinite(Date.parse(x));
}
function period(x:unknown):x is Snapshot & Record<string,unknown> {
  if(!object(x))return false;
  const day=(d:unknown): d is string=>typeof d==="string"&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d));
  return day(x.start)&&day(x.end)&&x.start<=x.end;
}
function traffic(t: unknown) {
  return period(t)&&integer(t.sessions)&&integer(t.views)
    ? {start:t.start,end:t.end,sessions:t.sessions,views:t.views} : null;
}
function search(g: unknown) {
  return period(g)&&integer(g.clicks)&&integer(g.impressions)
    ? {start:g.start,end:g.end,clicks:g.clicks,impressions:g.impressions} : null;
}
function history<T extends Snapshot>(list:unknown, latest:T|null, parse:(x:unknown)=>T|null, now:number){
  const valid=new Map<string,T>();
  for(const raw of [...(Array.isArray(list)?list:[]),latest]){
    const point=parse(raw);
    if(point && point.start.endsWith("-01") && point.start.slice(0,7)===point.end.slice(0,7)
      && Date.parse(point.end)<=now) valid.set(point.end,point);
  }
  return [...valid.values()].sort((a,b)=>a.end.localeCompare(b.end));
}
export function marketingFeed(raw:unknown,now:number):Marketing|null {
  if(!object(raw)||!Array.isArray(raw.sites)||!Array.isArray(raw.channels))return null;
  const sites:Site[]=[], channels:Channel[]=[];
  for(const s of raw.sites){
    if(!object(s)||typeof s.host!=="string"||!/^([a-z0-9-]+\.)+[a-z0-9-]+$/.test(s.host))continue;
    const t=traffic(s.traffic),g=search(s.search);
    sites.push({host:s.host,pushed:stamp(s.pushed)&&Date.parse(s.pushed)<=now?s.pushed:null,
      traffic:t,search:g, trafficHistory:history(s.trafficHistory,t,traffic,now),
      searchHistory:history(s.searchHistory,g,search,now)});
  }
  for(const c of raw.channels){
    if(!object(c)||(c.platform!=="facebook"&&c.platform!=="google_business")||!Array.isArray(c.posts))continue;
    const state=c.state==="enabled"||c.state==="off"||c.state==="missing"?c.state:"check";
    const posts:Post[]=[];
    const page=c.platform==="facebook"&&typeof c.page==="string"&&/^\d{5,25}$/.test(c.page)?c.page:null;
    if(c.page!=null&&!page)continue;
    const name=page&&typeof c.name==="string"?c.name.slice(0,90):null;
    const links=new Set<string>();
    for(const p of c.posts){
      if(!object(p)||!stamp(p.at))continue;
      const format=page&&typeof p.format==="string"&&["Photo","Reel","Video","Post"].includes(p.format)?{format:p.format}:{};
      if(p.state==="scheduled"&&state==="enabled"&&Date.parse(p.at)>now)
        posts.push({state:"scheduled",at:p.at,url:null,...format});
      if(p.state!=="published"||typeof p.url!=="string"||Date.parse(p.at)>now||links.has(p.url))continue;
      const pattern=c.platform==="facebook"?/^https:\/\/(www\.)?facebook\.com\/\d+_\d+$/:
        /^https:\/\/local\.google\.com\/place\?id=\d+&use=posts&lpsid=[a-zA-Z0-9_-]+$/;
      if(!pattern.test(p.url))continue;
      if(page&&!p.url.endsWith("/"+page+"_"+p.url.split("_").at(-1)))continue;
      const excerpt=page&&typeof p.excerpt==="string"?{excerpt:p.excerpt.slice(0,180)}:{};
      links.add(p.url);posts.push({state:"published",at:p.at,url:p.url,...format,...excerpt});
    }
        channels.push({platform:c.platform,state,posts,...(page&&name?{page,name}:{}),
      ...(page&&stamp(c.synced)?{synced:c.synced}:{})});
  }
  return {sites,channels};
}

export function priorEnd(end:string){
  const date=new Date(end+"T12:00:00Z");
  const last=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),0,12));
  last.setUTCDate(Math.min(last.getUTCDate(),date.getUTCDate()));
  return last.toISOString().slice(0,10);
}

// Imports are cumulative. Sum hosts only on days covered by every selected site.
export function trafficSeries(sites:Site[],end:string){
  const totals=new Map<string,{end:string;sessions:number;views:number;count:number}>();
  for(const site of sites) for(const t of site.trafficHistory){
    if(t.end>end||t.end.slice(0,7)!==end.slice(0,7))continue;
    const point=totals.get(t.end)??{end:t.end,sessions:0,views:0,count:0};
    point.sessions+=t.sessions;
    point.views+=t.views;
    point.count++;
    totals.set(t.end,point);
  }
  return [...totals.values()].filter(p=>p.count===sites.length).sort((a,b)=>a.end.localeCompare(b.end));
}

export function estimatedReturn(revenue:number,cost:number,margin:number) {
  if(![revenue,cost,margin].every(Number.isFinite)||revenue<=0||cost<=0||margin<0||margin>100)return null;
  const net=revenue*margin/100-cost;
  return {net,percent:net/cost*100};
}
