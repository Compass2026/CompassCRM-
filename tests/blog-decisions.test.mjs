import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import crypto from "node:crypto";
import ts from "typescript";

const src=readFileSync("src/app/(app)/review/blog-intake/decisions/action.ts","utf8");
const compiled=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const bytes=Buffer.from("header");
const hash=crypto.createHash("sha256").update(bytes).digest("hex");
const site="https://test.example";
const row={ref:"B001",client:crypto.randomUUID(),id:crypto.randomUUID(),version:2,title:"Test",
  hash:"sha256:"+hash,at:"2099-01-01T15:00:00Z",url:site+"/blog/test",note:"Fixture only"};
async function run(cfg={}){
 const writes=[];
 let d={...row,slug:"test",status:"draft",deliverable:"blog",service_id:"svc",hero_asset_id:"asset",hero_alt:"Test",brief:{gate:{usable_claims:2}},...cfg.d};
 const db={
  from(table){
   return {select(){return this},eq(){return this},neq(){return this},or(){return this},limit(){return {data:cfg.publications||[]}},
    in(){return {data:[{claimed_by:"Tyson"}]}},single(){return {data:table==="content_drafts"?{...d}:{content_hash:cfg.badFile?"bad":hash,storage_path:"file"}}},
    then(f){return f({data:[{claim_id:"claim"}]})}};
  },
  rpc(n,{d:seen}){return {data:seen?(cfg.stale||seen.version!==row.version?"changed":row.hash):
    {controlled_by_compass:true,url:site,content_adapter:"json_blog",repo_url:site,branch:"main",site_id:"s",content_paths:{blog_route:"/blog/{slug}"}}}},
  storage:{from:()=>({download:()=>({data:{arrayBuffer:()=>bytes}})})},
  functions:{invoke:async(n,{body})=>{
    if(body.mode==="submit"){writes.push("refresh");d={...d,version:3,status:"in_review",brief:{gate:{usable_claims:2}}};return {data:d};}
    return {data:{ok:!cfg.lint,eligible:true,brief_hash:"a",brief:{gate:{usable_claims:2}}}};
  }}
 };
 const stub={createClient:()=>db,getCurrentTeamRole:()=>({role:cfg.member?"member":"admin"}),isUuid:Boolean,
   submitDraftAction:()=>{writes.push("submit");d.status="in_review";return {ok:true}},
   approveDraftAction:()=>{writes.push("approve");d.status="approved";d.approved_version=d.version;return {ok:true}},
   queueBlogAction:(p,f)=>{assert.equal(f.get("scheduled_at"),row.at);writes.push("queue");return{ok:true}}};
 const mod={};new Function("require","exports",compiled)(m=>m==="node:crypto"?crypto:stub,mod);
 const answer=await mod.decide({...row,...cfg.x},cfg.mode??"schedule");return {writes,answer};
}
test("a release requires the reviewed version, file, timing, ownership, checks and site",async()=>{
 for(const x of [{member:true},{stale:true},{d:{source_task_id:"t"}},{badFile:true},{d:{version:3}},
  {d:{superseded_by:"other"}},{lint:true},{d:{status:"approved"}},{publications:[{}]},{x:{url:site}},
  {x:{at:null}},{x:{at:"2020-01-01T12:00:00Z"}},{d:{brief:{brand:"different"}}},{mode:"check"}])
   assert.deepEqual((await run(x)).writes,[],JSON.stringify(x));
});
test("editorial approval never queues, releases keep their exact future time",async()=>{
 assert.deepEqual((await run({mode:"approve",x:{at:null,url:site}})).writes,["submit","approve"]);
 assert.deepEqual((await run()).writes,["submit","approve","queue"]);
 assert.deepEqual((await run({d:{brief:{gate:{usable_claims:1}}}})).writes,["refresh","approve","queue"]);
});

test("corrections stage only and a separate reviewed manifest binds the new version",async()=>{
 const patch={slug:"test",claim_ids:["test"],body_markdown:"new"};
 const stage={mode:"stage",x:{patch}};
 assert.deepEqual((await run(stage)).writes,["refresh"]);
 for(const cfg of [{...stage,stale:true},{...stage,lint:true},{...stage,publications:[{}]},
   {...stage,x:{patch:{...patch,hero_asset_id:"new"}}},{...stage,x:{patch:{...patch,slug:"new"}}},
   {x:{patch}},{mode:"release",x:{reviewed:true}},{mode:"release",x:{reviewed:true},d:{status:"in_review"}}])
   assert.deepEqual((await run(cfg)).writes,[]);
 const ready={mode:"release",x:{reviewed:true},d:{status:"in_review",lint:{ok:true},brief_hash:"a"}};
 assert.deepEqual((await run(ready)).writes,["approve","queue"]);
 assert.deepEqual((await run({...ready,stale:true})).writes,[]);
});
