import test from "node:test";
import assert from "node:assert/strict";
import {buildBlogBrief} from "../supabase/functions/content-drafter/brief.ts";
import {lucas,OC} from "./fixtures/drafter-lucas.mjs";
import {draftRow} from "./fixtures/blog-lucas.mjs";
test("article references require matching draft, service, client and workspace version",()=>{
 const d=draftRow(), i=lucas(), c=i.claims.find(x=>x.id===OC);
 i.workspace={id:"abc",version:9};i.claims=i.claims.filter(x=>x.id!==OC);
 const ref={...c,source:"https://example.org/roofing",claim:"Inspect roofing materials before work begins.",status:"sourced",
  draft_id:d.id,client_id:d.client_id,service_id:d.service_id,workspace_id:"abc",workspace_version:9};
 const has=(r)=>buildBlogBrief({...i,blog_sources:[r]},d).brief?.allowed_facts.claims.some(x=>x.id===OC)??false;
 assert.ok(has(ref));
 for(const key of ["draft_id","service_id","client_id","workspace_id","workspace_version","source","status"])assert.equal(has({...ref,[key]:"other"}),false);
 assert.ok(!i.claims.some(x=>x.id===OC));
});
