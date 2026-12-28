// Admin-only, no write RPCs or table writes, no operator/cron door.
import { createClient } from "npm:@supabase/supabase-js@2";
import { createHandler } from "./handler.ts";
import { LIMIT, PULSE_SCOPE, READ_SECRET } from "./plan.ts";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
Deno.serve(createHandler({
  async isAdmin(jwt) {
    const { data, error } = await db.auth.getUser(jwt);
    if (error || !data.user) return false;
    const result = await db.from("team_members").select("id,role").eq("auth_user_id", data.user.id).maybeSingle();
    return !result.error && result.data?.role === "admin";
  },
  async binding() {
    const { data, error } = await db.from("social_accounts")
      .select("id,client_id,platform,external_account_id,publish_provider,publish_account_id,publish_page_id")
      .eq("client_id", PULSE_SCOPE.clientId).eq("platform", "facebook").eq("publish_account_id", PULSE_SCOPE.accountId).limit(2);
    if (error) throw error;
    return data ?? [];
  },
  async posts(bindingId) {
    const { data, error } = await db.from("social_posts")
      .select("id,social_account_id,client_id,platform,review_status,publish_status,approved_hash,external_post_id,published_url,published_at,post_type")
      .eq("client_id", PULSE_SCOPE.clientId).eq("platform", "facebook").eq("social_account_id", bindingId)
      .eq("publish_status", "published").eq("review_status", "approved").not("approved_hash", "is", null)
      .order("published_at", { ascending: false }).order("id").limit(LIMIT + 1);
    if (error) throw error;
    return data ?? [];
  },
  async receipts(postId) {
    const { data, error } = await db.from("publisher_runs")
      .select("provider_post_id,target_account_id,transport,outcome").eq("client_id", PULSE_SCOPE.clientId)
      .eq("post_id", postId).eq("transport", "zernio").in("outcome", ["published", "reconciled"]).limit(101);
    if (error || (data?.length ?? 0) > 100) throw new Error("receipt history unavailable");
    return data ?? [];
  },
  async readKey() {
    const { data, error } = await db.rpc("get_secret", { secret_name: READ_SECRET });
    if (error) throw error;
    return typeof data === "string" && data ? data : null;
  },
}));
