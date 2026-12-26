import { createClient } from "npm:@supabase/supabase-js@2.112.4";
import webhooks from "npm:twilio@5.13.1/lib/webhooks/webhooks.js";
import {createMobileCallback} from "./handler.ts";
const base=Deno.env.get("SUPABASE_URL")!;
const db=createClient(base,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
Deno.serve(createMobileCallback(db,base+"/functions/v1/client-mobile-callback",webhooks.validateRequest));
