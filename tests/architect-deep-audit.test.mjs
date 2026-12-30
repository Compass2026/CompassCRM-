import assert from "node:assert/strict";
import {test} from "node:test";
import {auditChecks,auditGroups,readFinding,normalizedEvidence,auditCoverage,validateFinding,visibilityPlatforms,allowedVisibilityKinds} from "../src/lib/architect-deep-audit.ts";
const today="2026-12-30";
const finding={status:"mixed",observed_on:today,source:"https://example.test/robots.txt",observation:"Synthetic observed robots file.",scope:"Synthetic file only, indexing unknown.",corrective_action:"Verify index directives separately."};
test("fixed rubric of 58 unique areas covers technical, local, offpage, search, lead and paid",()=>{
 assert.equal(auditGroups.length,10);assert.equal(auditChecks.length,58);assert.equal(new Set(auditChecks.map(c=>c.id)).size,58);
 for(const id of ["robots","schema","titles","citations","backlinks","chatgpt","ga4","gsc","chatgpt_business_profile","crm_visibility","google_ads"])assert.ok(auditChecks.some(c=>c.id===id));
 assert.deepEqual(auditCoverage({}),{counts:{strong:0,gap:0,mixed:0,unavailable:0,not_applicable:0,not_checked:58},total:58,recorded:0,assessed:0});
 assert.deepEqual(auditCoverage({robots:finding,sitemap:{...finding,status:"unavailable"},schema:{...finding,status:"not_applicable"}}),{counts:{strong:0,gap:0,mixed:1,unavailable:1,not_applicable:1,not_checked:55},total:58,recorded:3,assessed:1});
});
test("dates, evidence scope, exact fields, public source and observed status are mandatory",()=>{
 assert.ok(validateFinding(finding,today));
 for(const bad of [{...finding,observed_on:"2027-01-01"},{...finding,observed_on:"2026-02-30"},{...finding,scope:" "},{...finding,observation:""},{...finding,status:"not_checked"},{...finding,status:"verified"}, {...finding,source:"ftp://example.test/x"},{...finding,source:"https://user@example.test/"},{...finding,source:"https://example.test:1234/"},{...finding,source:"https://127.0.0.1/"},{...finding,source:"https://private.internal/"},{...finding,score:100}])assert.equal(validateFinding(bad,today),false,JSON.stringify(bad));
 assert.deepEqual(normalizedEvidence({robots:finding,unknown:finding,backlinks:{...finding,source:"file:///secret"}},today),{robots:finding});
 assert.equal(visibilityPlatforms.length,8);
 const form=new FormData();for(const [key,value] of Object.entries({...finding,check_id:"robots",change_note:"Reviewed one synthetic file"}))form.set(key,value);
 assert.deepEqual(readFinding(form,today),{id:"robots",finding,note:"Reviewed one synthetic file"});
 form.set("check_id","unknown");assert.ok("error" in readFinding(form,today));
});

test("actual visibility results require platform-specific evidence, cannot conflate ranks/listings/AI",()=>{
 const base={kind:"ranked",query:"synthetic roofer",market:"Wichita",environment:"desktop",rank:3};
 assert.ok(validateFinding({...finding,visibility:base},today,"google_organic"));
 assert.equal(validateFinding({...finding,visibility:{...base,rank:0}},today,"google_organic"),false);
 assert.equal(validateFinding({...finding,visibility:{...base,kind:"listing_verified"}},today,"local_pack"),false);
 const listing={kind:"listing_verified",query:"Example business",market:"Wichita",environment:"Maps mobile"};
 assert.ok(validateFinding({...finding,visibility:listing},today,"apple_maps"));
 assert.equal(validateFinding({...finding,visibility:listing},today,"google_organic"),false);
 const ai={kind:"mentioned",query:"synthetic prompt",market:"Wichita",environment:"model and mode",citation_url:"https://example.test/source"};
 assert.ok(validateFinding({...finding,visibility:ai},today,"chatgpt"));
 assert.equal(validateFinding({...finding,visibility:{...ai,rank:3}},today,"chatgpt"),false);
 assert.equal(validateFinding({...finding,visibility:{...ai,kind:"not_mentioned_in_sample"}},today,"grok"),false);
 assert.equal(validateFinding({...finding,visibility:base},today,"grok"),false);
 assert.equal(validateFinding({...finding,visibility:{...base,query:""}},today,"bing_organic"),false);
 assert.equal(validateFinding({...finding,visibility:{kind:"unavailable",query:"prompt",market:"market",environment:"model"}},today,"claude"),false);
 assert.ok(validateFinding({...finding,status:"unavailable",visibility:{kind:"unavailable",query:"prompt",market:"market",environment:"model"}},today,"claude"));
 assert.deepEqual(allowedVisibilityKinds("robots"),[]);
});

test("authorized same-client CRM evidence never leaks to prospect or other client",()=>{
 const a="00000000-0000-4000-b000-00000000000a",b="00000000-0000-4000-b000-00000000000b";
 const internal={...finding,source_kind:"client_record",source:"/clients/"+a+"/growth"};
 assert.ok(validateFinding(internal,today,"gsc",a));assert.equal(validateFinding(internal,today,"gsc",b),false);assert.equal(validateFinding(internal,today,"gsc"),false);
 for(const source of ["/clients/"+a+"/growth?secret=1","/clients/"+a+"/../"+b+"/growth","https://example.test/private"])assert.equal(validateFinding({...internal,source},today,"gsc",a),false);
});
