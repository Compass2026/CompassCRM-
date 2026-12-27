"use server";

import { foundationPostsFile } from "../../../../../../supabase/functions/content-drafter/foundation-blog";
import { createHash } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamRole } from "@/lib/team";
import { isUuid } from "@/lib/tasks";
import { submitDraftAction, approveDraftAction, queueBlogAction } from "@/app/draft-actions";
import type { Database } from "@/lib/database.types";

type Draft=Database["public"]["Tables"]["content_drafts"]["Row"];
type Fields=Record<string, unknown>;
type Checks={
  rpc(name:"prepare_blog_correction",args:{p_draft:string;p_hash:string;p_time:string}):Promise<{data:string|null;error:{message:string}|null}>;
  rpc(name:"content_draft_review_hash",args:{d:Draft}):Promise<{data:string|null}>;
  rpc(name:"content_site_destination",args:{p_client:string;p_service:string}):Promise<{data:Fields|null}>;
};
export type Decision={
  ref:string; client:string; id:string; version:number; hash:string; title:string;
  at:string|null; url:string; note:string; patch?:Fields; reviewed?:boolean; prepare?:boolean; prior?:string; freshBrief?:string;
};

function stable(value:unknown):string{
  if(Array.isArray(value))return "["+value.map(stable).join(",")+"]";
  if(value&&typeof value==="object")return "{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+stable((value as Fields)[k])).join(",")+"}";
  return JSON.stringify(value);
}
function difference(old:Fields,live:Fields){
  if(!old||!live)return "changed";
  if(old.intake&&old.kind==="blog")return "intake";
  for(const k of ["client","target","brand","cta","rules"])if(stable(old[k])!==stable(live[k]))return "changed";
  if(stable(old.gate)===stable(live.gate))return "same";
  const omit=(g:unknown)=>({...g as Fields,usable_claims:null});
  return stable(omit(old.gate))===stable(omit(live.gate))?"claim count":"changed";
}

