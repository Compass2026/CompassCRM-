"use client";
import { useState } from "react";
import { addGraphic, type Graphic } from "./action";

export default function HeaderBatch(){
  const [rows,setRows]=useState<Graphic[]>([]);
  const [result,setResult]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  async function run(){
    setBusy(true);
    const report:string[]=[];
    try{
      for(const g of rows){
        try{report.push(g.ref+" · "+await addGraphic(g));}
        catch{report.push(g.ref+" · Check draft before retrying");}
        setResult([...report]);
      }
    } finally {setBusy(false);setRows([]);}
  }
  return <section className="space-y-4">
    <label>Graphic manifest (up to 12 items)
      <textarea className="mt-2 w-full rounded border p-3 font-mono text-xs" disabled={busy} onChange={e=>{
        setResult([]);setRows([]);
        try{
          const r=JSON.parse(e.target.value);
          if(Array.isArray(r)&&r.length>0&&r.length<=12&&r.every(i=>i&&typeof i.ref==="string"&&typeof i.title==="string")&&new Set(r.map(i=>i.draft)).size===r.length)setRows(r);
          else setResult(["Check manifest and duplicate drafts"]);
        }catch{if(e.target.value)setResult(["Check manifest format"]);}
      }}/>
    </label>
    <ul>{rows.map((g,i)=><li key={i}>{g.ref} · {g.title} · v{g.version} · {g.media==="client_photo"?"Client photo":g.media==="client_video"?"Video still":"Illustration"} · {g.alt}</li>)}</ul>
    <button className="rounded bg-primary p-3 text-primary-foreground disabled:opacity-50" type="button" disabled={busy||!rows.length} onClick={run}>{busy?"Checking files…":"Attach reviewed graphics"}</button>
    <ol aria-live="polite">{result.map((r,i)=><li key={i}>{r}</li>)}</ol>
  </section>;
}
