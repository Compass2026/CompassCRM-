import "server-only";
import {notFound,redirect} from "next/navigation";
import {createClient} from "@/lib/supabase/server";
import {connectTimeZone} from "@/lib/connect-business-time";
import {isUuid} from "@/lib/tasks";

// This backed UI is deliberately reachable only in the isolated local
// PostgREST replay. It is not a flag for opening a hosted production workspace.
export function connectRehearsalEnabled() {
  if(process.env.COMPASS_CONNECT_REHEARSAL!=="1")return false;
  try {
    const endpoint=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL??"");
    return endpoint.protocol==="http:" && (endpoint.hostname==="127.0.0.1"||endpoint.hostname==="localhost");
  } catch {return false;}
}
type Client=Awaited<ReturnType<typeof createClient>>;
type CandidateArgs={
  connect_baseline_read:{p_client:string};
  connect_baseline_prepare:{p_client:string;p_time_zone:string};
  connect_baseline_manual_lead:{p_client:string;p_request:string;p_name:string;p_email:string|null;p_phone:string|null;p_service:string|null;p_message:string};
};
type Result={data:unknown;error:{message:string;code?:string}|null};
type CandidateRpc={rpc<K extends keyof CandidateArgs>(name:K,args:CandidateArgs[K]):PromiseLike<Result>};
// Local schema contract only. Generated production database types stay untouched.
export function candidateRpc<K extends keyof CandidateArgs>(client:Client,name:K,args:CandidateArgs[K]){
  return (client as unknown as CandidateRpc).rpc(name,args);
}
export async function requireRehearsalAdmin(clientId:string){
  if(!connectRehearsalEnabled()||!isUuid(clientId))notFound();
  const supabase=await createClient();
  const {data:{user}}=await supabase.auth.getUser();
  if(!user)redirect("/login");
  const {data:member,error}=await supabase.from("team_members").select("id,role")
    .eq("auth_user_id",user.id).maybeSingle();
  if(error||member?.role!=="admin")notFound();
  const result=await supabase.from("clients").select("id,name").eq("id",clientId).maybeSingle();
  if(result.error||!result.data)notFound();
  return {supabase,client:result.data};
}
export function parseBaseline(value:unknown){
  if(!value||typeof value!=="object")return null;
  const row=value as Record<string,unknown>;
  const timeZone=connectTimeZone(row.time_zone);
  return row.state==="prepared_not_activated"&&row.outbound_enabled===false&&
    row.ai_actions_enabled===false&&row.billing_enabled===false&&timeZone?{timeZone}:null;
}
