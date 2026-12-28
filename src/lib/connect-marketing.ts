export type Snapshot = {start:string; end:string};
type Site = {
  host:string; pushed:string|null;
  traffic:(Snapshot & {sessions:number;views:number})|null;
  search:(Snapshot & {clicks:number;impressions:number})|null;
};
type Post = {state:"published";at:string;url:string}|{state:"scheduled";at:string;url:null};
export type Channel = {platform:"facebook"|"google_business";state:"missing"|"off"|"check"|"enabled";posts:Post[]};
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
export function marketingFeed(raw:unknown,now:number):Marketing|null {
  if(!object(raw)||!Array.isArray(raw.sites)||!Array.isArray(raw.channels))return null;
  const sites:Site[]=[], channels:Channel[]=[];
  for(const s of raw.sites){
    if(!object(s)||typeof s.host!=="string"||!/^([a-z0-9-]+\.)+[a-z0-9-]+$/.test(s.host))continue;
    const t=s.traffic,g=s.search;
    sites.push({host:s.host,pushed:stamp(s.pushed)&&Date.parse(s.pushed)<=now?s.pushed:null,
      traffic:period(t)&&integer(t.sessions)&&integer(t.views)?{start:t.start,end:t.end,sessions:t.sessions,views:t.views}:null,
      search:period(g)&&integer(g.clicks)&&integer(g.impressions)?{start:g.start,end:g.end,clicks:g.clicks,impressions:g.impressions}:null});
  }
  for(const c of raw.channels){
    if(!object(c)||(c.platform!=="facebook"&&c.platform!=="google_business")||!Array.isArray(c.posts))continue;
    const state=c.state==="enabled"||c.state==="off"||c.state==="missing"?c.state:"check";
    const posts:Post[]=[];
    const links=new Set<string>();
    for(const p of c.posts){
      if(!object(p)||!stamp(p.at))continue;
      if(p.state==="scheduled"&&state==="enabled"&&Date.parse(p.at)>now)
        posts.push({state:"scheduled",at:p.at,url:null});
      if(p.state!=="published"||typeof p.url!=="string"||Date.parse(p.at)>now||links.has(p.url))continue;
      const pattern=c.platform==="facebook"?/^https:\/\/(www\.)?facebook\.com\/\d+_\d+$/:
        /^https:\/\/local\.google\.com\/place\?id=\d+&use=posts&lpsid=[a-zA-Z0-9_-]+$/;
      if(!pattern.test(p.url))continue;
      links.add(p.url);posts.push({state:"published",at:p.at,url:p.url});
    }
    channels.push({platform:c.platform,state,posts});
  }
  return {sites,channels};
}
