import { syncPages } from "./connect-activity.ts";
// Deployed entry point. The logic is handler.ts (tested with a fake Google
// and a fake store, and end to end against PostgREST in the sandbox).
import { createClient } from "npm:@supabase/supabase-js@2";
import { createPostPublisher } from "./handler.ts";
import { createStore } from "./store.ts";

const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const publisher = createPostPublisher({ store: createStore(supabase), fetch });

// The existing publisher remains the sole reader of its Vault credential.
const store=createStore(supabase);
Deno.serve(async req=>{
  if(req.method==="POST"&&req.headers.has("x-cron-secret")&&
    (await req.clone().json().catch(()=>null))?.mode==="connect_facebook_sync"){
    const secret=await store.secret("SYNC_CRON_SECRET");
    if(!secret||secret!==req.headers.get("x-cron-secret"))return new Response(null,{status:403});
    const key=await store.secret("ZERNIO_PUBLISH_API_KEY");
    if(!key)return new Response(null,{status:503});
    return syncPages(key,(name,args)=>supabase.rpc(name,args));
  }
  return publisher.handle(req);
});
