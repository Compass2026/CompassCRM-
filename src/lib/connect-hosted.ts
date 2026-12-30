import "server-only";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { hostedPilotClient } from "@/lib/connect-hosted-scope";
import { connectTimeZone } from "@/lib/connect-business-time";

type Db = Awaited<ReturnType<typeof createClient>>;
type HostedArgs={
  connect_internal_pilot_access:{p_client:string};
  connect_baseline_read:{p_client:string};
  connect_baseline_prepare:{p_client:string;p_time_zone:string};
  connect_baseline_manual_lead:{p_client:string;p_request:string;p_name:string;p_email:string|null;p_phone:string|null;p_service:string|null;p_message:string};
};
type HostedRpc={rpc<K extends keyof HostedArgs>(name:K,args:HostedArgs[K]):PromiseLike<{data:unknown;error:{message:string;code?:string}|null}>};
export function hostedRpc<K extends keyof HostedArgs>(db:Db,name:K,args:HostedArgs[K]){
  return (db as unknown as HostedRpc).rpc(name,args);
}

export async function authorizedHostedPilot(db: Db): Promise<string | null> {
  const id = hostedPilotClient(process.env);
  if (!id) return null;
  // Re-authenticate against the actual Supabase server, not cookie claims.
  const { data: { user }, error: userError } = await db.auth.getUser();
  if (userError || !user) return null;
  const { data: member, error } = await db.from("team_members")
    .select("id,role").eq("auth_user_id",user.id).maybeSingle();
  if (error || member?.role !== "admin") return null;
  // Database independently pins the one authorized owner and tenant. No
  // service key, no client-controlled role/identity, and no fallback to rehearsal.
  const response = await hostedRpc(db,"connect_internal_pilot_access", { p_client: id });
  return !response.error && response.data === true ? id : null;
}

export async function requireHostedPilot() {
  // Missing env means route unavailable even for signed-out traffic.
  if (!hostedPilotClient(process.env)) notFound();
  const db = await createClient();
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) redirect("/login");
  const id = await authorizedHostedPilot(db);
  if (!id) notFound();
  return { db, id };
}

export async function hostedBaseline(db: Db, id: string) {
  const result = await hostedRpc(db,"connect_baseline_read",{p_client:id});
  if (result.error) return { unavailable: true, baseline: null };
  if (result.data === null) return { unavailable: false, baseline: null };
  if (!result.data || typeof result.data!=="object") return {unavailable:true,baseline:null};
  const value=result.data as Record<string,unknown>;
  // Internal slice never enables import, outbound, AI, or billing.
  if (value.client_id!==id || value.version!=="1.0-draft" || typeof value.operations_enabled!=="boolean" ||
      value.state!==(value.operations_enabled?"internal_operations_enabled":"prepared_not_activated") ||
      value.contact_import_enabled!==false || value.outbound_enabled!==false || value.ai_actions_enabled!==false || value.billing_enabled!==false ||
      value.time_zone!=="America/Chicago" || !connectTimeZone(value.time_zone))
    return {unavailable:true,baseline:null};
  return {unavailable:false,baseline:{timeZone:"America/Chicago",operationsEnabled:value.operations_enabled}};
}
