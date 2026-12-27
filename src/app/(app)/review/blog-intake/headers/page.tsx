import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamRole } from "@/lib/team";
import HeaderBatch from "./batch";

export default async function Headers(){
  const db=await createClient();
  if ((await getCurrentTeamRole(db))?.role!=="admin") notFound();
  return <main className="mx-auto max-w-3xl space-y-5">
    <h1 className="text-2xl font-semibold">Blog header intake</h1>
    <p>Stage reviewed illustrative campaign graphics on single-site drafts. Existing headers and shared brand workspaces are excluded. This step does not approve or schedule posts.</p>
    <HeaderBatch/>
  </main>;
}
