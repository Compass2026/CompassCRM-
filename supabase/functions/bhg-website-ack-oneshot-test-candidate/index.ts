// One expiring owner-approved test only. No customer worker selection, no cron,
// no caller-supplied target or inquiry. Test RPCs require a secret one-use token.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { createStore } from '../communications/store.ts';
import { createTwilioProvider } from '../_shared/communications/twilio.ts';
import { subaccountCredential, webhookBase } from '../_shared/communications/credentials.ts';
import { createOneShotAckTest } from './handler.ts';
const url=Deno.env.get('SUPABASE_URL')!;
const sb=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
const store=createStore(sb);
Deno.serve(createOneShotAckTest({
 testId:'57bee6e6-7cae-482c-8d64-d6936307e8d8',
 clientId:'3eaa3389-2a33-4004-837c-8aef90404410',
 inquiryId:'52391661-c930-4d39-811e-37ea98a625f4',
 rawRpc:async(fn,args)=>await sb.rpc(fn,args),provider:createTwilioProvider(fetch),
 credentials:async account=>subaccountCredential(await store.subaccountSecrets(account)),
 callbackBase:async()=>webhookBase(await store.secret('TWILIO_WEBHOOK_BASE_URL'),url)
}));
