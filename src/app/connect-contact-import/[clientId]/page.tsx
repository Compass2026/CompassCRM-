import type {Metadata} from "next";
import Link from "next/link";
import {candidateRpc,parseBaseline,requireRehearsalAdmin} from "@/lib/connect-rehearsal";
import ContactImportForm from "./form";

export const metadata:Metadata={title:"Compass Connect | Contact import rehearsal",robots:{index:false,follow:false}};
export default async function ContactImportPage({params}:{params:Promise<{clientId:string}>}){
  const {clientId}=await params;
  const {supabase,client}=await requireRehearsalAdmin(clientId);
  const {data,error}=await candidateRpc(supabase,"connect_baseline_read",{p_client:clientId});
  const baseline=!error?parseBaseline(data):null;
  const ready=baseline?.operationsEnabled&&baseline.contactImportEnabled;
  return <main className="min-h-screen bg-[#DCEEFF] p-4 text-[#112847] sm:p-8"><div className="mx-auto max-w-5xl space-y-5">
    <header className="rounded-2xl bg-[#112847] p-6 text-white">
      <Link href={"/connect-workspace/"+clientId} className="text-blue-100 underline">Back to workspace</Link>
      <p className="mt-3 text-sm font-bold uppercase tracking-wider text-[#ffb98b]">Compass Connect · Isolated database rehearsal</p>
      <h1 className="mt-2 text-3xl font-bold">Contact import · {client.name}</h1>
      <p className="mt-1 text-blue-100">Preview, resolve conflicts, then explicitly approve newly created contact records only.</p>
    </header>
    {ready?<ContactImportForm clientId={clientId}/>:<p role="alert" className="rounded-xl bg-white p-4">{baseline?"Contact import awaits separate activation.":"Prepare the isolated workspace before importing contacts."}</p>}
    </div></main>;
}
