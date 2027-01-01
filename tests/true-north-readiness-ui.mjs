/* Local-only authenticated browser test, synthetic REST gateway. Separate PGlite
   suite checks actual database grants, history and scope. No provider calls. */
import assert from 'node:assert/strict';
import http from 'node:http';
import {createHmac} from 'node:crypto';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright-core';
const port=Number(process.env.TN_UI_PORT||3472),gatewayPort=54321;
const A="00000000-0000-4000-8000-000000000001",S="00000000-0000-4000-8000-000000000002",U="00000000-0000-4000-8000-000000000003";
const user={id:U,email:"synthetic@example.test",aud:"authenticated",role:"authenticated",app_metadata:{},user_metadata:{},created_at:"2026-12-01T00:00:00Z"};
const b64=(v)=>Buffer.from(JSON.stringify(v)).toString("base64url");
const exp=Math.floor(Date.now()/1000)+3600;
const sign=(claims)=>{const s=b64({alg:"HS256",typ:"JWT"})+"."+b64(claims);return s+"."+createHmac("sha256","fixture-only").update(s).digest("base64url")};
const jwt=sign({sub:U,role:"authenticated",aud:"authenticated",exp,email:user.email});
const records={
 team_members:[{id:U,auth_user_id:U,role:"admin",name:"Synthetic admin",email:user.email}],
 clients:[{id:A,name:"Synthetic Client",status:"active",service_scope:"full",website_url:"https://synthetic.example.test"}],
 sites:[{id:S,client_id:A,url:"https://synthetic.example.test"}],
 client_brand_workspaces:[],citation_locations:[],true_north_readiness_latest:[],
 report_measurements:[{id:"r1",client_id:A,source:"Google Analytics 4",status:"measured",scope:"site",window_end:"2026-12-28"}],
 inquiry_sources:[{id:"i1",client_id:A,enabled:true}],client_onboarding_overview:[{id:"o1",client_id:A,item_key:"ga4_reporting",site_id:S,location_id:null,status:"connected",title:"GA4 data proven",last_verified_at:null}]
};
let writes=0;
const gateway=http.createServer(async(req,res)=>{
 const url=new URL(req.url,"http://127.0.0.1");
 if(url.pathname==="/auth/v1/user"){
  const allowed=req.headers.authorization==="Bearer "+jwt;
  res.writeHead(allowed?200:401,{"Content-Type":"application/json"});return res.end(JSON.stringify(allowed?user:{message:"Unauthorized"}));
 }
 if(!url.pathname.startsWith("/rest/v1/")||req.headers.authorization!=="Bearer "+jwt){res.writeHead(401);return res.end("{}");}
 const table=url.pathname.slice(9);
 if(table==="true_north_readiness_reviews"&&req.method==="POST"){
  let body="";for await(const c of req)body+=c;
  const rec=JSON.parse(body);
  assert.equal(rec.client_id,A);assert.equal(rec.scope_id,S);assert.equal(rec.source_key,"ga4");assert.equal(rec.status,"partial");
  records.true_north_readiness_latest=[{...rec,recorded_at:"2027-01-01T20:00:00Z",recorded_by:U}];writes++;
  res.writeHead(201,{"Content-Type":"application/json"});return res.end("");
 }
 if(!Object.hasOwn(records,table)){res.writeHead(404,{"Content-Type":"application/json"});return res.end(JSON.stringify({code:"42P01",message:"unknown fixture table",details:null,hint:null}));}
 let rows=records[table];
 for(const [k,v] of url.searchParams){if(v.startsWith("eq."))rows=rows.filter(r=>String(r[k])===v.slice(3));else if(v.startsWith("in.(")){const values=v.slice(4,-1).split(",");rows=rows.filter(r=>values.includes(String(r[k])));}}
 res.writeHead(200,{"Content-Type":"application/json","Content-Range":rows.length?"0-"+(rows.length-1)+"/"+rows.length:"*/0"});res.end(JSON.stringify(rows));
});
await new Promise(r=>gateway.listen(gatewayPort,"127.0.0.1",r));
const app=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",String(port)],{env:{...process.env,NEXT_PUBLIC_SUPABASE_URL:"http://127.0.0.1:"+gatewayPort,NEXT_PUBLIC_SUPABASE_ANON_KEY:"local-only",NEXT_TELEMETRY_DISABLED:"1"},stdio:["ignore","pipe","pipe"]});
let logs="";app.stdout.on("data",c=>logs+=c);app.stderr.on("data",c=>logs+=c);
let browser;
try{
 for(let i=0;i<90;i++){try{await fetch("http://127.0.0.1:"+port+"/login");break}catch{await new Promise(r=>setTimeout(r,500));}}
 browser=await chromium.launch({executablePath:process.env.TN_CHROME??"/usr/bin/chromium",headless:true,args:["--no-sandbox"]});
 const ctx=await browser.newContext({viewport:{width:1280,height:900}});
 const session={access_token:jwt,refresh_token:"fixture",expires_at:exp,expires_in:3600,token_type:"bearer",user};
 await ctx.addCookies([{name:"sb-127-auth-token",value:"base64-"+b64(session),domain:"127.0.0.1",path:"/"}]);
 const page=await ctx.newPage(); const base="http://127.0.0.1:"+port;
 await page.goto(base+"/true-north");
 await page.getByText("Synthetic Client",{exact:true}).waitFor({timeout:20000});
 assert(await page.getByRole("heading",{name:"Are we ready to measure growth?"}).isVisible());
 assert(await page.getByText("0/17 current verified",{exact:true}).isVisible());
 await page.getByText("Synthetic Client",{exact:true}).click();
 await page.getByText("Google Analytics 4",{exact:true}).last().click();
 const form=page.locator("form").filter({has:page.getByRole("button",{name:"Save review"})}).first();
 await form.locator("[name=status]").selectOption("partial");
 await form.locator("[name=identity_note]").fill("Synthetic GA4 property");
 await form.locator("[name=data_through]").fill("2026-12-28");
 await form.locator("[name=evidence_note]").fill("Stored receipt only");
 await form.locator("[name=next_action]").fill("Verify native access");
 await form.getByRole("button",{name:"Save review"}).click();
 await page.waitForFunction(()=>document.body.textContent.includes("Verify native access"),{timeout:15000});
 assert.equal(writes,1);
 await page.reload(); await page.getByText("Synthetic Client",{exact:true}).click();
 assert(await page.locator("span").filter({hasText:/^Partial \/ connected$/}).isVisible());
 await page.screenshot({path:"/tmp/tn-desktop.png",fullPage:true});
 await page.setViewportSize({width:390,height:844});
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await page.screenshot({path:"/tmp/tn-mobile.png",fullPage:true});
 records.team_members[0].role="member";
 const member=await ctx.newPage();await member.goto(base+"/true-north");assert(!member.url().endsWith("/true-north"));
 records.team_members[0].role="admin";
 const anon=await browser.newPage();await anon.goto(base+"/true-north");assert(anon.url().includes("/login"));
 console.log("Browser: authenticated roster, parent signal not auto-verified, actual form POST and reload, mobile no overflow, non-admin denial, anonymous redirect.");
}catch(e){console.error(logs.slice(-6000));throw e}finally{await browser?.close();app.kill();gateway.close();}
