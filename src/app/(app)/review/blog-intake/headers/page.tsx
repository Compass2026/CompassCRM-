import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamRole } from "@/lib/team";
import HeaderBatch from "./batch";

export default async function Headers(){
  const db=await createClient();
  if ((await getCurrentTeamRole(db))?.role!=="admin") notFound();
  return <main className="mx-auto max-w-3xl space-y-5">
    <h1 className="text-2xl font-semibold">Blog header intake</h1>
    <p>Attach reviewed graphics to drafts without headers. Shared brands require an exact file and draft assignment for the approved site. Photos and video stills retain their original source and receive no general reuse permission. This step does not approve or schedule posts.</p>
    <HeaderBatch/>
  </main>;
}
