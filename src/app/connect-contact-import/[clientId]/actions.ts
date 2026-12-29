"use server";
import {parseContactCsv,type ContactCsvRow} from "@/lib/connect-contact-import";
import {requireRehearsalAdmin} from "@/lib/connect-rehearsal";
import {isUuid} from "@/lib/tasks";
type ScopedClient=Awaited<ReturnType<typeof requireRehearsalAdmin>>["supabase"];
type ImportRpc={
  rpc(name:"connect_product_contact_import_preview"|"connect_product_contact_import_apply",
    args:{p_client:string;p_request:string;p_rows:ContactCsvRow[];p_confirm?:boolean}):
    PromiseLike<{data:unknown;error:{code?:string;message:string}|null}>;
};
type ImportRow={index:number;status:"ready"|"duplicate"|"review_conflict"|"invalid";reason:string};
type ImportSummary={request_id:string;rows:ImportRow[];ready:number;duplicates:number;conflicts:number;invalid:number};
export type ContactImportState=
  |{kind:"idle"}
  |{kind:"error";message:string}
  |{kind:"preview";csv:string;summary:ImportSummary}
  |{kind:"applied";summary:ImportSummary;created:number;duplicate:boolean};

function invoke(client:ScopedClient,name:Parameters<ImportRpc["rpc"]>[0],args:Parameters<ImportRpc["rpc"]>[1]){
  return (client as unknown as ImportRpc).rpc(name,args);
}
function formValue(form:FormData,key:string){const v=form.get(key);return typeof v==="string"?v:"";}
function asSummary(data:unknown,requestId:string):ImportSummary|null{
  if(!data||typeof data!=="object")return null;
  const r=data as Record<string,unknown>;
  if(r.request_id!==requestId||!Array.isArray(r.rows)||
    !["ready","duplicates","conflicts","invalid"].every(k=>typeof r[k]==="number"&&Number.isSafeInteger(r[k])&&(r[k] as number)>=0)||
    r.rows.some(row=>!row||typeof row!=="object"||!Number.isSafeInteger(row.index)||
      !["ready","duplicate","review_conflict","invalid"].includes(row.status)||typeof row.reason!=="string"))return null;
  const rows=(r.rows as ImportRow[]).map(({index,status,reason})=>({index,status,reason}));
  if(rows.length<1||rows.length>100||rows.some((row,i)=>row.index!==i+1))return null;
  const summary={request_id:requestId,rows,ready:r.ready as number,duplicates:r.duplicates as number,conflicts:r.conflicts as number,invalid:r.invalid as number};
  if(summary.ready+summary.duplicates+summary.conflicts+summary.invalid!==rows.length)return null;
  return summary;
}

export async function runContactImport(clientId:string,_previous:ContactImportState,form:FormData):Promise<ContactImportState>{
  // Both actions independently enforce local-only route flag and real agency
  // admin authentication. SQL then checks the prepared client and actor scope.
  const {supabase}=await requireRehearsalAdmin(clientId);
  const mode=formValue(form,"mode");
  if(mode!=="preview"&&mode!=="apply")return {kind:"error",message:"Choose preview or approve an existing preview."};
  // HTML form submission normalizes textarea newlines to CRLF, while the
  // controlled textarea uses LF. Match the visible text exactly after normalizing
  // line endings only; the canonical parsed row/hash and DB stale check remain.
  const csv=formValue(form,"csv").replace(/\r\n?/g,"\n");
  const parsed=parseContactCsv(csv);
  if(!parsed.ok)return {kind:"error",message:parsed.error};
  if(mode==="apply"&&formValue(form,"confirm")!=="yes")return {kind:"error",message:"Confirm that only ready rows should be imported."};
  const requestId=mode==="preview"?crypto.randomUUID():formValue(form,"request");
  if(!isUuid(requestId))return {kind:"error",message:"Create a new preview first."};
  const result=await invoke(supabase,mode==="preview"?"connect_product_contact_import_preview":"connect_product_contact_import_apply",{
    p_client:clientId,p_request:requestId,p_rows:parsed.rows,...(mode==="apply"?{p_confirm:true}:{}),
  });
  if(result.error)return {kind:"error",message:result.error.code==="40001"
    ?"The approved preview no longer matches. Preview again before importing."
    :result.error.code==="42501"?"This prepared workspace or import is unavailable. No change was made."
    :"The import could not be completed. Review the CSV and make a fresh preview."};
  const summary=asSummary(result.data,requestId);
  if(!summary)return {kind:"error",message:"A confirmed receipt was not returned. Preview the same contacts again before retrying."};
  if(mode==="preview")return {kind:"preview",csv,summary};
  const saved=result.data as Record<string,unknown>;
  if(typeof saved.created!=="number"||!Number.isSafeInteger(saved.created)||saved.created<0||
    saved.consent_created!==false||saved.leads_created!==false)
    return {kind:"error",message:"A confirmed import receipt was not returned. Preview the contacts before retrying."};
  // Keep only summary statuses in UI state. Canonical contact identifiers in
  // the private receipt are not needed on the onboarding screen.
  return {kind:"applied",summary,created:saved.created,duplicate:saved.duplicate===true};
}
