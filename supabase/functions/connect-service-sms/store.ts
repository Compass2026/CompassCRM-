// Service-role transport for the **rehearsal RPCs** only. No real Supabase
// client is instantiated, no secret returned to a browser, and no trigger or
// route uses this adapter yet. The official Twilio validator is injected by
// the eventual reviewed entry point, exactly as the existing webhook does.
import type { Binding, ClaimedIntent, ClaimResult, Inbound, Receipt, SenderStore, SendOutcome, Store } from "./handler.ts";

type Client = { rpc(name: string, params: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }> };
export function createServiceSmsStore(service: Client): Store & SenderStore {
  const rpc = async (name: string, params: Record<string, unknown>) => {
    const r = await service.rpc(name, params);
    if (r.error) throw new Error("service_sms_store_error");
    return r.data;
  };
  return {
    async binding(accountSid: string) {
      return await rpc("connect_service_sms_rehearsal_binding", { p_account_sid: accountSid }) as Binding | null;
    },
    async authToken(accountSid: string) {
      // Same subaccount-only Vault primitive as existing communications.
      // The handler gets the account exclusively from the scoped binding.
      const value = await rpc("communication_subaccount_secrets", { p_account_sid: accountSid }) as Record<string, unknown> | null;
      return typeof value?.auth_token === "string" && value.auth_token ? value.auth_token : null;
    },
    async recordInbound(event: Inbound) {
      await rpc("connect_service_sms_rehearsal_inbound", { p: event });
    },
    async recordReceipt(event: Receipt) {
      await rpc("connect_service_sms_rehearsal_receipt", { p: event });
    },
    async claim(tenant: string, intentId: string) {
      return await rpc("connect_service_sms_rehearsal_claim", { p_tenant: tenant, p_intent: intentId }) as ClaimResult;
    },
    async finish(intent: ClaimedIntent, result: SendOutcome) {
      await rpc("connect_service_sms_rehearsal_finish", { p_tenant: intent.tenant, p_intent: intent.intentId,
        p_outcome: result.kind, p_sid: result.kind === "accepted" ? result.sid : null,
        p_error: result.kind === "rejected" ? result.code : null });
    },
  };
}
