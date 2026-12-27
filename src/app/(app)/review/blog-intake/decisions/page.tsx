import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamRole } from "@/lib/team";
import Decisions from "./batch";

export const maxDuration=60;

export default async function DecisionPage(){
  if((await getCurrentTeamRole(await createClient()))?.role!=="admin") notFound();
  return <main className="mx-auto max-w-5xl space-y-4">
    <h1 className="text-2xl font-semibold">Reviewed blog decisions</h1>
    <p>Check the reviewed copy, image and destination. A successful release can refresh the brief using the same copy. Changed articles and occupied slots require follow-up.</p>
    <Decisions/>
  </main>;
}
