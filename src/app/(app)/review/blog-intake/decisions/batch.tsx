"use client";
import { useState } from "react";
import { decide,type Decision } from "./action";

export default function Decisions(){
  const [rows,setRows]=useState<Decision[]>([]);
  const [report,show]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [checked,confirm]=useState(false);
  const schedule=rows.length>0&&rows.every(x=>x.at);
  const manual=rows.length>0&&rows.every(x=>x.at===null);
  const prepare=schedule&&rows.every(x=>x.prepare&&!x.patch&&!x.reviewed);
  const stage=schedule&&rows.every(x=>x.patch&&!x.reviewed);
  const release=schedule&&rows.every(x=>x.reviewed&&!x.patch);
  const original=rows.every(x=>!x.patch&&!x.reviewed&&!x.prepare);
  const valid=prepare||stage||release||(original&&(manual||schedule));
  async function run(mode:"check"|"approve"|"schedule"|"stage"|"release"|"prepare"){
    if(busy||!rows.length)return;
    setBusy(true);confirm(false);
    const receipt:string[]=[];
    show([]);
    try{
      for(let i=0;i<rows.length;i+=3){
        const group=await Promise.all(rows.slice(i,i+3).map(async x=>{
          try{return x.ref+" · "+await decide(x,mode);}
          catch{return x.ref+" · Check Compass before retrying";}
        }));
        receipt.push(...group);show([...receipt]);
      }
    }finally{setBusy(false);}
  }
  return <section className="space-y-3">
    <label>Reviewed manifest (up to 30 drafts)
      <textarea className="block w-full rounded border p-2" disabled={busy} onChange={e=>{
        setRows([]);show([]);confirm(false);
        try{
          const r=JSON.parse(e.target.value);
          if(!Array.isArray(r)||!r.length||r.length>30||!r.every(x=>x&&typeof x.ref==="string"&&typeof x.title==="string"&&typeof x.url==="string"&&typeof x.note==="string"&&(x.at===null||Number.isFinite(Date.parse(x.at))))||new Set(r.map(x=>x.id)).size!==r.length)throw Error();
          setRows(r);
        }catch{if(e.target.value)show(["Invalid or duplicate decisions"]);}
      }}/>
    </label>
    <ul>{rows.map(x=><li key={x.id} className="border-b py-1">{x.ref} · {x.title} · v{x.version} · {x.at?new Date(x.at).toLocaleString("en-US",{timeZone:"America/Chicago"})+" CT":"Approval only"} · {x.url}{x.prepare?<strong className="block">{x.prior?"Cancel this booking and reopen the same draft":"Replace the locked request with its prepared question"}</strong>:null}{x.freshBrief?<small className="block">Reviewed updated brief {x.freshBrief}</small>:null}{x.patch?<details><summary>Proposed correction · {String(x.patch.title)}</summary><pre className="whitespace-pre-wrap">{JSON.stringify(x.patch,null,2)}</pre></details>:null}<small className="block">{x.note}</small></li>)}</ul>
    <button className="rounded border p-2 disabled:opacity-50" disabled={!original||!rows.length||busy} onClick={()=>run("check")}>Check only</button>
    <label className="block"><input type="checkbox" checked={checked} disabled={busy||!valid} onChange={e=>confirm(e.target.checked)}/> {prepare?"I authorize these specific replacements or cancellations for editing. The originals remain in history.":stage?"Stage corrections for review only. No approvals or scheduling.":"I have the owner’s approval for these versions, destinations and any listed times."}</label>
    <button className="rounded bg-primary p-3 text-primary-foreground disabled:opacity-50" disabled={busy||!checked||!valid} onClick={()=>run(prepare?"prepare":stage?"stage":release?"release":schedule?"schedule":"approve")}>{busy?"Processing decisions…":prepare?"Prepare listed repairs":stage?"Stage corrections only":release?"Approve reviewed corrections and schedule":schedule?"Approve and schedule listed times":"Approve without scheduling"}</button>
    <ol aria-live="polite">{report.map((x,i)=><li key={i}>{x}</li>)}</ol>
  </section>;
}
