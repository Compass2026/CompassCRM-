import type {Binding,Lead,Store} from "./handler.ts";
type Rpc = (name:string,args:Record<string,unknown>)=>Promise<{data:unknown;error:unknown}>;
export function metaIntakeStore(rpc:Rpc):Store {
  return {
    async binding(accountId,formId) {
      const r=await rpc("meta_intake_binding",{p_account:accountId,p_form:formId});
      if(r.error)throw new Error("binding_unavailable");
      if(r.data===null)return null;
      if(typeof r.data!=="object"||Array.isArray(r.data))throw new Error("invalid_binding");
      const b=r.data as Binding;
      if(b.accountId!==accountId||b.formId!==formId||typeof b.clientId!=="string"||b.enabled!==true)throw new Error("invalid_binding");
      return b;
    },
    async save(lead:Lead) {
      const r=await rpc("meta_intake_record",{p:lead});
      if(r.error)throw new Error("receipt_unavailable");
      if(r.data==="saved"||r.data==="duplicate"||r.data==="conflict"||r.data==="disabled")return r.data;
      throw new Error("invalid_receipt");
    }
  };
}
