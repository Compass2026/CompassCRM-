"use server";
import { createHash } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamRole } from "@/lib/team";
import { sourceAssetsCaller } from "@/lib/source-assets-call";
import { isUuid } from "@/lib/tasks";
import { registerAssetAction } from "@/app/brand-actions";
import { recordAssetHashAction } from "@/app/creative-use-actions";
import { setDraftHeroAction } from "@/app/draft-actions";

export type Graphic = {ref:string; client:string; draft:string; version:number; title:string; alt:string; origin:string; sha:string; body:string; image:string; workspace?:string; media?:"illustration"|"client_photo"|"client_video"};
export async function addGraphic(g:Graphic):Promise<string>{
  const db=await createClient();
  if((await getCurrentTeamRole(db))?.role!=="admin")return "Admin required";
  const hex=/^[a-f0-9]{64}$/;
  if(!g || !isUuid(g.client)|| !isUuid(g.draft)||!Number.isInteger(g.version)||g.version<1||
     !/^B[0-9]{3,5}$/.test(g.ref)|| !hex.test(g.sha)|| !hex.test(g.origin)|| !hex.test(g.body)||
     typeof g.image!=="string"||g.image.length>750000||typeof g.alt!=="string"||!g.alt.trim()||g.alt.length>250)
    return "Invalid item";
  const file=Buffer.from(g.image,"base64");
  if(file.toString("ascii",0,4)!=="RIFF"||file.toString("ascii",8,12)!=="WEBP"||
     createHash("sha256").update(file).digest("hex")!==g.sha) return "File mismatch";
  const {data:d}=await db.from("content_drafts")
    .select("id,title,body_markdown,version,status,deliverable,hero_asset_id,final_content_post_id,approved_version,superseded_by,source_task_id,request_task_id,plan_item_id")
    .eq("id",g.draft).eq("client_id",g.client).single();
  if(!d||d.version!==g.version||d.status!=="draft"||d.deliverable!=="blog"||d.title!==g.title||
    d.hero_asset_id||d.approved_version!=null||d.final_content_post_id||d.superseded_by||
    createHash("sha256").update((d.body_markdown||"").replaceAll("\r","")).digest("hex")!==g.body)
    return "Draft changed or unavailable";
  const {data:workspaces}=await db.from("client_brand_workspaces").select("id").eq("client_id",g.client).limit(1);
  if(!workspaces) return "Workspace access unavailable";
  if(workspaces.length){
    if(!g.workspace||!isUuid(g.workspace)||!g.media||!["illustration","client_photo","client_video"].includes(g.media))
      return "Shared workspace requires a prepared assignment";
    const preflight=db as unknown as {
      rpc(name:"blog_header_pending",args:Record<string,unknown>):Promise<{data:boolean|null;error:unknown}>;
    };
    const {data:pending,error}=await preflight.rpc("blog_header_pending",{
      p_draft:d.id,p_client:g.client,p_version:d.version,p_workspace:g.workspace,
      p_file:g.sha,p_original:g.origin,p_origin:g.media,p_alt:g.alt
    });
    if(error||pending!==true) return "No current blog image permission";
  }else if(g.workspace||g.media) return "Workspace mismatch";
  const {data:pub}=await db.from("blog_publications").select("id").eq("draft_id",d.id).limit(1);
  if(!pub||pub.length) return "Publication history or access unavailable";
  const tasks=[d.source_task_id,d.request_task_id].filter((x):x is string=>!!x);
  if(tasks.length){
    const {data:owned}=await db.from("tasks").select("id,claimed_by").in("id",tasks);
    if(!owned||owned.length!==new Set(tasks).size||owned.some(t=>/tyson/i.test(t.claimed_by??"")))return "Task conflict";
  }
  if(d.plan_item_id){
    const {data:plan}=await db.from("content_plan_items").select("hold,retired_at,not_delivered_at,content_post_id,output_url").eq("id",d.plan_item_id).single();
    if(!plan||Object.values(plan).some(v=>v!=null))return "Plan conflict";
  }
  const {data:assets}=await db.from("brand_assets").select("id,content_hash,notes").eq("client_id",g.client).in("content_hash",[g.sha,g.origin]);
  const key="Draft "+g.draft+" / original "+g.origin;
  if(!assets||assets.some(a=>a.content_hash!==g.sha||!a.notes?.includes(key)))return "Existing asset requires review";
  const source=sourceAssetsCaller(db);
  const spec={sha256:g.sha,content_type:"image/webp"};
  const get=await source({mode:"upload_slot",client_id:g.client,files:[spec]});
  const slot=(get.body?.slots as {status:string;storage_path:string;token:string;sha256:string}[]|undefined)?.[0];
  if(!slot||slot.sha256!==g.sha||!slot.storage_path.startsWith(g.client+"/"))return "Upload slot unavailable";
  if(slot.status==="ready"){
    const {error}=await db.storage.from("brand-assets").uploadToSignedUrl(slot.storage_path,slot.token,file,{contentType:spec.content_type,upsert:false});
    if(error)return "Upload refused";
  }else if(slot.status!=="exists")return "Unexpected slot";
  const photo=g.media==="client_photo"||g.media==="client_video";
  let id:string;
  if(photo){
    // Keep the blog-only permission separate from general creative reuse.
    // Register the file through the ordinary uploader and verify its stored bytes.
    const {data:prior,error}=await db.from("brand_assets").select("id,notes,kind,content_hash,creative_use")
      .eq("client_id",g.client).eq("storage_path",slot.storage_path).maybeSingle();
    if(error) return "Cannot check stored image";
    if(prior){
      if(prior.kind!=="photo"||!prior.notes?.includes(key)||prior.creative_use!=="unreviewed"||
         (prior.content_hash&&prior.content_hash!==g.sha)) return "Photo requires review";
      id=prior.id;
      if(!prior.content_hash&&!(await recordAssetHashAction(g.client,id)).ok) return "Check stored photo";
    }else{
      const sourceName=g.media==="client_photo"?"Client photo":"Client video still";
      const saved=await registerAssetAction(g.client,{
        label:(g.ref+" | "+d.title).slice(0,200),kind:"photo",storage_path:slot.storage_path,
        file_name:g.ref+".webp",mime_type:"image/webp",size_bytes:file.length,
        notes:sourceName+" for one editorial header only. "+key
      });
      if(!saved.hash?.ok||saved.hash.content_hash!==g.sha) return "Stored photo mismatch";
      id=saved.asset_id;
    }
  }else{
    const reg=await source({mode:"register",client_id:g.client,files:[{...spec,file_name:g.ref+".webp",label:(g.ref+" | "+d.title).slice(0,200),kind:"social_post",
      provenance:{origin:"ai_generated",tool:"Compass AI campaign graphic",source_ref:key}}]});
    const a=(reg.body?.results as {asset_id:string;sha256:string;status:string;code?:string}[]|undefined)?.[0];
    if(!a||!["registered","unchanged","hashed"].includes(a.status)||a.sha256!==g.sha||!isUuid(a.asset_id))return "File check failed "+(a?.code??"");
    id=a.asset_id;
  }
  const {data:asset}=await db.from("brand_assets").select("id,notes,creative_use").eq("id",id).eq("client_id",g.client).eq("content_hash",g.sha).eq("kind",photo?"photo":"social_post").single();
  if(!asset?.notes?.includes(key)||asset.creative_use!=="unreviewed")return "Asset needs review";
  const {data:used}=await db.from("content_drafts").select("id").eq("hero_asset_id",asset.id).limit(1);
  if(!used||used.length)return "Already used or unavailable";
  const f=new FormData(); f.set("hero_asset_id",asset.id); f.set("hero_alt",g.alt);
  const result=await setDraftHeroAction(g.client,d.id,d.version,{},f);
  return result.ok?"Attached":result.error||"Refresh draft";
}
