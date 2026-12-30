import type { createClient } from "@/lib/supabase/server";
import {completeDeliveryWindow,recordedDelivery} from "@/lib/client-visibility-audit";
export async function loadClientVisibilityDelivery(db:Awaited<ReturnType<typeof createClient>>,clientId:string,today:string){
 const w=completeDeliveryWindow(today);
 const [social,blog]=await Promise.all([
  db.from("social_posts").select("client_id,platform,social_account_id,publish_status,published_at,published_url,external_post_id",{count:"exact"}).eq("client_id",clientId).eq("publish_status","published").gte("published_at",w.queryStart).lt("published_at",w.queryEnd).limit(1000),
  db.from("blog_publications").select("client_id,status,published_at,published_url",{count:"exact"}).eq("client_id",clientId).eq("status","published").gte("published_at",w.queryStart).lt("published_at",w.queryEnd).limit(1000)
 ]);
 return recordedDelivery(clientId,today,social.error||social.count!==social.data?.length?null:social.data,blog.error||blog.count!==blog.data?.length?null:blog.data);
}
