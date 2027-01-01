import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scopes, keysFor, prepareReview, displayState} from '../src/lib/true-north-readiness.ts';
const a='a', b='b';
const site={kind:'site',id:'s',label:'Site',group:'web'};
const form={status:'verified',identity_note:'GA4 site property 123, read-only',evidence_note:'Native read and matching import',data_through:'2026-12-31',baseline_on:'2026-12-01',next_action:''};
test('brand mapped site does not double count; other client scope excluded',()=>{
 const got=scopes(a,[{id:'s',client_id:a,url:'https://a.test'},{id:'s2',client_id:b,url:'https://b.test'}],[{id:'brand',client_id:a,name:'A',website_url:'https://a.test',blog_site_id:'s',status:'approved'}],[{id:'l',client_id:a,label:'A location',status:'active'}]);
 assert.deepEqual(got.map(x=>[x.kind,x.id]),[['brand','brand'],['location','l'],['client','a']]);
 assert(!keysFor(got[1]).includes('ga4'));
});
test('unknown scope yields distinct explicit gaps and does not verify',()=>{
 const got=scopes(a,[],[],[]);
 assert.equal(got.length,3);
 assert.equal(got[0].unresolved,true);
 assert.throws(()=>prepareReview(form,a,got[0],'ga4',1,'2027-01-01'),/Confirm exact scope/);
});
test('valid evidence is scoped to exact revision; unknown remains unknown',()=>{
 const r=prepareReview(form,a,site,'ga4',1,'2027-01-01');
 assert.equal(r.scope_id,'s');assert.equal(r.revision,1);
 assert.equal(displayState(undefined,'ga4','2027-01-01'),'unreviewed');
 assert.equal(displayState({...r,recorded_at:'2027-01-01T00:00:00Z',recorded_by:'user'},'ga4','2027-01-01'),'verified');
});
test('refuses impossible dates, invalid source, stale revision and no proof',()=>{
 for(const x of [{data_through:'2027-01-02'},{data_through:'2026-02-31'},{identity_note:''},{data_through:''},{evidence_note:'token:secret'},{baseline_on:'2027-01-01'}])assert.throws(()=>prepareReview({...form,...x},a,site,'ga4',1,'2027-01-01'));
 assert.throws(()=>prepareReview(form,a,site,'paid',1,'2027-01-01'));
 assert.throws(()=>prepareReview(form,a,site,'ga4',0,'2027-01-01'));
});
test('missing requires next action and N/A needs a reason',()=>{
 assert.throws(()=>prepareReview({...form,status:'missing',next_action:''},a,site,'ga4',1,'2027-01-01'));
 assert.throws(()=>prepareReview({...form,status:'not_applicable',evidence_note:''},a,site,'ga4',1,'2027-01-01'));
});
test('freshness degrades verified evidence without rewriting signoff',()=>{
 const r={...prepareReview(form,a,site,'ga4',1,'2027-01-01'),recorded_at:'2027-01-01T00:00:00Z',recorded_by:'user'};
 assert.equal(displayState(r,'ga4','2027-01-10'),'stale');
 assert.equal(r.status,'verified');
 assert.equal(displayState(r,'ga4','2027-01-01',true),'partial');
});
test('confirmed baseline requires actual evidenced date',()=>{
 const shared={kind:'client',id:a,label:'Shared',group:'client'};
 assert.throws(()=>prepareReview({...form,baseline_on:''},a,shared,'baseline',1,'2027-01-01'),/baseline date/);
});
