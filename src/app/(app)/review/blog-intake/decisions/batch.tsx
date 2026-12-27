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
  async function run(mode:"check"|"approve"|"schedule"){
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
    <ul>{rows.map(x=><li key={x.id} className="border-b py-1">{x.ref} · {x.title} · v{x.version} · {x.at?new Date(x.at).toLocaleString("en-US",{timeZone:"America/Chicago"})+" CT":"Approval only"} · {x.url}<small className="block">{x.note}</small></li>)}</ul>
    <button className="rounded border p-2 disabled:opacity-50" disabled={!rows.length||busy} onClick={()=>run("check")}>Check only</button>
    <label className="block"><input type="checkbox" checked={checked} disabled={busy||(!schedule&&!manual)} onChange={e=>confirm(e.target.checked)}/> I have the owner’s approval for these versions, destinations and any listed times.</label>
    <button className="rounded bg-primary p-3 text-primary-foreground disabled:opacity-50" disabled={busy||!checked||(!schedule&&!manual)} onClick={()=>run(schedule?"schedule":"approve")}>{busy?"Processing decisions…":schedule?"Approve and schedule listed times":"Approve without scheduling"}</button>
    <ol aria-live="polite">{report.map((x,i)=><li key={i}>{x}</li>)}</ol>
  </section>;
}
