import test from "node:test";
import assert from "node:assert/strict";
import {normalize,pageReport} from "../supabase/functions/post-publisher/connect-activity.ts";

const target={page_id:"123456",account_id:"a".repeat(24)};
const dest={platform:"facebook",accountId:target.account_id,status:"published",
  platformPostId:"123456_123",platformPostUrl:"https://www.facebook.com/123456_123",publishedAt:"2026-12-01T10:00:00Z"};
const now=Date.parse("2026-12-28T12:00:00Z");
test("Page ownership, publication evidence, deduplication and no private text",()=>{
  const post={platforms:[dest],content:"Published content"};
  const future={_id:"later",platforms:[{...dest,status:"pending",platformSpecificData:{contentType:"reel"}}],
    content:"draft",scheduledFor:"2027-01-01T16:00:00Z",status:"scheduled"};
  const list=[post,future,{...future,status:"draft"},...[{accountId:"other"},{status:"failed"},
    {platformPostId:"123_123"},{platformPostUrl:"https://untrusted.test"}].map(x=>({platforms:[{...dest,...x}]}))];
  const result=normalize([...list,...list],target,now);
  assert.equal(result.length,2);
  assert.equal(result[1].format,"Reel");
  assert.doesNotMatch(JSON.stringify(result),/draft|untrusted|other/);
});
test("Keep previous snapshot if a Page was switched or a list is incomplete",async()=>{
  let count=0;
  const get=async path=>path.startsWith("accounts")?{selectedPageId:++count===1?target.page_id:"different"}:
    {posts:[],pagination:{page:1,pages:1,total:0}};
  await assert.rejects(pageReport(target,get,now),/Page changed/);
  await assert.rejects(pageReport(target,async path=>path.startsWith("accounts")?{selectedPageId:target.page_id}:{posts:[]},now),/Incomplete/);
});
