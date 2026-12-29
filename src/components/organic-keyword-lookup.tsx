"use client";

import { useState } from "react";
import type { OrganicLookupRow } from "@/lib/organic-keyword-lookup";

const rank=(row:OrganicLookupRow["latest"]|null)=>{
  if(!row)return "No previous check";
  return row.state==="ranked"?"#"+row.position:row.state==="not_found"?"Not found (top 100)":row.state==="not_measured"?"Not measured":"Unverified";
};
const date=(value:string|null)=>value?new Date(value).toISOString().slice(0,16).replace("T"," ")+" UTC":"No check date";

export function OrganicKeywordLookup({clientName,rows}:{clientName:string;rows:OrganicLookupRow[]}){
  const [search,setSearch]=useState("");
  const term=search.trim().toLocaleLowerCase();
  const filtered=rows.filter(r=>[r.keyword,r.site,r.market,r.requestedMarket].some(x=>x?.toLocaleLowerCase().includes(term)));
  const counts=rows.reduce((a,r)=>(a[r.latest.state]++,a),{ranked:0,not_found:0,not_measured:0,unverified:0});
  return <section id="rank-lookup" aria-labelledby="rank-lookup-title" className="scroll-mt-24 space-y-4 rounded-3xl border border-[#C1D5EA] bg-white p-4 shadow-card sm:p-6">
    <div className="rounded-2xl bg-[#102B4E] px-5 py-5 text-white">
      <p className="text-xs font-bold uppercase tracking-wider text-[#FFF0D9]">Organic ranking · exact stored evidence</p>
      <h3 id="rank-lookup-title" className="mt-1 text-2xl font-extrabold text-white">Search organic keyword rankings</h3>
      <p className="mt-2 text-sm text-blue-100">Client: {clientName}. Each row is an existing tracked keyword and recorded market, scoped to its resolved website. No new scan, provider request or keyword edit.</p>
    </div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Keyword and market coverage summary">
      {[[counts.ranked,"Website ranked","#DCFCE7"],[counts.not_found,"Not found","#FFF0D9"],[counts.not_measured,"Not measured","#E8F2FF"],[counts.unverified,"Unverified","#EDE9FE"]].map(([count,label,color])=><div key={label} className="rounded-xl border border-slate-200 p-3 text-[#102B4E]" style={{backgroundColor:String(color)}}><p className="text-2xl font-extrabold tabular-nums">{count}</p><p className="text-sm font-semibold">{label}</p></div>)}
    </div>
    <p className="text-xs text-slate-600">Counts are recorded keyword / market rows, not unique keywords or customer leads.</p>
    <div className="flex flex-wrap items-end gap-3">
      <label className="min-w-0 flex-1 max-w-xl space-y-1 text-sm font-bold text-[#102B4E]"><span>Find keyword, website or market</span><input type="search" name="organic-rank-search" value={search} onChange={e=>setSearch(e.target.value)} className="field min-h-12 w-full rounded-xl" placeholder="Search keyword, website or market"/></label>
      <button type="button" onClick={()=>setSearch("")} className="min-h-12 rounded-xl border border-slate-300 px-4 text-sm font-bold text-[#102B4E]">Clear search</button>
    </div>
    <p role="status" className="text-sm font-semibold text-[#102B4E]">{filtered.length} of {rows.length} keyword / market rows</p>
    <div className="overflow-x-auto rounded-xl border border-slate-200" role="region" aria-label="Organic keyword results scroll area" tabIndex={0}>
      <table className="w-full min-w-[820px] text-left text-sm" aria-label="Organic keyword lookup">
        <thead className="bg-[#E8F2FF] text-[#102B4E]"><tr>{["Keyword / search market","Website scope","Latest organic","Previous check","Movement / evidence"].map(x=><th key={x} scope="col" className="p-3 font-bold">{x}</th>)}</tr></thead>
        <tbody className="divide-y">
          {filtered.map(r=><tr key={r.key} className="align-top">
            <th scope="row" className="max-w-56 p-3 font-bold text-[#102B4E]">{r.keyword}<span className="block text-xs font-normal text-slate-600">{r.market}{r.requestedMarket&&r.requestedMarket!==r.market?" · requested "+r.requestedMarket:""}</span></th>
            <td className="max-w-56 break-words p-3 text-xs text-slate-700">{r.site}</td>
            <td className="p-3"><span className={"inline-block rounded-lg px-2 py-1 font-extrabold "+(r.latest.state==="ranked"?"bg-[#DCFCE7] text-[#166534]":r.latest.state==="not_found"?"bg-[#FFF0D9] text-[#102B4E]":"bg-slate-100 text-slate-800")}>{rank(r.latest)}</span><span className="mt-1 block whitespace-nowrap text-xs text-slate-600">{date(r.latest.checkedAt)}</span><span className="block text-xs text-slate-600">{r.latest.detail}</span></td>
            <td className="p-3 text-sm font-semibold"><span>{rank(r.previous)}</span><span className="mt-1 block whitespace-nowrap text-xs font-normal text-slate-600">{date(r.previous?.checkedAt??null)}</span></td>
            <td className="max-w-48 p-3 text-sm font-bold text-[#102B4E]">{r.movement}<span className="mt-1 block text-xs font-normal text-slate-600">{r.freshness}</span></td>
          </tr>)}
          {!filtered.length&&<tr><td colSpan={5} className="p-5 text-slate-600">{rows.length?"No rows match. Clear the keyword, site or market filter.":"No tracked keyword or measured market is available."}</td></tr>}
        </tbody>
      </table>
    </div>
    <p className="text-xs leading-relaxed text-slate-600">Source: stored DataForSEO website organic results, not Maps, Search Console average position or paid ads. A prior matching observation is shown; movement compares only the same recorded market and exact website scope from separate complete scheduled runs. Historical device, depth and coordinates were not stored with each check, so comparability is inferred, not proven. Missing or mismatched evidence is not treated as zero, and an older rank never substitutes for a newer unverified result.</p>
  </section>;
}