export async function decide(x:Decision,mode:"check"|"approve"|"schedule"|"stage"|"release"|"prepare"):Promise<string>{
  const db=await createClient();
  if((await getCurrentTeamRole(db))?.role!=="admin")return "Admin required";
  if(!x||!isUuid(x.id)||!isUuid(x.client)||!Number.isInteger(x.version)||x.version<1||
     !/^sha256:[0-9a-f]{64}$/.test(x.hash)||!/^B[0-9]{3,5}$/.test(x.ref)||
     typeof x.note!=="string"||!x.note.trim()||x.note.length>1400||
     !["check","approve","schedule","stage","release","prepare"].includes(mode))return "Invalid decision";
  const preparing=mode==="prepare";
  if(!!x.prepare!==preparing||x.prior&&!isUuid(x.prior))return "Unexpected repair mode";
  const staging=mode==="stage";
  const releasing=mode==="release";
  if((x.patch!==undefined)!==staging||!!x.reviewed!==releasing)return "Unexpected decision mode";
  if((mode==="schedule"||preparing||staging||releasing)&&(!x.at||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:00Z$/.test(x.at)||
    !Number.isFinite(Date.parse(x.at))||Date.parse(x.at)<Date.now()+300000))return "Future time required";
  if(mode==="approve"&&x.at!==null)return "Approval only requires an empty time";
  const checks=db as unknown as Checks;
  const read=async()=> (await db.from("content_drafts").select("*").eq("client_id",x.client).eq("id",x.id).single()).data;
  const d=await read();
  if(!d||d.deliverable!=="blog"||d.status!==(preparing&&x.prior?"approved":releasing?"in_review":"draft")||d.title!==x.title||d.version!==x.version||
     (d.approved_version&&!(preparing&&x.prior))||d.superseded_by||(d.final_content_post_id&&!x.prior)||!d.hero_asset_id||!d.service_id||
     !d.hero_alt||!d.slug)return "Draft changed";
  const matches=async(row:Draft)=> (await checks.rpc("content_draft_review_hash",{d:{...row,version:x.version}})).data===x.hash;
  if(!await matches(d))return "Review hash changed or unavailable";
  const clear=async()=>{
    if(x.prior){
      if(!d.final_content_post_id||!d.plan_item_id||!x.at)return false;
      const {data:prior}=await db.from("blog_publications").select("id,status,scheduled_at,snapshot")
        .eq("draft_id",d.id).eq("client_id",d.client_id);
      if(!prior||prior.length!==1||prior[0].id!==x.prior||prior[0].status!==(preparing?"queued":"cancelled")||
        Date.parse(prior[0].scheduled_at)!==Date.parse(x.at)||(prior[0].snapshot as Fields).slug!==d.slug)return false;
      const {data:post}=await db.from("content_posts").select("status,published_at,url").eq("client_id",d.client_id).eq("id",d.final_content_post_id).single();
      if(!post||post.published_at||post.url||post.status!==(preparing?"approved":"draft"))return false;
    }else{
    const {data:p}=await db.from("blog_publications").select("id").eq("draft_id",d.id).limit(1);
    if(!p||p.length)return false;
    }
    const ids=[...new Set([d.request_task_id,d.source_task_id].filter((s):s is string=>!!s))];
    if(ids.length){
      const {data:tasks}=await db.from("tasks").select("claimed_by,claimed_at").in("id",ids);
      if(tasks?.length!==ids.length||tasks.some(t=>/tyson/i.test(t.claimed_by||"")||
        (t.claimed_by&&t.claimed_at&&Date.parse(t.claimed_at)>Date.now()-3600000)))return false;
    }
    if(d.plan_item_id){
      const {data:plan}=await db.from("content_plan_items").select("hold,retired_at,not_delivered_at,content_post_id,output_url").eq("id",d.plan_item_id).single();
      if(!plan||plan.content_post_id!==(x.prior?d.final_content_post_id:null)||plan.hold!=null||plan.output_url!=null||plan.retired_at!=null||plan.not_delivered_at!=null)return false;
    }
    return true;
  };
  if(!await clear())return "Prior work or ownership conflict";
  const {data:dest}=await checks.rpc("content_site_destination",{p_client:x.client,p_service:d.service_id});
  if(!dest||typeof dest.url!=="string")return "Missing site";
  const slotFree=async()=>{
    if(!x.at)return false;
    const {data}=await db.from("blog_publications").select("id").eq("client_id",x.client)
      .eq("snapshot->destination->>site_id",String(dest.site_id)).neq("status","cancelled")
      .or("scheduled_at.eq."+x.at+",snapshot->>slug.eq."+d.slug).limit(1);
    return !!data&&!data.length;
  };
  if(x.at){
    const paths=dest.content_paths as Fields;
    if(dest.controlled_by_compass!==true||!dest.repo_url||!dest.branch||!dest.content_adapter||
       !paths||typeof paths.blog_route!=="string"||!/^\/[a-z0-9/-]*\{slug\}\/?$/.test(paths.blog_route)||
       !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(d.slug)||new URL(paths.blog_route.replace("{slug}",d.slug),dest.url).href!==x.url)return "Check website adapter or route";
    if(dest.content_adapter==="foundation_brand_content"){
      try{foundationPostsFile(paths);}catch{return "Check website adapter or route";}
    }
    if(!(preparing&&x.prior)&&!await slotFree())return "Check existing slot or slug";
  }else if(dest.url!==x.url)return "Manual site changed";

  const {data:asset}=await db.from("brand_assets").select("storage_path,content_hash,creative_use")
    .eq("client_id",x.client).eq("id",d.hero_asset_id).single();
  if(!asset?.storage_path||asset.creative_use==="excluded")return "Image unavailable";
  const {data:file}=await db.storage.from("brand-assets").download(asset.storage_path);
  if(!file||createHash("sha256").update(Buffer.from(await file.arrayBuffer())).digest("hex")!==asset.content_hash)return "Image mismatch";
  if(preparing&&x.at){
    const {data:id,error}=await checks.rpc("prepare_blog_correction",{p_draft:x.id,p_hash:x.hash,p_time:x.at});
    return id?"Prepared for editing":error?.message?.slice(0,200)||"Preparation refused";
  }
  const {data:links}=await db.from("content_draft_claims").select("claim_id").eq("draft_id",d.id);
  if(!links||(!staging&&!links.length))return "Check evidence";
  let ready=d;
  if(releasing){
    if((d.lint as Fields|null)?.ok!==true||!d.brief_hash)return "Missing live checks";
  }else{
  const draft={title:d.title,slug:d.slug,meta_title:d.meta_title,meta_description:d.meta_description,h1:d.h1,
    body_markdown:d.body_markdown,tldr:d.tldr,outline:d.outline,internal_links:d.internal_links,cta:d.cta,
    hero_asset_id:d.hero_asset_id,hero_alt:d.hero_alt,claim_ids:links.map(c=>c.claim_id)};
  const invoke=(kind:string,extra:Fields={})=>db.functions.invoke("content-drafter",{body:{mode:kind,draft_id:d.id,...extra}});
  const patch=x.patch;
  if(staging){
    if(!patch||typeof patch!=="object"||Array.isArray(patch)||patch.slug!==d.slug||
      stable(patch.cta)!==stable(d.cta)||!Array.isArray(patch.claim_ids)||!patch.claim_ids.length||
      Object.keys(patch).some(k=>!(Object.prototype.hasOwnProperty.call(draft,k))||k.startsWith("hero")))return "Invalid editorial correction";
    Object.assign(draft,patch);
  }
  const {data:lint,error}=await invoke("check",{draft});
  if(error||!lint)return "Live check unavailable or refused";
  if(lint.ok!==true)return "Hold: "+(lint.problems??[]).map((p:{code:string;match?:string})=>p.code+(p.match?" "+p.match.slice(0,120):"")).join(", ");
  const {data:brief}=await invoke("brief");
  if(!brief?.eligible||!brief.brief_hash||brief.brief_hash!==lint.brief_hash)return "Brief changed";
  const diff=difference(d.brief as Fields,brief.brief);
  if(diff==="changed"&&(!staging||x.freshBrief!==brief.brief_hash))return "Changed foundation "+brief.brief_hash;
  if(mode==="check")return "Passed: "+diff;
  const current=await read();
  if(!current||current.version!==d.version||current.status!=="draft"||!await matches(current)||!await clear())return "Reload changed draft";
  if(staging){
    const {data:r,error:e}=await invoke("submit",{draft,brief_hash:brief.brief_hash,runtime:"Owner-directed blog corrections"});
    if(e||r?.status!=="in_review")return "Correction refused";
    return "Staged for review";
  }
  if(diff==="same"){
    const r=await submitDraftAction(x.client,x.id,x.version);
    if(!r.ok)return r.error||"Submission refused";
  }else{
    // Ask the existing drafter to revalidate the identical article and build
    // its missing or stale brief. Never supply new copy from the browser.
    const {data:submitted}=await invoke("submit",{draft,brief_hash:brief.brief_hash,runtime:"Reviewed blog metadata refresh"});
    if(submitted?.status!=="in_review")return "Refresh refused";
  }
  const submitted=await read();
  if(!submitted)return "Missing submission";
  ready=submitted;
  if(!ready||ready.status!=="in_review"||!await matches(ready)||!await clear()||
     difference(ready.brief as Fields,brief.brief)!=="same")return "Review changed after submission";
  }
  if(releasing){
    const latest=await read();
    if(!latest||latest.status!=="in_review"||latest.version!==x.version||!await matches(latest)||
       !await clear()||!await slotFree())return "Review changed";
  }
  const note=new FormData();
  note.set("review_note",x.ref+" · reviewed v"+x.version+" · "+x.hash+" · "+x.note);
  const ok=await approveDraftAction(x.client,x.id,ready.version,{},note);
  if(!ok.ok)return ok.error||"Approval refused";
  if(mode==="approve")return "Approved only";
  const approved=await read();
  if(!approved||approved.status!=="approved"||approved.approved_version!==ready.version||
     !await matches(approved)||!await slotFree())return "Approved, recheck queue";
  const f=new FormData();
  f.set("draft_id",x.id);f.set("client_id",x.client);f.set("version",String(ready.version));f.set("scheduled_at",x.at!);
  const queued=await queueBlogAction({},f);
  return queued.ok?"Queued":queued.error||"Check queue";
}
