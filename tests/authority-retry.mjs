// Run via scripts/test-authority-retry.sh. Exercise the real handler through
// PostgREST and PostgreSQL. Only storage, auth, Google and Zernio are simulated.
import assert from "node:assert/strict";
import http from "node:http";
import { createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { createPostPublisher } from "../supabase/functions/post-publisher/handler.ts";
import { createStore } from "../supabase/functions/post-publisher/store.ts";

const { PGRST_URL, JWT_SECRET, PSQL, PSQL_ADMIN } = process.env;
assert.ok(PGRST_URL && JWT_SECRET && PSQL && PSQL_ADMIN, "run through scripts/test-authority-retry.sh");

const TEAM = { id: "00000000-0000-4000-a000-000000000001", email: "sandbox-team@compassmarketing.ai" };
const CA = "00000000-0000-4000-b000-00000000000a";
const CB = "00000000-0000-4000-b000-00000000000b";
const LOC = "accounts/111/locations/222";

const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const sign = (claims) => { const h = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(claims)}`; return `${h}.${createHmac("sha256", JWT_SECRET).update(h).digest("base64url")}`; };
const exp = () => Math.floor(Date.now() / 1000) + 3600;
const serviceKey = sign({ role: "service_role", exp: exp() });
const anonKey = sign({ role: "anon", exp: exp() });
const teamToken = sign({ sub: TEAM.id, role: "authenticated", aud: "authenticated", email: TEAM.email, exp: exp() });

const sql = (q, psql = PSQL) => {
  try { return execFileSync("/bin/sh", ["-c", `${psql} -c "$Q"`], { env: { ...process.env, Q: q }, stdio: ["ignore", "pipe", "pipe"] }).toString().trim(); }
  catch (e) { const err = new Error(`${String(e.stderr ?? e.message).trim()}\n  in: ${q}`); err.stderr = e.stderr; throw err; }
};

// Supabase's gateway, reduced to /auth/v1/user and /rest/v1.
import { readFileSync } from 'node:fs';
const bytes=readFileSync(process.env.TEST_REEL);
let occupied=true, uploads=0;
const gateway = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const bearer = (req.headers.authorization ?? "").replace(/^Bearer /, "");
  if(url.pathname.includes("/authority-reels/") && req.method==="GET"){
    res.writeHead(200,{"content-type":"video/mp4"});return res.end(bytes);
  }
  if (url.pathname === "/auth/v1/user") {
    const ok = bearer === teamToken;
    res.writeHead(ok ? 200 : 401, { "content-type": "application/json" });
    return res.end(JSON.stringify(ok ? { id: TEAM.id, email: TEAM.email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-09-01T00:00:00Z" } : { message: "invalid JWT" }));
  }
  if (url.pathname.startsWith("/rest/v1/")) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const headers = {};
    for (const k of ["authorization", "content-type", "prefer", "accept", "range", "accept-profile", "content-profile"]) if (req.headers[k]) headers[k] = req.headers[k];
    const up = await fetch(`${PGRST_URL}${url.pathname.slice(8)}${url.search}`, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) });
    const out = Buffer.from(await up.arrayBuffer());
    const h = {};
    for (const k of ["content-type", "content-range", "preference-applied", "location"]) { const v = up.headers.get(k); if (v) h[k] = v; }
    res.writeHead(up.status, h);
    return res.end(out);
  }
  res.writeHead(404).end();
});
await new Promise((r) => gateway.listen(0, "127.0.0.1", r));
const gatewayUrl = `http://127.0.0.1:${gateway.address().port}`;

// A fake Google Business Profile API.
const google = { creates: [], responses: [], existing: [], tokenOk: true, access: true };
// A fake Zernio (Zernio Social Publisher v1): one Facebook account on Page
// 100001; creates honour the Idempotency-Key.
const ZACC = "aaaaaaaaaaaaaaaaaaaaaaaa";
const FB_PAGE = "100001";
// Business Profile through Zernio: one googlebusiness account managing
// location 5550001 (Client B) and another business's location.
const ZGBP = "bbbbbbbbbbbbbbbbbbbbbbb2";
const GBP_LOC = "locations/5550001";
const zernio = { creates: [], keys: new Map(), auth: new Set() };
const fakeZernio = async (u, init, json) => {
  const url = new URL(u);
  const path = url.pathname.replace(/^\/api/, "");
  const method = init.method ?? "GET";
  zernio.auth.add(init.headers?.Authorization);
  if (method === "GET" && path === "/v1/accounts" && url.searchParams.get("platform") === "googlebusiness") {
    return json(200, { accounts: [{ _id: ZGBP, platform: "googlebusiness", displayName: "Summit Electric", isActive: true }] });
  }
  if (method === "GET" && path.endsWith("/gmb-locations")) {
    return json(200, { locations: [{ id: "5550001", name: "Summit Electric", websiteUrl: "https://b.example.test" }, { id: "5550002", name: "Someone Else" }], selectedLocationId: "5550001", hasMore: false });
  }
  if (method === "GET" && path === "/v1/accounts") return json(200, { accounts: [{ _id: ZACC, platform: "facebook", displayName: "Sandbox Client A", isActive: true }] });
  if (method === "GET" && path.endsWith("/facebook-page")) return json(200, { pages: [{ id: FB_PAGE, name: "Sandbox Client A" }], selectedPageId: FB_PAGE });
  if (method === "GET" && path.endsWith("/health")) return json(200, { status: "healthy", tokenStatus: { valid: true }, permissions: { posting: [{ scope: "pages_manage_posts", granted: true, required: true }] } });
  if(method==="GET" && path==="/v1/posts"){
    const posts = [
      {platforms:[null, {accountId:"other-client", platform:"facebook", scheduledFor:"bad date"}]},
      {status:occupied ? "scheduled" : "failed", scheduledFor:"2027-03-02T16:00:00Z",
       platforms:[{platform:"facebook",accountId:{_id:ZACC}}]},
    ];
    return json(200,{posts,pagination:{page:1,total:posts.length,pages:1}});
  }
  if(method==="POST" && path==="/v1/media/presign")return json(200,{uploadUrl:"https://upload.example.test/video",publicUrl:"https://cdn.example.test/video.mp4"});
  if (method === "POST" && path === "/v1/posts") {
    const key = init.headers["Idempotency-Key"];
    const body = JSON.parse(init.body);
    zernio.creates.push({ key, body });
    if(zernio.creates.length===1)return json(503,{error:"temporary outage"});
    const n = zernio.keys.get(key) ?? zernio.creates.length;
    zernio.keys.set(key, n);
    const t = body.platforms[0];
    if (t.platform === "googlebusiness") {
      return json(201, { post: { _id: `zp${n}`, content: body.content, status: "published", platforms: [{ platform: "googlebusiness", accountId: { _id: t.accountId }, platformSpecificData: t.platformSpecificData,
        status: "published", platformPostId: `90000${n}`, platformPostUrl: `https://business.google.com/posts/${n}`, publishedAt: new Date().toISOString() }] } });
    }
    return json(201, { post: { _id: `zp${n}`, content: body.content, status: "published", platforms: [{ platform: "facebook", accountId: { _id: ZACC }, status: "published",
      platformPostId: `${FB_PAGE}_${n}`, platformPostUrl: `https://www.facebook.com/${FB_PAGE}/posts/${n}`, publishedAt: new Date().toISOString() }] } });
  }
  return json(404, { error: `unexpected ${method} ${path}` });
};

const fakeFetch = async (url, init = {}) => {
  const u = String(url);
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if(u==="https://upload.example.test/video" && init.method==="PUT"){
    assert.ok(Buffer.from(await init.body.arrayBuffer()).equals(bytes));uploads++;return json(200,{});
  }
  if (u.startsWith("https://zernio.com/api/")) return fakeZernio(u, init, json);
  if (u.startsWith("https://oauth2.googleapis.com/token")) return google.tokenOk ? json(200, { access_token: "at" }) : json(400, { error: "invalid_grant" });
  if (u.includes("mybusinessbusinessinformation") && u.includes("/v1/locations/")) {
    return google.access ? json(200, { name: "locations/222", metadata: { mapsUri: "https://maps.example/harbor" } }) : json(403, { error: { message: "The caller does not have permission" } });
  }
  if (u.includes("/localPosts") && (init.method ?? "GET") === "GET") return json(200, { localPosts: google.existing });
  if (u.includes("/localPosts") && init.method === "POST") {
    const body = JSON.parse(init.body);
    google.creates.push(body);
    const next = google.responses.shift() ?? { status: 200 };
    if (next.status !== 200) return json(next.status, { error: { message: next.message ?? "error" } });
    if (next.body) return json(200, next.body); // e.g. a 2xx that names no post
    const n = google.creates.length;
    return json(200, { name: `${LOC}/localPosts/${n}`, searchUrl: `https://g.example/${n}`, createTime: new Date().toISOString(), summary: body.summary });
  }
  return json(404, { error: { message: `unexpected ${u}` } });
};

const service = createClient(gatewayUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const asTeam = createClient(gatewayUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${teamToken}` } } });
let clock = new Date("2027-03-02T16:01:00Z");
const publisher = createPostPublisher({ store: createStore(service), fetch: fakeFetch, now: () => clock, googleTimeoutMs: 2000 });

const checks = [];
const ok = (name) => { checks.push(name); console.log(`  ✔ ${name}`); };

async function approvedPost(fields) {
  const cols = Object.keys(fields);
  const vals = Object.values(fields).map((v) => (v === null ? "null" : `'${String(v).replaceAll("'", "''")}'`));
  const id = sql(`insert into social_posts (${cols.join(",")}) values (${vals.join(",")}) returning id`, PSQL_ADMIN).split("\n")[0];
  if (fields.search_intent !== "navigational") sql(`insert into post_claims (post_id, claim_id) values ('${id}', '00000000-0000-4000-f000-00000000000a')`);
  sql(`update social_posts set review_status = 'in_review' where id = '${id}'`);
  const { error } = await asTeam.from("social_posts").update({ review_status: "approved" }).eq("id", id);
  assert.equal(error, null, error?.message);
  return id;
}
const schedule = async (id, at = new Date(Date.now() - 60_000).toISOString()) => {
  const { error } = await asTeam.from("social_posts").update({ scheduled_at: at, publish_status: "scheduled" }).eq("id", id);
  assert.equal(error, null, error?.message);
};
const row = (id, cols) => sql(`select ${cols} from social_posts where id = '${id}'`);
try{
  sql("select vault.create_secret('cron', 'SYNC_CRON_SECRET');select vault.create_secret('sk_publish_sandbox', 'ZERNIO_PUBLISH_API_KEY'); select vault.create_secret('sk_read_sandbox', 'ZERNIO_READ_API_KEY')");
  const post_id=sql("select id from social_posts where authority_reel_hash is not null");
  const cron = (body) => publisher.handle(new Request("http://x", { method: "POST", headers: { "x-cron-secret": "cron" }, body: JSON.stringify(body) }));
  const preflight=async()=>await (await cron({mode:"preflight",post_id})).json();
  const a=await preflight();console.log("occupied",a.blocking);
  assert.deepEqual(a.blocking,["Zernio day is clear"]);
  await publisher.tick({mode:"tick"});
  assert.equal(uploads,0);assert.equal(zernio.creates.length,0);
  occupied=false;
  // Emulate an operator rolling V3 back while a real slot is due.
  sql("update authority_rollout set enabled=false");
  await publisher.tick({mode:"tick"});
  assert.equal(row(post_id,"publish_status"),"scheduled");
  assert.equal(sql(`select count(*) from authority_publisher_due where id='${post_id}'`),"0");
  assert.equal(sql(`select count(*) from tasks where key='publisher_check_post' and notes like '%post_id=${post_id}%' and status<>'done'`),"1");
  await publisher.tick({mode:"tick"});
  assert.equal(zernio.creates.length,0);
  assert.equal(sql("select count(*) from publisher_runs where detail like 'Claim refused:%'"),"1");
  // Closing the task prematurely should create a fresh block on the next refusal.
  sql(`update tasks set status='done',completed_at=now() where key='publisher_check_post' and notes like '%post_id=${post_id}%'`,PSQL_ADMIN);
  await publisher.tick({mode:"tick"});
  assert.equal(sql(`select count(*) from authority_publisher_due where id='${post_id}'`),"0");
  assert.equal(sql("select count(*) from publisher_runs where detail like 'Claim refused:%'"),"2");
  sql(`update authority_rollout set enabled=true;
    update tasks set status='done',completed_at=now() where key='publisher_check_post' and notes like '%post_id=${post_id}%'`,PSQL_ADMIN);
  assert.equal(sql(`select count(*) from authority_publisher_due where id='${post_id}'`),"1");
  ok("Refusal is excluded until the operator resolves the single task");
  sql(`update client_authority_packages set paused_at=now(),stopped_at=now() where client_id='${CA}'`);
  await publisher.tick({mode:"tick"});
  assert.equal(zernio.creates.length,0);
  assert.equal(row(post_id,"publish_status"),"scheduled");
  assert.equal(sql(`select count(*) from authority_publisher_due where id='${post_id}'`),"0");
  sql(`update client_authority_packages set stopped_at=null where client_id='${CA}';
      update tasks set status='done',completed_at=now() where key='publisher_check_post' and notes like '%post_id=${post_id}%'`,PSQL_ADMIN);
  assert.equal(sql(`select authority_new_work('${CA}')`),"f");
  ok("Emergency stops the claim. Clearing it keeps new work paused.");
  const b=await preflight();
  console.log("available",b.blocking,b.media?.ok);
  assert.equal(b.would_publish,true);assert.equal(b.writes,false);
  assert.equal(b.request.body.platforms[0].platformSpecificData.contentType,"reel");
  await publisher.tick({mode:"tick"});
  assert.equal(sql("select publish_status from social_posts where authority_reel_hash is not null"), "failed");
  // A real second client is due in the same retry tick.
  sql(`select vault.create_secret('cid','GSC_CLIENT_ID');select vault.create_secret('csec','GSC_CLIENT_SECRET');
    select vault.create_secret('rt','GOOGLE_OPS_REFRESH_TOKEN');
    update clients set gbp_location='${LOC}' where id='${CB}';
    update app_settings set value=jsonb_build_object('enabled',true,'clients',jsonb_build_array('${CA}','${CB}')) where key='publisher'`);
  const independent=await approvedPost({client_id:CB,platform:"google_business",search_intent:"navigational",crm_facts_only:true,copy:"Summit Electric serves Columbia. Contact our team to discuss a visit."});
  await schedule(independent,"2027-03-02T16:05:00Z");
  // Simulate 50 overdue snapshots. Exercise the actual delivery guard, due
  // view, PostgREST task creation and posted-state reconciliation together.
  sql(`begin;
    set local session_replication_role=replica;
    do $fixture$
    declare x social_posts; n integer;
    begin
      for n in 1..50 loop
        select * into x from social_posts where id='${post_id}';
        x.id:=gen_random_uuid();
        x.publish_key:=gen_random_uuid();
        x.publish_status:='scheduled';
        x.publish_attempts:=0;
        x.last_attempt_at:=null;
        x.scheduled_at:=x.scheduled_at-make_interval(days=>n+90);
        x.approved_publish_at:=x.scheduled_at;
        x.approved_snapshot:=replace(x.approved_snapshot::text,'${post_id}',x.id::text)::jsonb;
        x.approved_hash:=social_post_hash(x.approved_snapshot);
        insert into social_posts select x.*;
        insert into content_plan_items(client_id,week_start,planned_date,deliverable,purpose,topic,channel,authority_format,social_post_id)
         values(x.client_id,delivery_week_start(x.scheduled_at::date),x.scheduled_at::date,'social','educational','Old fixture','facebook','reel',x.id);
      end loop;
    end $fixture$;
    commit;`,PSQL_ADMIN);
  clock = new Date("2027-03-02T16:45:00Z");
  await publisher.tick({mode:"tick"});
  assert.equal(row(independent,"publish_status"),"published");
  assert.equal(row(post_id,"publish_status"),"published");
  assert.equal(google.creates.length,1);
  await publisher.tick({mode:"tick"});
  console.log(sql("select outcome,left(detail,90),count(*) from publisher_runs group by 1,2"));
  assert.equal(sql(`select count(distinct post_id) from publisher_runs where outcome='blocked' and detail like 'Claim refused:%' and post_id<>'${post_id}'`),"50");
  assert.equal(sql(`select count(*) from tasks where key='publisher_check_post' and status<>'done'`),"50");
  assert.equal(sql("select count(*) from authority_publisher_due where authority_reel_hash is not null"),"0");
  ok("50 overdue real claims generated 50 open tasks and another client published");
  console.log(sql(`select outcome,detail from publisher_runs where post_id='${post_id}'`));
  assert.equal(zernio.creates.length,2);
  assert.equal(row(post_id,"publish_status"),"published");
  ok("V3 scheduled real database to mocked provider. Occupied blocked, 503 retried, duplicate tick suppressed.");
}finally{gateway.close();}
