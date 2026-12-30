import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamRole } from "@/lib/team";
import { loadAgencyOrganicIndex, type AgencyRankFilter } from "@/lib/agency-organic-index";
import type { OrganicLookupRow } from "@/lib/organic-keyword-lookup";

const position=(r:OrganicLookupRow["latest"]|null)=>!r?"No previous check":r.state==="ranked"?"#"+r.position:r.state==="not_found"?"Not found (top 100)":r.state==="not_measured"?"Not measured":"Unverified";
const checkDate=(value:string|null)=>value?new Date(value).toISOString().slice(0,16).replace("T"," ")+" UTC":"No check date";
const clean=(value:string|string[]|undefined,n:number)=>typeof value==="string"?value.trim().slice(0,n):"";
function url(f:AgencyRankFilter,p:number){const q=new URLSearchParams();if(f.client)q.set("client",f.client);if(f.site)q.set("site",f.site);if(f.query)q.set("q",f.query);if(p>1)q.set("page",String(p));return "/organic-rankings"+(q.size?"?"+q.toString():"");}
export default async function AgencyOrganicRankings({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  // Do not rely on layout scheduling to prevent the actual data reads.
  const db=await createClient();
  const me=await getCurrentTeamRole(db);
  if(!me)redirect("/login");
  if(me.role!=="admin")redirect("/");
  const q=await searchParams;
  const n=Number(clean(q.page,8));
  const filter={client:clean(q.client,36),site:clean(q.site,255),query:clean(q.q,120),page:Number.isSafeInteger(n)&&n>0?n:1};
  const {data,error}=await loadAgencyOrganicIndex(db,filter,new Date().toISOString());
  return <div data-wide-page className="space-y-5">
    <header className="rounded-3xl bg-[#102B4E] p-6 text-white">
      <p className="text-sm font-bold uppercase tracking-wide text-[#FFF0D9]">Agency · stored website organic evidence</p>
      <h1 className="mt-1 text-3xl font-extrabold text-white sm:text-4xl" style={{color:"#FFFFFF"}}>Organic keyword rankings</h1>
      <p className="mt-2 max-w-3xl text-blue-100">Search across every Compass client, or narrow by client and website. Existing active tracked keywords only; no new scans, changes to Core50 or provider calls.</p>
    </header>
    {!data?<div className="surface p-5" role="alert">{error} <Link href="/organic-rankings" className="underline">Reset filters</Link></div>:<>
      <section aria-label="Search and filters" className="rounded-3xl border border-[#C1D5EA] bg-white p-5">
        <form action="/organic-rankings" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="text-sm font-bold text-[#102B4E]"><label htmlFor="rank-client">Client</label><select id="rank-client" name="client" defaultValue={filter.client} className="field mt-1 min-h-12 w-full rounded-xl"><option value="">All clients</option>{data.clients.map(x=><option value={x.id} key={x.id}>{x.name}</option>)}</select></div>
          <div className="text-sm font-bold text-[#102B4E]"><label htmlFor="rank-site">Website</label><select id="rank-site" name="site" defaultValue={filter.site} className="field mt-1 min-h-12 w-full rounded-xl"><option value="">All websites</option>{data.sites.map(x=><option value={x} key={x}>{x}</option>)}</select></div>
          <div className="text-sm font-bold text-[#102B4E]"><label htmlFor="rank-query">Keyword search</label><input id="rank-query" type="search" name="q" defaultValue={filter.query} className="field mt-1 min-h-12 w-full rounded-xl" placeholder="Keyword, client or website"/></div>
          <div className="flex items-end gap-2"><button className="min-h-12 rounded-xl bg-[#C64B10] px-5 font-bold text-white" type="submit">Search</button><Link href="/organic-rankings" className="inline-flex min-h-12 items-center rounded-xl border border-slate-300 px-4 font-bold text-[#102B4E]">Reset</Link></div>
        </form>
        <div className="mt-4 flex flex-wrap gap-2 text-sm font-bold text-[#102B4E]">
          <span className="rounded-xl bg-[#E8F2FF] p-3">{data.totalClients} agency clients</span><span className="rounded-xl bg-[#FFF0D9] p-3">{data.totalKeywords} matching tracked keywords</span><span className="rounded-xl bg-green-50 p-3">{data.rows.length} keyword / market rows on this page</span>
        </div>
        {!!data.noTrackedClients.length&&<details className="mt-4 text-sm text-slate-700"><summary className="cursor-pointer font-semibold">{data.noTrackedClients.length} client(s) with no active tracked keywords {filter.client?"in selected client":"in agency"}</summary><ul className="mt-2 list-disc pl-5">{data.noTrackedClients.map(x=><li key={x.id}><Link href={"/clients/"+x.id+"/growth/report"} className="underline">{x.name}</Link></li>)}</ul></details>}
      </section>
      <section aria-label="Organic rank results" className="rounded-3xl border border-[#C1D5EA] bg-white p-4">
        <div className="hidden overflow-x-auto rounded-xl border border-slate-200 lg:block" role="region" aria-label="Organic rankings results scroll area" tabIndex={0}>
          <table className="w-full min-w-[1050px] text-left text-sm" aria-label="Agency organic rankings table">
            <thead className="bg-[#E8F2FF] text-[#102B4E]"><tr>{["Keyword / market","Client / website","Latest organic","Previous check","Movement / evidence"].map(h=><th scope="col" className="p-3 font-bold" key={h}>{h}</th>)}</tr></thead>
            <tbody className="divide-y">{data.rows.map(r=><tr className="align-top" key={r.key}><th scope="row" className="max-w-52 p-3 font-bold text-[#102B4E]">{r.keyword}<span className="block text-xs font-normal text-slate-600">{r.market}{r.requestedMarket&&r.requestedMarket!==r.market?" · requested "+r.requestedMarket:""}</span></th><td className="max-w-52 break-words p-3"><Link href={"/clients/"+r.clientId+"/growth/report#rank-lookup"} className="font-bold text-[#102B4E] underline">{r.clientName}</Link><span className="block text-xs text-slate-600">{r.site}</span></td>
              <td className="p-3"><span className={"inline-block rounded-lg px-2 py-1 font-extrabold "+(r.latest.state==="ranked"?"bg-green-100 text-green-800":r.latest.state==="not_found"?"bg-[#FFF0D9] text-[#102B4E]":"bg-slate-100 text-slate-800")}>{position(r.latest)}</span><span className="mt-1 block whitespace-nowrap text-xs">{checkDate(r.latest.checkedAt)}</span><span className="block text-xs text-slate-600">{r.latest.detail}</span></td>
              <td className="p-3">{position(r.previous)}<span className="block whitespace-nowrap text-xs text-slate-600">{checkDate(r.previous?.checkedAt??null)}</span></td><td className="max-w-52 p-3 font-semibold">{r.movement}<span className="block text-xs font-normal text-slate-600">{r.freshness}</span></td></tr>)}
              {!data.rows.length&&<tr><td colSpan={5} className="p-5">No matching tracked keywords.</td></tr>}
            </tbody>
          </table>
        </div>
        <ul aria-label="Mobile organic ranking cards" className="grid gap-3 lg:hidden">
          {data.rows.map(r=><li key={r.key} className="min-w-0 space-y-3 rounded-2xl border border-[#C1D5EA] bg-[#F8FBFF] p-4 shadow-sm">
            <h2 className="break-words text-lg font-extrabold leading-snug text-[#102B4E]">{r.keyword}</h2>
            <div aria-label="Latest organic rank" className="min-w-0 rounded-xl border border-[#C1D5EA] bg-white p-3">
              <p className="text-xs font-bold uppercase tracking-wide text-[#334155]">Latest organic rank</p>
              <p data-rank-value className={"mt-1 inline-block max-w-full break-words rounded-lg px-3 py-2 text-xl font-extrabold "+(r.latest.state==="ranked"?"bg-green-100 text-green-800":r.latest.state==="not_found"?"bg-[#FFF0D9] text-[#102B4E]":"bg-slate-100 text-slate-800")}>{position(r.latest)}</p>
              <p className="mt-1 break-words text-sm font-medium text-[#102B4E]">{checkDate(r.latest.checkedAt)}</p>
              <p className="break-words text-xs text-slate-600">{r.latest.detail}</p>
            </div>
            <dl className="grid min-w-0 gap-2 text-sm">
              <div><dt className="font-bold text-[#102B4E]">Client / website</dt><dd className="break-words text-slate-700">{r.clientName} · {r.site}</dd></div>
              <div><dt className="font-bold text-[#102B4E]">Search market</dt><dd className="break-words text-slate-700">{r.market}{r.requestedMarket&&r.requestedMarket!==r.market?" · requested "+r.requestedMarket:""}</dd></div>
              <div><dt className="font-bold text-[#102B4E]">Previous check</dt><dd className="break-words text-slate-700">{position(r.previous)} · {checkDate(r.previous?.checkedAt??null)}</dd></div>
              <div><dt className="font-bold text-[#102B4E]">Movement / evidence</dt><dd className="break-words font-semibold text-slate-700">{r.movement}<span className="block text-xs font-normal">{r.freshness}</span></dd></div>
            </dl>
            <Link href={"/clients/"+r.clientId+"/growth/report#rank-lookup"} className="inline-flex min-h-12 max-w-full items-center rounded-xl bg-[#E8F2FF] px-4 py-3 text-sm font-bold text-[#102B4E] underline">Open {r.clientName} report</Link>
          </li>)}
          {!data.rows.length&&<li className="p-4">No matching tracked keywords.</li>}
        </ul>
        <nav aria-label="Organic keyword result pages" className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
          {data.page>1?<Link href={url(filter,data.page-1)} className="min-h-12 rounded-xl border px-4 py-3 font-bold">Previous page</Link>:<span>First page</span>}
          <p>Page {data.page} of {data.pages} · 25 keyword identities per page (market rows may vary)</p>
          {data.page<data.pages?<Link href={url(filter,data.page+1)} className="min-h-12 rounded-xl border px-4 py-3 font-bold">Next page</Link>:<span>Last page</span>}
        </nav>
        <p className="mt-3 text-xs leading-relaxed text-slate-600">Source: stored DataForSEO organic Google results, not Maps, search impressions or ads. Latest and previous recorded comparisons use the exact same website and market with separate complete scheduled runs. Historical device/depth/coordinates are not frozen, so comparable movement is inferred, not proven. No measurement is not a rank of zero.</p>
      </section>
    </>}
  </div>
}
