// PRIVATE CANDIDATE. No production function or cron exists. Deploy only after
// exact release approval and independent service JWT/role + consent QA.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { createStore } from '../communications/store.ts';
import { createTwilioProvider } from '../_shared/communications/twilio.ts';
import { subaccountCredential, webhookBase } from '../_shared/communications/credentials.ts';
import { createScheduledWebsiteAckHandler, createWebsiteAckStore } from './handler.ts';
const url=Deno.env.get('SUPABASE_URL')!;
const sb=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
const store=createStore(sb);
Deno.serve(createScheduledWebsiteAckHandler({
 configuredTenant:Deno.env.get('BHG_WEBSITE_ACK_TENANT_ID')??null,
 enabled:Deno.env.get('BHG_WEBSITE_ACK_WORKER_ENABLED')==='1',
 workerSecret:Deno.env.get('BHG_WEBSITE_ACK_WORKER_SECRET')??null,
 list:async (client)=>{const {data,error}=await sb.rpc('connect_bhg_website_ack_candidates',{p_client:client});if(error)throw Error('candidate_list_failed');return data;},
 store:createWebsiteAckStore(async(fn,args)=>await sb.rpc(fn,args)),provider:createTwilioProvider(fetch),
 credentials:async account=>subaccountCredential(await store.subaccountSecrets(account)),
 callbackBase:async()=>webhookBase(await store.secret('TWILIO_WEBHOOK_BASE_URL'),url)
},'3eaa3389-2a33-4004-837c-8aef90404410',async(client,token)=>{const {data,error}=await sb.rpc('connect_bhg_website_ack_schedule_consume',{p_client:client,p_token:token});if(error)throw Error('schedule_consume_failed');return data?.allowed===true;}));
