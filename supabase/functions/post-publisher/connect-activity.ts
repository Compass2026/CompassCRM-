// Separate read-only reporting path. No access to publish, approve or reschedule.
type Dict = Record<string, unknown>;
function object(x:unknown):Dict {
  return x && typeof x==="object" && !Array.isArray(x) ? x as Dict : {};
}
type Target = {account_id:string;page_id:string};
type Receipt = {state:"published"|"scheduled";at:string;format:string;url?:string;excerpt?:string};

export function normalize(items:unknown[],target:Target,now:number) {
  const receipts:Receipt[]=[];
  const seen=new Set<string>();
  for(const raw of items) {
    const post=object(raw);
    if(!Array.isArray(post.platforms))throw Error("Missing targets");
    for(const targetRaw of post.platforms) {
      const dest=object(targetRaw);
      if(dest.platform!=="facebook" || (object(dest.accountId)._id??dest.accountId)!==target.account_id)continue;
      const media=object(Array.isArray(post.mediaItems)?post.mediaItems[0]:null);
      const format=object(dest.platformSpecificData).contentType==="reel"?"Reel":
        media.type==="video"?"Video":media.type==="image"?"Photo":"Post";
      if(dest.status==="published") {
        const at=dest.publishedAt, id=dest.platformPostId;
        if(typeof at!=="string"||!(Date.parse(at)<=now)||typeof id!=="string")continue;
        const url="https://www.facebook.com/"+id;
        if(!/^\d+_\d+$/.test(id)||id.split("_")[0]!==target.page_id||
          dest.platformPostUrl!==url||seen.has(url))continue;
        const copy=dest.customContent??post.content;
        seen.add(url);
        receipts.push({state:"published",at,url,format,
          excerpt:typeof copy==="string"?copy.replace(/https?:\/\/\S+/g,"").trim().slice(0,180):undefined});
      } else if(post.status==="scheduled" && ["pending","scheduled"].includes(String(dest.status))) {
        const at=dest.scheduledFor??post.scheduledFor;
        if(typeof at!=="string"||!(Date.parse(at)>now)||typeof post._id!=="string"||seen.has(post._id))continue;
        seen.add(post._id);
        receipts.push({state:"scheduled",at,format});
      }
    }
  }
  return receipts;
}

export async function pageReport(target:Target,get:(path:string)=>Promise<Dict>,now:number) {
  if(!/^[0-9a-f]{24}$/.test(target.account_id)||!/^\d+$/.test(target.page_id))throw Error("Invalid target");
  const verify=async()=>{
    const page=await get("accounts/"+target.account_id+"/facebook-page");
    if(page.selectedPageId!==target.page_id)throw Error("Page changed");
  };
  await verify();
  const posts:unknown[]=[];
  for(let page=1;page<=20;page++) {
    const data=await get("posts?platform=facebook&accountId="+target.account_id+"&limit=100&page="+page);
    const meta=object(data.pagination);
    if(!Array.isArray(data.posts)||meta.page!==page||typeof meta.pages!=="number"||
       typeof meta.total!=="number"||meta.pages>20)throw Error("Incomplete list");
    posts.push(...data.posts);
    if(page>=meta.pages) {
      if(posts.length!==meta.total||new Set(posts.map(p=>object(p)._id)).size!==posts.length)
        throw Error("List changed");
      await verify();
      return normalize(posts,target,now);
    }
  }
  throw Error("Incomplete list");
}

type Rpc=(name:string,args?:Record<string,unknown>)=>PromiseLike<{data:unknown;error:unknown}>;
export async function syncPages(key:string,rpc:Rpc) {
  const get=async(path:string)=>{
    const r=await fetch("https://zernio.com/api/v1/"+path,{redirect:"error",
      headers:{authorization:"Bearer "+key},signal:AbortSignal.timeout(15000)});
    if(!r.ok)throw Error("Provider unavailable");
    return object(await r.json());
  };
  const targets=await rpc("connect_fb_targets");
  if(targets.error||!Array.isArray(targets.data))return Response.json({error:"targets"},{status:503});
  const results=await Promise.all((targets.data as Target[]).map(async target=>{
    try{
      const now=Date.now();
      const rows=await pageReport(target,get,now);
      const saved=await rpc("connect_fb_commit",{p_page:target.page_id,p_account:target.account_id,
        p_start:new Date(now).toISOString(),p_rows:rows});
      if(saved.error||saved.data!==true)throw Error("Not saved");
      return {page:target.page_id,ok:true,count:rows.length};
    }catch{return {page:target.page_id,ok:false}}
  }));
  return Response.json({results},{status:results.every(r=>r.ok)?200:502});
}
