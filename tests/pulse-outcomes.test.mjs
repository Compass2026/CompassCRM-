import { test } from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "../supabase/functions/pulse-outcomes/handler.ts";
import { PULSE_SCOPE as scope, mapSnapshot, verifiedNative } from "../supabase/functions/pulse-outcomes/plan.ts";
const b = { id:"binding", client_id:scope.clientId, platform:"facebook", external_account_id:scope.pageId,
  publish_provider:"zernio", publish_account_id:scope.accountId, publish_page_id:scope.pageId };
const pub = "2026-12-28T12:00:00Z", snap = "2026-12-28T13:00:00Z";
const p = { id:"post", client_id:scope.clientId, social_account_id:b.id, platform:"facebook",
  review_status:"approved", approved_hash:"approved", publish_status:"published", published_at:pub,
  external_post_id:scope.pageId+"_123", published_url:"https://www.facebook.com/"+scope.pageId+"/posts/123", post_type:"standard" };
const providerId = "123456789012345678901234";
const a = { id:scope.accountId, profileId:scope.profileId, platform:"facebook", platformUserId:"111:page:"+scope.pageId };
const pagination = { hasMore:false, nextCursor:null };
const destinations = { data:[{ kind:"page", id:scope.pageId, isDefault:true }], pagination };
const row = { postId:providerId, accountId:scope.accountId, profileId:scope.profileId, platform:"facebook",
  platformPostId:p.external_post_id, platformPostUrl:p.published_url, publishedAt:pub, lastSyncedAt:snap,
  syncStatus:"synced", isOwner:true, isAd:false, metrics:{ reach:0, likes:2, clicks:null } };
function response(rows=[row], meta={}) { return { data:rows, pagination, meta:{entity:"posts",granularity:"total",stale:false,...meta} }; }
function setup(overrides={}, answers={}) {
  const calls = [];
  const store = { async isAdmin(jwt){ return jwt==="admin"; }, async binding(){return [b];},
    async posts(){return [p];}, async receipts(){return [{provider_post_id:providerId,target_account_id:scope.accountId,transport:"zernio",outcome:"published"}];},
    async readKey(){return "test-read-secret";}, ...overrides };
  const handler = createHandler(store, async (url, opts) => {
    calls.push({url,opts});
    assert.equal(opts.method,"GET"); assert.equal(opts.redirect,"error");
    const pathname = new URL(url).pathname;
    return Response.json(pathname.endsWith("/destinations") ? (answers.destinations ?? destinations) :
      pathname.endsWith(scope.accountId) ? (answers.account ?? a) : (answers.metrics ?? response()), {status:answers.status ?? 200});
  }, () => new Date("2026-12-28T14:00:00Z"));
  const run = async (input={mode:"plan",client_id:scope.clientId},jwt="admin") => {
    const r=await handler(new Request("https://internal.example/pulse",{method:"POST",headers:{Authorization:"Bearer "+jwt},body:JSON.stringify(input)}));
    return {status:r.status,body:await r.json()};
  };
  return {calls,run};
}
test("admin plan uses only exact scoped GETs and preserves zero/null, snapshot age", async()=>{
  const s=setup(); const r=await s.run();
  assert.equal(r.body.status,"plan_only"); assert.equal(r.body.dryRun,true); assert.equal(r.body.inspected,1);
  const c=r.body.candidates[0]; assert.equal(c.status,"candidate"); assert.equal(c.ageHours,1);
  assert.equal(c.metrics.reach,0); assert.equal(c.metrics.clicks,null); assert.equal(c.metrics.impressions,null);
  assert.equal(s.calls.length,3); assert.equal(new URL(s.calls[2].url).searchParams.get("postId"),providerId);
  assert.ok(s.calls.every(x=>new URL(x.url).origin==="https://api.zernio.com"));
  assert.ok(!JSON.stringify(r).includes("test-read-secret"));
});
test("outsider and non-approved client never use provider",async()=>{
  const s=setup({async readKey(){throw new Error("must not call");}});
  assert.equal((await s.run(undefined,"member")).status,403);
  assert.equal((await s.run({mode:"plan",client_id:"another"})).body.status,"read_scope_not_approved");
  assert.equal((await s.run({mode:"import",client_id:scope.clientId})).status,400);
  assert.equal(s.calls.length,0);
});
test("CRM binding drift, wrong stored default, wrong profile block before metric reads",async()=>{
  const s=setup({async binding(){return [{...b,external_account_id:"1610957634379098"}];}});
  assert.equal((await s.run()).body.status,"crm_binding_mismatch"); assert.equal(s.calls.length,0);
  for(const answers of [{destinations:{...destinations,data:[{kind:"page",id:"1610957634379098",isDefault:true}]}},
    {account:{...a,profileId:"another"}}, {destinations:{...destinations,pagination:{hasMore:true}}}]){
    const x=setup({},answers); assert.equal((await x.run()).body.status,"provider_account_or_page_mismatch"); assert.equal(x.calls.length,2);
  }
});
test("known different page in permalink cannot be masked by valid account id", ()=>{
  assert.equal(verifiedNative(p.external_post_id,"https://www.facebook.com/1610957634379098/posts/123"),false);
  assert.equal(verifiedNative(p.external_post_id,"https://www.facebook.com/"+scope.pageId+"/posts/456"),false);
  assert.equal(verifiedNative("123","https://www.facebook.com/reel/123"),false);
  assert.equal(verifiedNative(p.external_post_id,"https://www.facebook.com/"+p.external_post_id),true);
  assert.equal(verifiedNative(p.external_post_id,"https://www.facebook.com/1610957634379098_123"),false);
  assert.equal(verifiedNative(p.external_post_id,"https://www.facebook.com/"+scope.pageId+"_456"),false);
  assert.equal(mapSnapshot(p,providerId,response([{...row,platformPostUrl:"https://www.facebook.com/1610957634379098/posts/123"}]),new Date(snap)).status,"native_identity_mismatch");
});
test("only exact non-ad owned fresh target; never aggregate other destinations", ()=>{
  const now=new Date(snap);
  for(const bad of [{isAd:true},{isAd:null},{isOwner:null}])
    assert.equal(mapSnapshot(p,providerId,response([{...row,...bad}]),now).status,"ownership_or_ad_unproven");
  assert.equal(mapSnapshot(p,providerId,response([{...row,accountId:"other"}]),now).status,"missing_or_ambiguous_target");
  assert.equal(mapSnapshot(p,providerId,response([row,row]),now).status,"missing_or_ambiguous_target");
  assert.equal(mapSnapshot(p,providerId,response([row],{stale:true}),now).status,"unusable_provider_response");
  assert.equal(mapSnapshot(p,providerId,response([{...row,lastSyncedAt:"2026-12-28T11:00:00Z"}]),now).status,"invalid_snapshot_time");
  assert.equal(mapSnapshot(p,providerId,response([{...row,metrics:{}}]),now).status,"no_metrics_reported");
});
test("no receipt, publication mismatch or scope failure returns no candidate",async()=>{
  const s=setup({async receipts(){return [];}});
  assert.equal((await s.run()).body.candidates[0].status,"missing_or_ambiguous_publication_receipt"); assert.equal(s.calls.length,2);
  const x=setup({}, {status:402}); assert.equal((await x.run()).body.status,"analytics_entitlement_unavailable"); assert.equal(x.calls.length,1);
});
