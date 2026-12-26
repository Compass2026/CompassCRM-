import assert from "node:assert/strict";
import test from "node:test";
import { pilotConflict, providerConflict } from "../supabase/functions/post-publisher/authority-queue.ts";
const b = {platform:"google_business",publish_page_id:"locations/381",publish_account_id:"fixture"};
const win = {account:"fixture",location:"locations/381",due:"2027-01-04T18:00:00Z",day:"2027-01-04",receipts:["morning"]};
const noon = Date.parse(win.due);
const make = (id="morning", at=noon-14400000, status="published") => ({
  _id:id,platforms:[{platform:"googlebusiness",accountId:"fixture",status,
    publishedAt:new Date(at).toISOString(),platformSpecificData:{locationId:"381"}}],
});
const api = (...posts) => ({calendar: async () => ({ok:true,json:{posts,pagination:{pages:1,page:1,total:posts.length}}})});
test("only a confirmed sibling on this listing clears the date guard",async()=>{
  assert.equal(await pilotConflict(api(make()),b,win,noon),null);
  assert.ok(await providerConflict(api(make()),b,win.day));
  assert.ok(await pilotConflict(api(make("external")),b,win,noon));
  assert.ok(await pilotConflict(api(make(),make("other",noon+14400000,"scheduled")),b,win,noon));
  assert.ok(await pilotConflict(api(make("morning",noon-14400000,"pending")),b,win,noon));
  assert.ok(await pilotConflict(api(make()),b,{...win,location:"locations/4"},noon));
});
test("four full hours, a bounded retry window and no catch-up burst",async()=>{
  const late=make("morning",noon-14400000+60000);
  assert.ok(await pilotConflict(api(late),b,win,noon));
  assert.equal(await pilotConflict(api(late),b,win,noon+60000),null);
  assert.ok(await pilotConflict(api(),b,win,noon-1));
  assert.ok(await pilotConflict(api(),b,win,noon+1800000));
  assert.ok(await pilotConflict(api(),b,null,noon));
  assert.ok(await pilotConflict(api(),b,{...win,day:"2027-01-05"},noon));
});
test("unreadable calendars and uncertain target block pilot",async()=>{
  const x=make();delete x.platforms[0].platformSpecificData;
  assert.ok(await pilotConflict(api(x),b,win,noon));
  assert.ok(await pilotConflict({calendar:async()=>({ok:false})},b,win,noon));
});
