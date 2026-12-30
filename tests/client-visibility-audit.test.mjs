import assert from "node:assert/strict";
import {test} from "node:test";
import {completeDeliveryWindow,recordedDelivery,comparableFinding} from "../src/lib/client-visibility-audit.ts";
const id="00000000-0000-4000-b000-00000000000a",other="00000000-0000-4000-b000-00000000000b";
const today="2026-12-30";
test("receipt counts use 28 complete Central days, exclude cross-client/unconfirmed posts, deduplicate, do not infer page counts",()=>{
 assert.deepEqual(completeDeliveryWindow(today),{start:"2026-12-02",end:"2026-12-29",queryStart:"2026-12-01T00:00:00Z",queryEnd:"2026-12-31T00:00:00Z"});
 const post={client_id:id,platform:"facebook",social_account_id:"fixture",publish_status:"published",published_at:"2026-12-02T06:00:00Z",external_post_id:"verified",published_url:"https://example.test/post"};
 const blog={client_id:id,status:"published",published_at:"2026-12-30T05:59:00Z",published_url:"https://example.test/blog"};
 const delivery=recordedDelivery(id,today,[post,post,{...post,external_post_id:null},{...post,external_post_id:"rejected",publish_status:"failed"},{...post,client_id:other,external_post_id:"foreign"},{...post,external_post_id:"today",published_at:"2026-12-30T06:00:00Z"},{...post,platform:"google_business",external_post_id:"gbp"},{...post,external_post_id:null,published_url:null}],[blog,blog,{...blog,client_id:other,published_url:"https://other.test/blog"}]);
 assert.equal(delivery.rows.social.count,1);assert.equal(delivery.rows.gbp.count,1);assert.equal(delivery.rows.blog.count,1);assert.equal(delivery.rows.pages.count,null);
 assert.equal(recordedDelivery(id,today,null,null).rows.social.count,null);
 assert.equal(recordedDelivery(id,today,[],[]).rows.social.count,0);
});
test("only comparable rank observations produce arithmetic",()=>{
 const a={observed_on:"2026-12-01",scope:"same sample",visibility:{kind:"ranked",query:"q",market:"Wichita",environment:"desktop",rank:7}};
 const b={...a,observed_on:today,visibility:{...a.visibility,rank:3}};
 assert.equal(comparableFinding(a,b),4);
 assert.equal(comparableFinding(a,{...b,scope:"other"}),null);
 assert.equal(comparableFinding(a,{...b,visibility:{...b.visibility,kind:"listing_verified",rank:undefined}}),null);
 assert.equal(comparableFinding(a,{...b,visibility:{...b.visibility,environment:"mobile"}}),null);
});
