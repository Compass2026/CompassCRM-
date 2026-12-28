
import { redirect } from "next/navigation";
import { getCurrentTeamRole } from "@/lib/team";
import { createClient } from "@/lib/supabase/server";

// App layout is not a security gate for actions. Recheck the role for
// every read and write; DB RLS independently enforces the same boundary.
export async function salesAdminClient() {
  const db = await createClient();
  const me = await getCurrentTeamRole(db);
  if (!me) redirect("/login");
  if (me.role !== "admin") redirect("/");
  return db;
}
